import {invoke} from "@tauri-apps/api/core";
import type {Run} from "./textbooks";

// Presentation parts stay inside the local copy. Only resolve package-internal links.
const part=(id:string,name:string)=>invoke<ArrayBuffer>("book_part",{id,name});
const all=(node:Element,name:string)=>Array.from(node.getElementsByTagNameNS("*",name));
const child=(node:Element|undefined,name:string)=>node&&Array.from(node.children).find(e=>e.localName===name);
const first=(node:Element|undefined,name:string)=>node?.getElementsByTagNameNS("*",name)[0];
const attr=(node:Element|undefined,name:string)=>node?.getAttribute(name)??"";
const relId=(node:Element|undefined,key:string)=>node&&Array.from(node.attributes).find(a=>a.localName===key&&a.namespaceURI?.endsWith("/relationships"))?.value;
async function xml(id:string,path:string,optional=false){
  const bytes=await part(id,path);
  if(!bytes.byteLength&&optional)return;
  const source=new TextDecoder().decode(bytes);
  if(!source||/<!DOCTYPE|<!ENTITY/i.test(source))throw Error("课件部件缺失或格式不支持。");
  const root=new DOMParser().parseFromString(source,"application/xml").documentElement;
  if(root.localName==="parsererror"||first(root,"parsererror"))throw Error("无法解析课件内容。");
  return root;
}
async function relations(id:string,path:string){
  const dir=path.slice(0,path.lastIndexOf("/")+1);
  const root=await xml(id,dir+"_rels/"+path.slice(dir.length)+".rels",true);
  const links=new Map<string,string>();
  if(root)for(const el of all(root,"Relationship")){
    if(attr(el,"TargetMode").toLowerCase()==="external")continue;
    let target:string;
    try{target=decodeURIComponent(attr(el,"Target"))}catch{continue}
    if(!target||/[:\\?#\0]/.test(target)||target.startsWith("//"))continue;
    const segments=target.startsWith("/")?[]:dir.split("/").slice(0,-1);
    let valid=true;
    for(const s of target.split("/")){
      if(s===".."){if(!segments.pop()){valid=false;break}}
      else if(s&&s!==".")segments.push(s);
    }
    if(valid&&segments[0]==="ppt")links.set(attr(el,"Id"),segments.join("/"));
  }
  return links;
}
type Box={x:number;y:number;w:number;h:number};
type Layer=Box&{fill?:string;ellipse?:boolean;image?:string};
type Line={run:Run;size:number;color:string;bold:boolean};
type Item=Layer&{lines:Line[]};
const color=(el?:Element)=>{
  const value=attr(child(child(el,"solidFill"),"srgbClr"),"val");
  return /^[\da-f]{6}$/i.test(value)?"#"+value:undefined;
};
const transform=(el:Element)=>child(child(el,"spPr")??child(el,"grpSpPr")??el,"xfrm");
function coords(xf:Element|undefined,parent:Box):Box|undefined{
  const off=child(xf,"off"),ext=child(xf,"ext");
  if(!off||!ext)return;
  const box={x:parent.x+Number(attr(off,"x"))*parent.w,y:parent.y+Number(attr(off,"y"))*parent.h,
    w:Number(attr(ext,"cx"))*parent.w,h:Number(attr(ext,"cy"))*parent.h};
  if(box.w>0&&box.h>0&&Object.values(box).every(v=>Number.isFinite(v)&&Math.abs(v)<100))return box;
}
function placeholder(el:Element){
  const ph=first(el,"ph");
  return ph?attr(ph,"idx")||"0":"";
}
function paragraphs(node:Element){
  return all(node,"p").map(p=>{
    const text=all(p,"t").map(t=>t.textContent).join("").trim();
    const style=first(p,"rPr")??first(p,"defRPr");
    return {text,pt:Number(attr(style,"sz"))/100,bold:attr(style,"b")==="1",color:color(style),align:attr(child(p,"pPr"),"algn")};
  }).filter(p=>p.text);
}
type Paragraph=ReturnType<typeof paragraphs>[number];
function font(size:number,bold:boolean){return (bold?"600 ":"")+size+'px "Microsoft YaHei", sans-serif'}
// Measure at one reference size so search rectangles don't drift as the user zooms.
function layout(ctx:CanvasRenderingContext2D,box:Box,paras:Paragraph[],width:number,height:number,title:boolean,ink:string){
  const scale=1440/width,H=height*scale,W=box.w*1440;
  const inset=Math.min(91440*scale,W*.05),room=W-2*inset;
  let y=0;
  const rows:Line[]=[];
  for(const p of paras){
    const size=Math.min(240,Math.max(5,(p.pt|| (title?32:18))*12700*scale)),bold=p.bold||title;
    ctx.font=font(size,bold);
    let row="",length=0;
    function commit(){
      const w=Math.min(room,length);
      const x=p.align==="ctr"?(W-w)/2:p.align==="r"?W-inset-w:inset;
      rows.push({run:[row,box.x+x/1440,y,w/1440,size],size,color:p.color||ink,bold});
      y+=size*1.28;length=0;row="";
    }
    for(const c of p.text){
      const dx=ctx.measureText(c).width;
      if(row&&length+dx>room)commit();
      row+=c;length+=dx;
    }
    if(row)commit();
  }
  const shrink=Math.min(1,box.h*H/Math.max(y,1));
  const top=box.y+Math.min(45720*scale/H,Math.max(0,(box.h-y*shrink/H)/2));
  for(const line of rows){
    line.run[2]=top+line.run[2]*shrink/H;
    line.run[4]*=shrink/H;
    line.size*=shrink;
  }
  return rows;
}
export class SlidePage {
  constructor(private id:string,private ratio:number,private bg:string,private items:Item[]){}
  get runs(){return this.items.flatMap(item=>item.lines.map(l=>l.run))}
  cleanup(){}
  render(canvas:HTMLCanvasElement,pixels:number,forRecognition=false){
    let cancelled=false;
    const draw=async()=>{
      const w=Math.round(Math.min(pixels,3600,3600*this.ratio)),h=Math.round(w/this.ratio);
      const tmp=document.createElement("canvas");tmp.width=w;tmp.height=h;
      const ctx=tmp.getContext("2d")!;
      ctx.fillStyle=this.bg;ctx.fillRect(0,0,w,h);
      for(const item of this.items){
        if(cancelled)return;
        const x=item.x*w,y=item.y*h,bw=item.w*w,bh=item.h*h;
        if(item.fill){
          ctx.fillStyle=item.fill;
          if(item.ellipse){ctx.beginPath();ctx.ellipse(x+bw/2,y+bh/2,bw/2,bh/2,0,0,2*Math.PI);ctx.fill()}
          else ctx.fillRect(x,y,bw,bh);
        }
        if(item.image!==undefined){
          try{
            if(!/^ppt\/media\/[^/]+\.(png|jpe?g|gif|bmp|webp)$/i.test(item.image))throw Error();
            const bytes=await part(this.id,item.image);
            if(cancelled)return;
            const bitmap=await createImageBitmap(new Blob([bytes]));
            try{ctx.drawImage(bitmap,x,y,bw,bh)}finally{bitmap.close()}
          }catch{
            if(forRecognition)throw Error("此页图片未能完整显示，无法识别。");
            ctx.fillStyle="#edf1f4";ctx.fillRect(x,y,bw,bh);
            ctx.fillStyle="#566479";ctx.font=font(15,false);ctx.fillText("图片暂不可预览",x+4,y+20,bw);
          }
        }
        for(const {run:[s,l,t,width],size,bold,color} of item.lines){
          ctx.textBaseline="top";ctx.font=font(size*w/1440,bold);ctx.fillStyle=color;
          ctx.fillText(s,l*w,t*h,width*w);
        }
      }
      if(cancelled)return;
      canvas.width=w;canvas.height=h;canvas.getContext("2d")!.drawImage(tmp,0,0);
    };
    return {promise:draw(),cancel:()=>{cancelled=true}};
  }
}

export class SlideDeck {
  private cache=new Map<number,Promise<SlidePage>>();
  private layouts=new Map<string,Promise<Map<string,Box>>>();
  private closed=false;
  readonly loadingTask={destroy:async()=>{
    this.closed=true;this.cache.clear();this.layouts.clear();
    if(!this.id.startsWith("pending:"))await invoke("book_data",{action:"release",args:{id:this.id}}).catch(()=>{});
  }};
  private constructor(private id:string,private paths:string[],private width:number,private height:number){}
  static async open(id:string){
    const path="ppt/presentation.xml";
    const doc=await xml(id,path),list=child(doc,"sldIdLst");
    if(!doc||doc.localName!=="presentation"||!list)throw Error("没有可供预览的幻灯片，请检查 PPTX 文件。");
    const links=await relations(id,path);
    const paths=all(list,"sldId").map(s=>links.get(relId(s,"id")||"")||"");
    if(!paths.length||paths.length>50000||paths.some(p=>!/^ppt\/slides\/[^/]+\.xml$/i.test(p)))throw Error("无法读取 PPTX 的放映顺序。");
    const size=child(doc,"sldSz"),w=Number(attr(size,"cx"))||12192000,h=Number(attr(size,"cy"))||6858000;
    if(!(w>0&&h>0&&w/h>=.1&&w/h<=10))throw Error("幻灯片尺寸异常。");
    return new SlideDeck(id,paths,w,h);
  }
  get numPages(){return this.paths.length}
  async getPageLabels(){return null}
  getPage(n:number){
    if(this.closed||!this.paths[n-1])throw Error("无法打开此页。");
    if(!this.cache.has(n)){
      if(this.cache.size>=5)this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(n,this.read(this.paths[n-1]).catch(e=>{this.cache.delete(n);throw e}));
    }
    return this.cache.get(n)!;
  }
  private async read(path:string){
    const [doc,links]=await Promise.all([xml(this.id,path),relations(this.id,path)]);
    const tree=first(doc,"spTree");
    if(!tree)throw Error("幻灯片内容缺失。");
    const base={x:0,y:0,w:1/this.width,h:1/this.height};
    const layoutPath=Array.from(links.values()).find(p=>/^ppt\/slideLayouts\/[^/]+\.xml$/i.test(p));
    if(layoutPath&&!this.layouts.has(layoutPath)){
      this.layouts.set(layoutPath,xml(this.id,layoutPath,true).then(root=>{
        const boxes=new Map<string,Box>();
        if(root)for(const sp of all(root,"sp")){
          const box=coords(transform(sp),base),key=placeholder(sp);
          if(key&&box)boxes.set(key,box);
        }
        return boxes;
      }).catch(()=>new Map()));
    }
    const slots=layoutPath?await this.layouts.get(layoutPath):undefined;
    const bg=color(first(doc,"bgPr"))||"#ffffff",items:Item[]=[];
    const ctx=document.createElement("canvas").getContext("2d")!;
    const embedded=(node:Element)=>links.get(relId(first(node,"blip"),"embed")||"")||"";
    const background=first(doc,"bgPr");
    if(background&&child(background,"blipFill"))items.push({x:0,y:0,w:1,h:1,image:embedded(background),lines:[]});
    let count=0,fallback=0;
    const visit=(group:Element,parent:Box,depth:number)=>{
      if(depth>24)throw Error("课件分组层级过多。");
      for(const el of Array.from(group.children)){
        if(!["sp","pic","grpSp","graphicFrame"].includes(el.localName))continue;
        const xf=transform(el),box=coords(xf,parent)??slots?.get(placeholder(el));
        if(el.localName==="grpSp"){
          const off=child(xf,"chOff"),ext=child(xf,"chExt");
          const w=Number(attr(ext,"cx")),h=Number(attr(ext,"cy"));
          visit(el,box&&w>0&&h>0?{x:box.x-Number(attr(off,"x"))*box.w/w,y:box.y-Number(attr(off,"y"))*box.h/h,w:box.w/w,h:box.h/h}:parent,depth+1);
          continue;
        }
        const paras=paragraphs(el),heading=/^(title|ctrTitle)$/.test(attr(first(el,"ph"),"type"));
        count+=paras.reduce((s,p)=>s+p.text.length,0);
        if(count>100000||items.length>=3000)throw Error("单页内容过多。");
        const props=child(el,"spPr"),fill=color(props);
        const image=el.localName==="pic"||child(props,"blipFill")?embedded(el):undefined;
        if(!paras.length&&!fill&&image===undefined)continue;
        const rect=box??(heading?{x:.05,y:.04,w:.9,h:.16}:{x:.06,y:.24+.18*fallback++,w:.88,h:.17});
        const tint=fill||bg;
        const dark=parseInt(tint.slice(1,3),16)*.3+parseInt(tint.slice(3,5),16)*.59+parseInt(tint.slice(5),16)*.11<120;
        items.push({...rect,fill,image,ellipse:attr(child(props,"prstGeom"),"prst")==="ellipse",
          lines:layout(ctx,rect,paras,this.width,this.height,heading,dark?"#ffffff":"#17263a")});
      }
    };
    visit(tree,base,0);
    return new SlidePage(this.id,this.width/this.height,bg,items);
  }
}
