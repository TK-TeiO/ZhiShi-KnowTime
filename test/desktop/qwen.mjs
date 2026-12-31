import {desktop} from "./desktop.mjs";
import {fixture} from "../integration/flow.mjs";
import * as fs from "node:fs/promises";
import {join,dirname,resolve,sep} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
const pack="Qwen3-TTS-0.6B-v1", voiceRoot=resolve("语音模型",pack);
// Opt-in, local hardware only. The normal verification suite never starts a real model.
// Run from the repository root after installing the pack. Only fixture audio is saved.
const result=resolve("测试输出");
await fs.mkdir(result,{recursive:true});
const tmp=await fs.realpath(result);
assert.equal(tmp,result);
process.env.TEMP=process.env.TMP=tmp;
const exe=resolve("知时.exe");
const b=(root,name)=>root.getByRole("button",{name,exact:true});
const begin=Date.now();
async function capture(page){
 await page.evaluate(()=>{
   window.framesQ=[];window.filesQ=[];window.startQ=performance.now();
   // Record the actual PCM scheduled in this disposable WebView, without
   // changing the system volume or playing test speech through the speakers.
   const start=AudioBufferSourceNode.prototype.start;
   const original=URL.createObjectURL;
   const play=HTMLMediaElement.prototype.play;
   HTMLMediaElement.prototype.play=function(){this.muted=true;return play.apply(this,arguments)};
   URL.createObjectURL=function(blob){
     if(blob.type==="audio/wav"){
       window.filesQ.push([performance.now()-window.startQ,blob.size]);
     }
     return original.apply(this,arguments)
   };
   AudioBufferSourceNode.prototype.start=function(){
     const buf=this.buffer,channel=buf.getChannelData(0),data=new Int16Array(channel.length);
     for(let i=0;i<data.length;i++)data[i]=Math.round(32768*channel[i]);
     window.framesQ.push([performance.now()-window.startQ,btoa(String.fromCharCode(...new Uint8Array(data.buffer)))]);
     this.disconnect();
     const mute=this.context.createGain();mute.gain.value=0;this.connect(mute);mute.connect(this.context.destination);
     return start.apply(this,arguments)
   };
 });
}
async function clip(p,root,button,label,cached=false){
 await p.evaluate(()=>{window.framesQ=[];window.filesQ=[];window.startQ=performance.now()});
 await button.click();
 await p.waitForFunction(()=>window.framesQ.length||window.filesQ.length||document.querySelector('.sc-qwen [role=alert],.en-card [role=alert]'),null,{timeout:245000});
 const error=await root.locator("[role=alert]").allTextContents();
 if(error.length)throw Error(error.join(","));
 await b(root,"停止").waitFor({state:"hidden",timeout:30000});
 const {frames,files}=await p.evaluate(()=>({frames:window.framesQ,files:window.filesQ}));
 if(cached){assert.equal(frames.length,0);assert(files.length);console.log(label,"wav replay",files);return;}
 assert(frames.length,"missing stream "+label+" "+JSON.stringify(files));
 const pcm=Buffer.concat(frames.map(x=>Buffer.from(x[1],"base64")));
 let peak=0;
 for(let i=0;i<pcm.length;i+=2)peak=Math.max(peak,Math.abs(pcm.readInt16LE(i)));
 assert(peak>300&&pcm.length>4800);
 const header=Buffer.alloc(44);
 header.write("RIFF");header.writeUInt32LE(pcm.length+36,4);header.write("WAVEfmt ",8);
 header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
 header.writeUInt32LE(24000,24);header.writeUInt32LE(48000,28);header.writeUInt16LE(2,32);
 header.writeUInt16LE(16,34);header.write("data",36);header.writeUInt32LE(pcm.length,40);
 if(!["中断后","跟读"].includes(label))await fs.writeFile(join(result,"千问朗读-"+label+".wav"),Buffer.concat([header,pcm]));
 console.log(label,"first ms",Math.round(frames[0][0]),"end ms",Math.round(frames.at(-1)[0]),"duration s",pcm.length/48000,"peak",peak);
}
async function center(p){
 await b(p,"设置").click();await b(p,"AI 服务中心").click();
 await b(p.locator(".sc-center nav"),"本地模型").click();
 const ui=p.getByRole("group",{name:"千问本机朗读"});
 await b(ui,"音色与试听").click({timeout:7000});
 await b(ui,"试听").waitFor({timeout:7000});
 return ui;
}
async function waitUnloaded(ui){
 await ui.getByText(/预留显存 [0-9.]+ GiB/).waitFor({timeout:6000});
 await b(ui,"释放显存").click({timeout:6000});
 await ui.getByText("已安装 · 按需启动").waitFor({timeout:5000});
}

