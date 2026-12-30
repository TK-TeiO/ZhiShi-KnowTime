/// <reference types="vite/client" />
import { invoke } from "@tauri-apps/api/core";
import {getDocument, PDFDataRangeTransport, GlobalWorkerOptions, Util, type PDFDocumentProxy, type PDFPageProxy} from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.mjs?url";

GlobalWorkerOptions.workerSrc=worker;
const resources=new URL(import.meta.env.DEV?"/node_modules/pdfjs-dist/":"/pdf/",location.href).href;
export type Position={page:number;zoom:number;term:string;y:number};
export type Book={id:string;title:string;pages:number;size:number;pos:Partial<Position>;indexed:number};
export type Run=[string,number,number,number,number];
export type Kind="text"|"scan"|"ocr"|"failed";
export type Hit={id:string;n:number;kind:Kind;excerpt:string};
export type Chapter={title:string;page:number;depth:number};
export function data<T=void>(action:string,args:object={}){
  return invoke<T>("book_data",{action,args});
}

const chunk=1024*1024;
type Source=Pick<Book,"size"|"id">;
async function bytes(src:Source,begin:number,end:number){
  if(end-begin<=4*chunk)return new Uint8Array(await invoke<ArrayBuffer>("book_range",{id:src.id,begin,end}));
  const result=new Uint8Array(end-begin);
  for(let i=begin;i<end;i+=4*chunk)result.set(await bytes(src,i,Math.min(end,i+4*chunk)),i-begin);
  return result;
}
export async function loadBook(src:Source,fail:(e:string)=>void){
  const initial=await bytes(src,0,Math.min(chunk,src.size));
  let stopped=false;
  class Ranges extends PDFDataRangeTransport{
    abort(){stopped=true}
    requestDataRange(start:number,end:number){
      void bytes(src,start,end).then(b=>{if(!stopped)this.onDataRange(start,b)}).catch(()=>{
        if(!stopped){fail("读取书架副本失败，请重新导入原件。");void task.destroy()}
      });
    }
  }
  const task=getDocument({
    range:new Ranges(src.size,initial,true),rangeChunkSize:chunk,disableAutoFetch:true,disableStream:true,
    cMapUrl:resources+"cmaps/",cMapPacked:true,standardFontDataUrl:resources+"standard_fonts/",
    wasmUrl:resources+"wasm/",iccUrl:resources+"iccs/",useWorkerFetch:true,
    maxImageSize:48000000,enableXfa:false,stopAtErrors:false
  });
  try{return await task.promise}
  catch(e){await task.destroy().catch(()=>{});throw Error((e as Error).name==="PasswordException"?"暂不支持加密 PDF，请先提供未加密副本。":"PDF 无法打开，请检查文件是否完整。")}
}
export async function importFile(progress:(n:number)=>void,signal:AbortSignal){
  const token=crypto.getRandomValues(new Uint32Array(1))[0];
  const file=await invoke<{size:number;title:string}|null>("book_pick",{token});
  if(!file)return;
  try{
    for(let offset=0;offset<file.size;){
      signal.throwIfAborted();
      offset=await invoke<number>("book_copy",{token,offset});
      progress(Math.floor(100*offset/file.size));
    }
    signal.throwIfAborted();
    const pdf=await loadBook({id:"pending:"+token,size:file.size},()=>{});
    const n=pdf.numPages;
    await pdf.loadingTask.destroy();
    signal.throwIfAborted();
    return await data<{id:string;duplicate:boolean}>("import",{token,title:file.title,size:file.size,n});
  }catch(e){await data("cancel",{token}).catch(()=>{});throw e}
}
export async function chapters(doc:PDFDocumentProxy){
  const roots=await doc.getOutline(),result:Chapter[]=[];
  async function walk(list:typeof roots,depth:number){
    for(const item of list||[]){
      if(result.length>=3000||depth>16)return;
      try{
        const dest=typeof item.dest==="string"?await doc.getDestination(item.dest):item.dest;
        if(dest?.length){
          const index=typeof dest[0]==="number"?dest[0]:await doc.getPageIndex(dest[0]);
          if(index>=0&&index<doc.numPages)result.push({title:item.title,page:index+1,depth});
        }
      }catch{/* External and broken destinations do not disable the rest of the outline. */}
      await walk(item.items,depth+1);
    }
  }
  await walk(roots,0);
  return result;
}

