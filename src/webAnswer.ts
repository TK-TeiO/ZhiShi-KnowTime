import { dependencies, embedLibraries } from "./offlineLibraries.ts";
import { mirror } from "./programView.ts";
import { richCopy } from "./excerptPaste.ts";
import { firstLine, pieceFor, staticText, type Piece } from "./excerpts.ts";
import { localKnowledge, withoutAddresses } from "./answerKnowledge.ts";
import { parseBody } from "./noteFormat.ts";
import { readProgram } from "./programFormat.ts";
import { checkSecrets } from "./quickIntake.ts";
import { websites, type Website } from "./officialLayout.ts";
import type { Intake } from "./noteIntake.ts";
import { markWebPiece } from "./webPiece.ts";

type Media = {kind:"demo"|"image";title:string;content:string|null};
export type Snapshot = {html:string;media:Media[]};
type Probe = (html:string)=>Promise<boolean>;

function inert(html:string) {
  const template=document.createElement("template");
  template.innerHTML=html;
  return template.content;
}

// Does the component start in the SAME VM used by the reader? Never load page
// markup in a live browsing context. Even this probe only exchanges JSON.
export async function probeProgram(html:string) {
  const libs=dependencies(html);
  const scene=libs.includes("three")?(await import("./sceneView.ts")).createScene:undefined;
  return new Promise<boolean>((resolve)=>{
    const doc=document.implementation.createHTMLDocument("");
    const view=mirror(doc,doc.createElement("style"),scene);
    const worker=new Worker(new URL("./programWorker.ts",import.meta.url),{type:"module"});
    const finish=(ok:boolean)=>{clearTimeout(timer);worker.terminate();view.dispose();resolve(ok);};
    const timer=setTimeout(()=>finish(false),6500);
    let first=true;
    worker.onerror=worker.onmessageerror=()=>finish(false);
    worker.onmessage=({data})=>{
      try{
        if(!data) return finish(false);
        view.render(data);
        if(first){first=false;worker.postMessage({width:720,time:32,events:[]});}
        else if(libs.length && doc.body.querySelector("canvas") && !doc.body.querySelector("canvas > img")) finish(false);
        else finish(!!doc.body.querySelector("svg,canvas,button,input,select,details,[role=button]")||!!doc.body.textContent?.trim()||/@keyframes/i.test(html));
      }catch{finish(false)}
    };
    worker.postMessage({html,width:720,time:0,theme:"light"});
  });
}

