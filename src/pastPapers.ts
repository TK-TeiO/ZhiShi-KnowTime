import {invoke} from "@tauri-apps/api/core";
import {getDocument,type PDFPageProxy} from "pdfjs-dist";
import {resources} from "./textbooks";
import {readAnswerLines} from "./pastAnswers";
import {savedBank,type Bank,type Problem} from "./questionBank";
import {verifyBankImages} from "./bankImages";
import sources from "./pastPaperSources.json";
import index from "./pastPaperMap.json?raw";

export const subjects:Record<string,string>={english1:"英语一",english2:"英语二",politics:"政治",math1:"数学一",math2:"数学二",cs408:"408 计算机"};
type Cut=[page:number,start:number,end:number];
type Row=[number:string,topic:string,regions:Cut[],answers:number,points:number];
type Layout={answers:number[];widths:string;items:Row[]};
// Layout only. All positions are PDF points measured from the top of the page.
const layouts:Record<string,Layout>=JSON.parse(index);
const assets:Record<string,(string|number)[]>=sources;
export const years=(subject:string)=>Object.keys(layouts).filter(k=>k.startsWith(subject+"-")).map(k=>Number(k.split("-")[1])).reverse();
export const label=(subject:string,year:number)=>subject==="english1"&&year<2010?"英语统考":subjects[subject];
export function files(subject:string,year:number){
  const list=year===2027?[subject==="cs408"?"2027-408.zip":"2027-math-politics-english.zip"]:
    ["questions","answers"].map(role=>Object.keys(assets).find(f=>f.startsWith("all-"+subject+"-"+role))!);
  return list.map(name=>{
    const [tag,size,sha]=assets[name];
    return {name,size:Number(size),sha,link:"https://github.com/CHNragdoll/anki-pipeline/releases/download/"+tag+"/"+name};
  });
}

async function original(asset:ReturnType<typeof files>[number],local?:File[]){
  if(!local)return invoke<ArrayBuffer>("fetch_paper",{name:asset.name});
  const f=local.find(f=>f.name===asset.name);
  if(!f||f.size!==asset.size)throw Error("请选择指定版本的 "+asset.name);
  const data=await f.arrayBuffer();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),n=>n.toString(16).padStart(2,"0")).join("");
  if(hash!==asset.sha)throw Error("文件摘要不匹配，请检查版本。");
  return data;
}
function documentTask(data:ArrayBuffer){
  return getDocument({data:new Uint8Array(data),cMapUrl:resources+"cmaps/",cMapPacked:true,
    standardFontDataUrl:resources+"standard_fonts/",wasmUrl:resources+"wasm/",iccUrl:resources+"iccs/",
    useWorkerFetch:true,maxImageSize:48000000,enableXfa:false});
}

export async function paperBank(subject:string,year:number,signal:AbortSignal,
  say:(s:string)=>void,local?:File[]):Promise<Bank>{
  const layout=layouts[subject+"-"+year];
  if(!layout)throw Error("未收录此年份");
  const src=files(subject,year);
  const parts:ArrayBuffer[]=[];
  for(const [i,asset] of src.entries()){
    signal.throwIfAborted();
    say((local?"校验本地文件":"下载并校验原资料")+" "+(i+1)+" / "+src.length);
    const bytes=await original(asset,local);
    signal.throwIfAborted();
    if(year!==2027){parts.push(bytes);continue}
    const packed=await invoke<ArrayBuffer>("unpack_paper",new Uint8Array(bytes),{headers:{"x-subject":subject}});
    const view=new DataView(packed);
    for(let offset=0;offset<packed.byteLength;){
      const size=view.getUint32(offset,true);offset+=4;
      parts.push(packed.slice(offset,offset+size));offset+=size;
    }
  }
  signal.throwIfAborted();
  const answer=documentTask(parts[1]);
  let keys:string[]=[];
  try{
    const pdf=await answer.promise;
    const text=[];
    for(const n of layout.answers){
      signal.throwIfAborted();
      const page=await pdf.getPage(n);
      text.push(...(await page.getTextContent()).items);
    }
    keys=readAnswerLines(text,layout.widths);
    if(!keys.length||keys.length!==layout.items.reduce((sum,q)=>sum+q[3],0))throw Error("速查表与试题未能匹配，未安装。");
  }finally{await answer.destroy()}

  const title=label(subject,year)+" · "+year+(year===2027?" 回忆版":"");
  const task=documentTask(parts[0]);
  const questions:Problem[]=[];
  const canvas=document.createElement("canvas"),piece=document.createElement("canvas");
  let rendered:PDFPageProxy|undefined;
  const scale=2;
  let offset=0;
  try{
    const pdf=await task.promise;
    for(const [i,[number,topic,areas,count,points]] of layout.items.entries()){
      say("在本机整理 "+(i+1)+" / "+layout.items.length);
      const pictures:string[]=[];
      for(const [page,top,bottom] of areas){
        signal.throwIfAborted();
        if(rendered?.pageNumber!==page){
          rendered?.cleanup();
          rendered=await pdf.getPage(page);
          const viewport=rendered.getViewport({scale});
          canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
          await rendered.render({canvas,viewport,background:"white"}).promise;
        }
        signal.throwIfAborted();
        piece.width=canvas.width-112*scale;
        piece.height=(bottom-top)*scale+16;
        const ctx=piece.getContext("2d")!;
        ctx.fillStyle="white";ctx.fillRect(0,0,piece.width,piece.height);
        ctx.drawImage(canvas,56*scale,top*scale,piece.width,piece.height-16,0,8,piece.width,piece.height-16);
        pictures.push(piece.toDataURL("image/png"));
      }
      const solution=keys.slice(offset,offset+count);offset+=count;
      const reference=count===1?solution[0]:solution.map((v,j)=>(parseInt(number)+j)+". "+v).join("   ");
      const open=topic.includes("作文")||topic==="写作"?"写作开放题，请按要求自评。":topic==="英译汉"?"请自行核对译文，或在练习中选择题图并使用 AI 翻译。":
        "对照原发布方的答案速查或详解自评。速查 PDF 从第 "+layout.answers[0]+" 页起。";
      questions.push({id:"p"+(i+1),number,topic,question:title+"　"+topic+" "+number,
        volume:subject==="math1"&&year<=1996?number.split(" · ")[0]:String(year),
        answer:reference,hint:reference?"":open,picture:pictures[0],
        extras:pictures.length>1?pictures.slice(1):undefined,points:points||undefined});
    }
  }finally{await task.destroy();canvas.width=piece.width=0}
  signal.throwIfAborted();
  const bank=savedBank({id:"upstream-"+subject+"-"+year,title,year:String(year),author:"CHNragdoll · 第三方重排",
    revisionNote:"从原发布方文件在本机整理。客观题答案仅供参考，主观题自行核对。请遵守原资料使用条件，未经授权请勿转发。",edition:1,questions});
  await verifyBankImages(bank);
  return bank;
}