export function render(page:PDFPageProxy,canvas:HTMLCanvasElement,pixels:number){
  const view=page.getViewport({scale:1});
  const scale=Math.min(pixels/view.width,3600/Math.max(view.width,view.height));
  const viewport=page.getViewport({scale});
  canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
  return page.render({canvas,viewport,background:"white"});
}
async function readText(page:PDFPageProxy){
  const view=page.getViewport({scale:1});
  const {items}=await page.getTextContent();
  const runs:Run[]=[];
  for(const item of items){
    if(!("str" in item)||!item.str.trim())continue;
    const [a,b,c,d,x,y]=Util.transform(view.transform,item.transform);
    const height=Math.hypot(c,d)||item.height||10,angle=Math.atan2(b,a);
    const dx=Math.cos(angle)*item.width,dy=Math.sin(angle)*item.width;
    const hx=Math.sin(angle)*height,hy=-Math.cos(angle)*height;
    runs.push([item.str,(x+Math.min(0,dx)+Math.min(0,hx))/view.width,
      (y+Math.min(0,dy)+Math.min(0,hy))/view.height,(Math.abs(dx)+Math.abs(hx))/view.width,
      (Math.abs(dy)+Math.abs(hy))/view.height]);
  }
  return runs;
}
async function recognize(page:PDFPageProxy){
  const canvas=document.createElement("canvas");
  try{
    await render(page,canvas,1700).promise;
    const {width,height}=canvas;
    const rgba=canvas.getContext("2d")!.getImageData(0,0,width,height).data;
    const pixels=new Uint8Array(width*height);
    for(let i=0;i<pixels.length;i++)pixels[i]=(rgba[i*4]*77+rgba[i*4+1]*150+rgba[i*4+2]*29)>>8;
    return await invoke<Run[]>("book_ocr",pixels.buffer,{headers:{width:String(width),height:String(height)}});
  }finally{canvas.width=canvas.height=0}
}
export async function indexPage(doc:PDFDocumentProxy,id:string,n:number,mode:"text"|"auto"|"ocr",current:()=>number,signal:AbortSignal){
  const page=await doc.getPage(n);
  try{
    let runs=mode==="ocr"?[]:await readText(page);
    let kind:Kind=runs.length?"text":"scan";
    signal.throwIfAborted();
    if(mode==="ocr"||mode==="auto"&&runs.reduce((s,r)=>s+r[0].trim().length,0)<12){
      const words=await recognize(page);
      if(words.length||!runs.length){runs=words;kind="ocr"}
    }
    signal.throwIfAborted();
    await data("put",{id,n,kind,runs});
    return {kind,runs};
  }finally{if(current()!==n)page.cleanup()}
}
export function clean(s:string){return s.replace(/\s+/gu,"").toLowerCase()}
export function matched(runs:Run[],term:string){
  const needle=clean(term);
  if(!needle)return [];
  const text=runs.map(r=>clean(r[0])).join("");
  let start=text.indexOf(needle),pos=0;
  return runs.filter(r=>{
    while(start!==-1&&start+needle.length<=pos)start=text.indexOf(needle,start+needle.length);
    pos+=clean(r[0]).length;
    return start!==-1&&pos>start;
  });
}
export function prose(runs:Run[]){
  let last:Run|undefined;
  return runs.map(r=>{
    const prefix=!last?"":Math.abs(last[2]-r[2])>Math.max(last[4],r[4])*.6?"\n":
      /[a-z0-9]$/i.test(last[0])&&/^[a-z0-9]/i.test(r[0])?" ":"";
    last=r;return prefix+r[0];
  }).join("");
}