function program(part:Media, reasons:Set<string>){
  const raw=part.content?.trim();
  if(!raw || raw.length>180000)return;
  const root=inert(raw);
  const marker=embedLibraries(root);
  if(marker===undefined){reasons.add("演示引用了尚未内置的脚本或模块");return}
  if(root.querySelector("iframe, script[src], object, embed, link, base, meta, form, input[type=password], video, audio, img, script[type=module]"))return;
  for(const node of root.querySelectorAll("style")){
    // Drop CSS comments & the unused provider checkbox sprite. Other remote
    // dependencies are not silently discarded.
    node.textContent=(node.textContent||"").replace(/\/\*[\s\S]*?\*\//g,"")
      .replace(/^\s*--checkmark-image:\s*url\(.+$/gm,"");
    if(/@import|@font-face|url\(\s*(?!['"]?#[\w-]+['"]?\s*\))/i.test(node.textContent))return;
  }
  for(const s of root.querySelectorAll("script")){
    if(s.type&&!/^(?:text|application)\/javascript$/i.test(s.type))return;
    if(/\b(?:fetch|XMLHttpRequest|WebSocket|postMessage|importScripts|localStorage|sessionStorage|navigator|__TAURI__|cookie)\s*[.([]|\bimport\s*(?:\(|[{*'"])/i.test(s.textContent||""))return;
  }
  if(/\b(?:window|self|globalThis|document)\s*\.\s*(?:parent|top|location|opener|cookie)\b/i.test(raw))return;
  if(!root.querySelector("script,[onclick],[oninput],[onchange],details,svg,canvas") && !/@keyframes/i.test(raw))return;
  const title=(root.querySelector("h1,h2,h3,h4,[role=heading]")?.textContent||part.title||"交互演示")
    .replace(/[<>&\n\r]/g," ").trim().slice(0,90);
  const holder=root.ownerDocument.createElement("div");
  holder.append(root);
  const html='<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>'+title+
    "</title>"+marker+"</head><body><main>"+holder.innerHTML+"</main></body></html>";
  if(!readProgram("zhishi-app",html))return;
  checkSecrets(html);
  const fence="~".repeat((html.match(/~{3,}/g)||[]).reduce((n,s)=>Math.max(n,s.length+1),3));
  return {title,html,fence:fence+"zhishi-app\n"+html+"\n"+fence};
}

async function picture(value:string|null) {
  if(!value||!/^data:image\/(?:png|gif|webp|jpeg);base64,[a-z0-9+/]+=*$/i.test(value)||value.length>6000000)return;
  const bytes=Uint8Array.from(atob(value.split(",")[1]),s=>s.charCodeAt(0));
  const image=await createImageBitmap(new Blob([bytes]));
  try{
    if(image.width*image.height>40000000)return;
    const canvas=document.createElement("canvas");
    canvas.width=image.width; canvas.height=image.height;
    const ctx=canvas.getContext("2d");
    if(!ctx)return;
    ctx.drawImage(image,0,0);
    return canvas.toDataURL("image/png");
  }finally{image.close()}
}

// A random separator cannot be supplied by the page. Only branches below can
// insert program fences. Copied text, code samples and imported drafts stay inert.
export async function webAnswer(snapshot:Snapshot,site:Website,probe:Probe=probeProgram){
  const source=websites[site].source;
  const root=inert(snapshot.html);
  const ticket="ZS"+crypto.randomUUID().replaceAll("-","")+"Z";
  const queue:Media[]=[];
  for(const el of root.querySelectorAll("iframe,img,canvas,svg,video")){
    if(!root.contains(el)||el.closest("pre,code,math,.katex"))continue;
    if(el.localName==="svg" && !el.querySelector("text")&& !el.hasAttribute("viewBox") && !el.hasAttribute("viewbox")){el.remove();continue}
    let part:Media|undefined;
    if(el.hasAttribute("data-asset"))part=snapshot.media[Number(el.getAttribute("data-asset"))];
    if(el.localName==="svg"){
      for(const attr of [el,...el.querySelectorAll("*")])for(const key of attr.getAttributeNames())if(/^on/i.test(key))attr.removeAttribute(key);
      el.querySelectorAll("script,foreignObject").forEach(n=>n.remove());
      part={kind:"demo",title:"图示",content:el.outerHTML};
    }
    queue.push(part||{kind:"demo",title:"未加载的内容",content:null});
    el.replaceWith("\n\n"+ticket+"\n\n");
  }
  if(queue.length>50)throw Error("本条回答的附件过多，请分段收藏。");
  for(const el of root.querySelectorAll("[data-math],[data-tex],[data-latex]")){
    const tex=el.getAttribute("data-math")||el.getAttribute("data-tex")||el.getAttribute("data-latex");
    if(tex&&!el.textContent?.includes(ticket))el.replaceWith("$"+tex+"$");
  }
  const rendered=richCopy(root,true);
  const chunks=rendered.split(ticket);
  if(chunks.length!==queue.length+1)throw Error("未能确定附件位置，请等回答完整显示后再收藏。");
  const pieces:Piece[]=[],missing:string[]=[],samples:string[]=[];
  let answer="",sample="",title="",demos=0,images=0;
  const programs:string[]=[];
  const reasons=new Set<string>();
  function flush(photo?:string){
    if(!photo&&!answer.trim())return;
    const piece=pieceFor("",source,photo);
    piece.answer=answer.trim();
    piece.excerpt.imageAfter=!!photo;
    piece.question=firstLine(sample)||title||"官网回答";
    const clips=parseBody(piece.answer,true).clips;
    if(clips.length!==programs.length||clips.some((c,i)=>c.spec.kind!=="program"||c.spec.html!==programs[i]))
      throw Error("回答中的代码与演示边界不清，请使用选中收藏。");
    markWebPiece(piece,sample.trim());
    pieces.push(piece);
    samples.push(sample);
    answer=sample="";programs.length=0;
  }
  for(const [i,chunk] of chunks.entries()){
    const text=staticText(chunk);
    checkSecrets(text);
    if(text&&!title)title=firstLine(withoutAddresses(text)).slice(0,64);
    if(text.includes("〔待补图"))missing.push("图表");
    answer+="\n\n"+text;sample+="\n\n"+text;
    const part=queue[i];
    if(!part)break;
    const label=staticText(part.title).replace(/[\x60~<>\n]/g," ").slice(0,80)||(part.kind==="demo"?"交互演示":"插图");
    checkSecrets(label);
    if(part.kind==="image"){
      const photo=await picture(part.content).catch(()=>undefined);
      if(photo){images++;flush(photo);continue}
    }else{
      const block=program(part,reasons);
      if(block && demos<12 && await probe(block.html).catch(()=>false)){
        demos++;
        programs.push(block.html);
        answer+="\n\n"+block.fence;
        sample+="\n\n"+block.title;
        if(!title)title=block.title;
        continue;
      }
      if(block)reasons.add(demos>=12 ? "单次最多保存 12 个演示" : "演示未通过离线试运行");
      if(!part.content)reasons.add("未取得独立演示内容");
    }
    missing.push(label);
    answer+="\n\n> "+label+"（未能离线保存，请在官网查看）";
  }
  flush();
  const words=samples.join("\n").trim();
  if(!pieces.length||(!words&&!images))throw Error("未找到可保存的正文或独立演示，请在官网展开内容后重试。");
  title=title||"官网回答";
  const input:Intake={collected:true,title,pieces,tags:localKnowledge(title,words.slice(0,36000)).tags,category:"",
    capture:{demos,images,missing,...(reasons.size ? {reasons:[...reasons]} : {})}};
  return input;
}