await desktop(exe,fixture("http://127.0.0.1:19264/fixture"),async(start,read,library)=>{
 const root=await fs.realpath(dirname(library));
 assert(root.startsWith(tmp+sep+"zhishi-ui-"));
 assert.equal(voiceRoot,await fs.realpath(voiceRoot));
 const target=join(root,"语音模型",pack);
 // The runtime is read-only (-B, no user imports). Share just these files
 // with the disposable copy on the same volume, without copying 9 GB of data.
 const files=[];
 async function copyTree(from,to){
   await fs.mkdir(to,{recursive:true});
   for(const f of await fs.readdir(from,{withFileTypes:true})){
     assert(!f.isSymbolicLink());
     const path=join(from,f.name),out=join(to,f.name);
     if(f.isDirectory())await copyTree(path,out);
     else {assert(f.isFile());files.push([path,out]);}
   }
 }
 await copyTree(voiceRoot,target);
 await Promise.all(Array.from({length:12},async()=>{
    while(files.length){const [from,to]=files.pop();await fs.link(from,to);}
 }));
 console.log("pack available",Math.round((Date.now()-begin)/1000));
 let page=await start();
 let ui=await center(page);
 await capture(page);
 await ui.getByText("已安装 · 按需启动").waitFor({timeout:7000});
 await b(ui,"用于英语朗读").click();
 await ui.getByText("已用于英语朗读").waitFor();
 const listen=b(ui,"试听");
 await clip(page,ui,listen,"英文");
 await ui.getByRole("combobox",{name:"朗读音色"}).selectOption("serena");
 await b(ui,"中文").click();await clip(page,ui,listen,"中文");
 await b(ui,"中英混读").click();await clip(page,ui,listen,"中英混读");
 await ui.scrollIntoViewIfNeeded();
 await ui.screenshot({path:join(result,"千问朗读-试听.png")});
 await ui.getByRole("combobox",{name:"朗读音色"}).selectOption("aiden");
 await page.evaluate(()=>{window.framesQ=[];});
 await listen.click();await page.waitForFunction(()=>window.framesQ.length>0,null,{timeout:8000});
 await b(ui,"停止").click();
 await b(ui,"英语").click();
 await clip(page,ui,listen,"中断后");
 await waitUnloaded(ui);
 console.log("interruption, reuse and release passed");
 await delay(1500);
 page=await start(undefined,true);
 await capture(page);
 await b(page,"设置").click();
 await b(page,"AI 服务中心").click();
 const english=page.locator(".sc-center").getByRole("combobox",{name:"英语朗读",exact:true});
 await english.locator("option:checked").filter({hasText:"本机千问朗读"}).waitFor({state:"attached"});
 assert.equal(await english.inputValue(),"qwen");
 await b(page,"学习与英语").click();
 const example=page.locator(".en-example");await example.locator("summary").click();
 const word=example.locator('button[title="听单词 moon"]');
 await clip(page,example,word,"重启点词");
 await clip(page,example,b(example,"听示范"),"跟读");
 await clip(page,example,b(example,"慢读 0.75×"),"慢读",true);
 await clip(page,example,word,"点词",true);
 await example.screenshot({path:join(result,"千问朗读-跟读.png")});
 await b(page,"AI 服务中心").click();await b(page.locator(".sc-center nav"),"本地模型").click();
 await waitUnloaded(page.getByRole("group",{name:"千问本机朗读"}));
 console.log("PASS daily restart and playback");
},{offlineCatalog:{models:[]}});
