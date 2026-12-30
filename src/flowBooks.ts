import {invoke} from "@tauri-apps/api/core";
import {fromMarkdown} from "mdast-util-from-markdown";
import type {RootContent} from "mdast";
import type {Chapter,Run} from "./textbooks";

type Format="DOCX"|"EPUB"|"MD";
type Block={text:string;level?:number;code?:boolean;image?:string;breakBefore?:boolean};
type Line={run:Run;size:number;bold:boolean;code?:boolean;image?:string};
const children=(el:Element,tag:string)=>Array.from(el.getElementsByTagNameNS("*",tag));
const attr=(el:Element|undefined,key:string)=>el&&Array.from(el.attributes).find(a=>a.localName===key)?.value||"";
const first=(el:Element,tag:string)=>el.getElementsByTagNameNS("*",tag)[0];
const picture=/\.(png|jpe?g|bmp|gif|webp)$/i;
function resolvePart(base:string,href:string){
  let path:string;
  try{path=decodeURIComponent(href.split("#")[0])}catch{return ""}
  if(!path||path.startsWith("//")||/[:\\?#\0]/.test(path))return "";
  const parts=path.startsWith("/")?[]:base.split("/").slice(0,-1);
  for(const p of path.split("/")){
    if(p===".."){if(!parts.pop())return ""}
    else if(p&&p!==".")parts.push(p);
  }
  return parts.join("/");
}
function markdown(source:string){
  const blocks:Block[]=[];
  function inline(n:RootContent):string{
    if(n.type==="html")return "";
    if(n.type==="break")return "\n";
    if(n.type==="image"||n.type==="imageReference")return "〔图片："+(n.alt||"未嵌入")+"〕";
    if("value" in n)return n.value;
    return "children" in n?n.children.map(inline).join(""):"";
  }
  function parse(n:RootContent,prefix=""){
    if(n.type==="list")n.children.forEach((li,i)=>parse(li,n.ordered?((n.start??1)+i)+". ":"• "));
    else if(n.type==="listItem"||n.type==="blockquote")n.children.forEach((v,i)=>parse(v,n.type==="blockquote"?"│ ":i?"  ":prefix));
    else if(n.type!=="definition")blocks.push({text:prefix+inline(n),level:n.type==="heading"?n.depth:0,code:n.type==="code"});
  }
  fromMarkdown(source).children.forEach(n=>parse(n));
  return blocks;
}
function word(doc:Element,relations?:Element){
  const links=new Map<string,string>();
  if(relations)for(const r of children(relations,"Relationship")){
    if(attr(r,"TargetMode")!=="External")links.set(attr(r,"Id"),resolvePart("word/document.xml",attr(r,"Target")));
  }
  const blocks:Block[]=[];
  const body=first(doc,"body");
  if(!body)throw Error("Word 正文缺失。");
  for(const p of children(body,"p")){
    const style=attr(first(p,"pStyle"),"val");
    const outline=attr(first(p,"outlineLvl"),"val");
    const level=Number(/^(?:heading|标题)\s*(\d)/i.exec(style)?.[1])||(/^(title|标题)$/i.test(style)?1:outline?Number(outline)+1:0);
    let text="",breakBefore=!!first(p,"pageBreakBefore");
    const flush=()=>{if(text.trim()){blocks.push({text,level,breakBefore});breakBefore=false}text=""};
    for(const el of p.getElementsByTagName("*")){
      if(el.localName==="t")text+=el.textContent;
      if(el.localName==="tab")text+="    ";
      if(el.localName==="br"){
        if(attr(el,"type")==="page"){flush();breakBefore=true}
        else text+="\n";
      }
      if(el.localName==="blip"){
        flush();
        const image=links.get(attr(el,"embed"));
        blocks.push({text:"",image:image?.startsWith("word/media/")?image:"",breakBefore});
        breakBefore=false;
      }
    }
    flush();
    if(breakBefore)blocks.push({text:"",breakBefore:true});
  }
  return blocks;
}
function chapter(root:Element,path:string){
  const blocks:Block[]=[];
  let text="";
  const flush=(level=0)=>{if(text.trim())blocks.push({text:text.trim(),level});text=""};
  function walk(el:Element,level:number,depth:number){
    if(depth>80)throw Error("电子书嵌套过深。");
    const tag=el.localName.toLowerCase();
    if(["script","style","iframe","object","head","noscript","audio","video"].includes(tag)||el.hasAttribute("hidden"))return;
    if(tag==="img"||tag==="image"){
      flush(level);
      blocks.push({text:"",image:resolvePart(path,attr(el,"src")||attr(el,"href"))});return;
    }
    if(tag==="br"){text+="\n";return}
    const block=/^(p|div|h[1-6]|li|tr|section|blockquote|pre|figure|article)$/.test(tag);
    if(block)flush(level);
    if(/^h[1-6]$/.test(tag))level=Number(tag[1]);
    if(tag==="li")text+="• ";
    for(const n of el.childNodes){
      if(n.nodeType===Node.TEXT_NODE)text+=n.textContent?.replace(/\s+/g," ")||"";
      else if(n.nodeType===Node.ELEMENT_NODE)walk(n as Element,level,depth+1);
    }
    if(tag==="td"||tag==="th")text+="   ";
    if(block)flush(level);
  }
  walk(first(root,"body")??root,0,0);flush();
  if(blocks.length)blocks[0].breakBefore=true;
  return blocks;
}

const W=900,H=1190,pad=70;
// Fixed layout units, independent of system fonts, window width and zoom.
// Ink and note anchors use the same coordinates as the rendered text.
function paginate(blocks:Block[]){
  const pages:Line[][]=[],outline:Chapter[]=[];
  let lines:Line[]=[],y=pad;
  function next(){
    if(lines.length)pages.push(lines);
    if(pages.length>5000)throw Error("超过 5000 个阅读页，请分卷导入。");
    lines=[];y=pad;
  }
  for(const block of blocks){
    const {level=0,code,image}=block;
    if(block.breakBefore||level===1)next();
    if(image!==undefined){
      if(y+344>H-pad)next();
      lines.push({image,run:["",pad/W,y/H,1-2*pad/W,330/H],size:0,bold:false});y+=350;continue;
    }
    if(!block.text.trim())continue;
    const size=level===1?36:level===2?30:level?26:code?20:23;
    const step=Math.ceil(size*1.64);
    if(level){
      if(y+step+80>H-pad)next();
      outline.push({title:block.text.slice(0,100),page:pages.length+1,depth:Math.min(level-1,5),y:y/H});
    }
    let row="",width=0;
    function emit(){
      if(y+step>H-pad)next();
      if(row.trim())lines.push({run:[row,pad/W,y/H,width/W,(size+5)/H],size,bold:!!level,code});
      row="";width=0;y+=step;
    }
    for(const char of block.text.replace(/\t/g,"    ")){
      if(char==="\n"){emit();continue}
      const dx=size*(char.charCodeAt(0)>255?1:/[MW@]/.test(char)?.91:char===" "?.33:.56);
      if(width+dx>W-2*pad)emit();
      row+=char;width+=dx;
    }
    if(row)emit();
    y+=level?14:12;
  }
  next();
  if(!pages.length)throw Error("未找到可阅读的正文或内嵌图片。");
  return {pages,outline};
}
const part=(id:string,format:Format,name:string)=>invoke<ArrayBuffer>("book_part",{id,format,name});
export class FlowPage {
  constructor(private id:string,private format:Format,private lines:Line[]){}
  get runs(){return this.lines.filter(l=>l.run[0]).map(l=>l.run)}
  cleanup(){}
  render(canvas:HTMLCanvasElement,pixels:number,ocr=false){
    let stopped=false;
    const draw=async()=>{
      const tmp=document.createElement("canvas"),scale=Math.min(pixels/W,3600/H);
      tmp.width=Math.ceil(W*scale);tmp.height=Math.ceil(H*scale);
      const ctx=tmp.getContext("2d")!;
      ctx.scale(scale,scale);ctx.fillStyle="#fff";ctx.fillRect(0,0,W,H);
      ctx.textBaseline="top";
      for(const line of this.lines){
        if(stopped)return;
        const [s,left,top,width,height]=line.run,x=left*W,y=top*H,w=width*W,h=height*H;
        if(line.image!==undefined){
          try{
            if(!picture.test(line.image))throw Error();
            const bytes=await part(this.id,this.format,line.image);
            if(stopped)return;
            const bitmap=await createImageBitmap(new Blob([bytes]));
            try{
              const k=Math.min(w/bitmap.width,h/bitmap.height);
              ctx.drawImage(bitmap,x+(w-bitmap.width*k)/2,y+(h-bitmap.height*k)/2,bitmap.width*k,bitmap.height*k);
            }finally{bitmap.close()}
          }catch{
            if(ocr)throw Error("图片未能显示，无法识别。");
            ctx.fillStyle="#eef3f5";ctx.fillRect(x,y,w,h);
            ctx.fillStyle="#526276";ctx.font="20px sans-serif";ctx.fillText("图片未嵌入或格式暂不支持",x+28,y+28);
          }
          continue;
        }
        if(line.code){ctx.fillStyle="#eef5f4";ctx.fillRect(x-10,y-5,W-2*pad+20,34)}
        ctx.fillStyle=line.bold?"#125e57":"#202e3b";
        ctx.font=(line.bold?"bold ":"")+line.size+(line.code?'px monospace':'px "Microsoft YaHei", sans-serif');
        ctx.fillText(s,x,y,W-2*pad);
      }
      if(stopped)return;
      canvas.width=tmp.width;canvas.height=tmp.height;canvas.getContext("2d")!.drawImage(tmp,0,0);
    };
    return {promise:draw(),cancel:()=>{stopped=true}};
  }
}
export class FlowBook {
  private constructor(private id:string,private format:Format,private content:ReturnType<typeof paginate>){}
  get numPages(){return this.content.pages.length}
  get outline(){return this.content.outline}
  async getPageLabels(){return null}
  async getPage(n:number){
    const lines=this.content.pages[n-1];
    if(!lines)throw Error("阅读页不存在。");
    return new FlowPage(this.id,this.format,lines);
  }
  readonly loadingTask={destroy:async()=>{
    if(this.format!=="MD"&&!this.id.startsWith("pending:"))await invoke("book_data",{action:"release",args:{id:this.id}}).catch(()=>{});
  }};
  static async open(id:string,format:Format,size:number,signal?:AbortSignal){
    const decode=(b:ArrayBuffer)=>{
      try{return new TextDecoder("utf-8",{fatal:true}).decode(b)}
      catch{throw Error("请将文本编码转换为 UTF-8。")}
    };
    if(format==="MD"){
      const raw=decode(await invoke<ArrayBuffer>("book_range",{id,begin:0,end:size,markdown:true}));
      if(raw.includes("\0"))throw Error("文件不是 UTF-8 Markdown。");
      return new FlowBook(id,format,paginate(markdown(raw)));
    }
    let total=0;
    async function xml(path:string,optional=false){
      signal?.throwIfAborted();
      if(!path)throw Error("文档中的章节链接无效。");
      const buf=await part(id,format,path);
      if(!buf.byteLength&&optional)return;
      if(!buf.byteLength)throw Error("缺少文档正文或章节。");
      total+=buf.byteLength;
      if(total>32*1024*1024)throw Error("正文超过 32 MB，请分卷导入。");
      const text=decode(buf).replace(/<!DOCTYPE\s+html(?:\s+(?:PUBLIC|SYSTEM)\s+[^<>[\]]*)?\s*>/i,"").replace(/&nbsp;/g,"&#160;");
      if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error("不支持此文档的实体声明。");
      const doc=new DOMParser().parseFromString(text,"application/xml").documentElement;
      if(doc.localName==="parsererror"||first(doc,"parsererror"))throw Error("无法解析正文，请确认文件完整且未加密。");
      return doc;
    }
    let blocks:Block[]=[];
    if(format==="DOCX")blocks=word((await xml("word/document.xml"))!,await xml("word/_rels/document.xml.rels",true));
    else{
      const container=(await xml("META-INF/container.xml"))!;
      const path=attr(first(container,"rootfile"),"full-path");
      const manifest=(await xml(resolvePart("",path)))!;
      const map=new Map(children(manifest,"item").map(el=>[attr(el,"id"),resolvePart(path,attr(el,"href"))]));
      const refs=children(manifest,"itemref");
      if(!refs.length||refs.length>3000)throw Error("电子书缺少阅读顺序或章节过多。");
      for(const ref of refs){
        const file=map.get(attr(ref,"idref"))||"";
        const doc=(await xml(file))!;
        for(const b of chapter(doc,file))blocks.push(b);
      }
    }
    return new FlowBook(id,format,paginate(blocks));
  }
}
