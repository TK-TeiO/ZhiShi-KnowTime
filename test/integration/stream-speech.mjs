// Opt-in integration. Input = the pinned, public FunASR WAV supplied on the CLI.
// No physical microphone, sound output, real learning library or cloud calls.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {resolve,join,dirname} from "node:path";
import {mkdir,readFile,cp,link,copyFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {desktop} from "../desktop/desktop.mjs";
import {fixture} from "./flow.mjs";
const exe=resolve(process.argv[2]),source=resolve("语音模型");
const input=await readFile(process.argv[3]);
assert.equal(createHash("sha256").update(input).digest("hex"),"a1bd32dc78493c123f9625a66deee562aed2895f53fbc39f2cca3be7e6f4f20f");
const out=resolve("测试输出/本机听写对照");
await mkdir(out,{recursive:true});
const requests=[];
const server=createServer(async(req,res)=>{
 let body="";for await(const b of req)body+=b;
 requests.push(body);
 res.writeHead(200,{"Content-Type":"application/json"});
 res.end(JSON.stringify({choices:[{message:{role:"assistant",content:"模拟回答 · 已听清。\n【热词】白塔、火焰盾"}}]}));
});
await new Promise(f=>server.listen(0,"127.0.0.1",f));
const data=fixture("http://127.0.0.1:"+server.address().port+"/fixture");
data.aiRoutes={...data.aiRoutes,pet:"api",framesByModel:{api:true}};
data.liveChoices={shared:false,mic:true,proactive:false,observeOnly:false};
const click=(p,name)=>p.getByRole("button",{name,exact:true}).first().click();
try{
 await desktop(exe,data,async(start,read,library)=>{
  const dir=join(dirname(library),"语音模型");
  await mkdir(dir);
  await cp(join(source,"transcribe-0.6.0"),join(dir,"transcribe-0.6.0"),{recursive:true});
  for(const f of ["Qwen3-ASR-1.7B-Q5_K_M.gguf","MOSS-Transcribe-Diarize-Q5_K_M.gguf"]){
    await link(join(source,f),join(dir,f)).catch(()=>copyFile(join(source,f),join(dir,f)));
  }
  let p=await start();p.setDefaultTimeout(15000);
  try{
    await click(p,"设置");await click(p,"AI 服务中心");await click(p.locator(".sc-center nav"),"本地模型");
    await p.locator(".svc-builtins .asr-models summary").first().click();
    await click(p,"MOSS 0.9B Q5 使用");
    await p.getByRole("button",{name:"MOSS 0.9B Q5 已选"}).waitFor();
    await click(p,"千问 1.7B Q5 使用");
    await p.getByRole("button",{name:"千问 1.7B Q5 已选"}).waitFor();
    await p.locator(".svc-builtins").screenshot({path:join(out,"01 听写模型.png")});
    p=await start();p.setDefaultTimeout(20000);
    await p.evaluate(async encoded=>{
        const ctx=new AudioContext({sampleRate:16000});
        const silent=ctx.createMediaStreamDestination();
        const canvas=document.createElement("canvas");canvas.width=640;canvas.height=360;
        const draw=canvas.getContext("2d");
        setInterval(()=>{draw.fillStyle="#18413b";draw.fillRect(0,0,640,360);draw.fillStyle="white";draw.font="26px sans-serif";draw.fillText("虚构关卡  ·  白塔  /  火焰盾",70,100);},120);
        Object.defineProperty(navigator.mediaDevices,"getDisplayMedia",{value:async()=>canvas.captureStream(10)});
        Object.defineProperty(navigator.mediaDevices,"getUserMedia",{value:async()=>silent.stream});
        const wav=await ctx.decodeAudioData(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer);
        // Substitute a silent tap. Drive the actual VAD with decoded samples.
        window.AudioWorkletNode=class extends GainNode {
          constructor(c){super(c);this.port={close(){}};window.acceptPCM=(a,b)=>{
            const src=wav.getChannelData(0);
            for(let t=a;t<b;t+=.04){
              const chunk=new Float32Array(Math.round(c.sampleRate*.04));
              for(let i=0;i<chunk.length;i++)chunk[i]=src[Math.floor((t+i/c.sampleRate)*16000)]??0;
              this.port.onmessage({data:chunk});
            }
          }}
        };
        window.track=ctx;
    },input.toString("base64"));
    await click(p,"实时陪伴");
    const d=p.getByRole("dialog",{name:"实时陪伴"});
    await d.getByText(/千问 1.7B Q5 ·/).first().waitFor();
    await click(d,"选择画面并开始语音对话");
    await d.getByText(/麦克风已开/).first().waitFor();
    let device;
    for(let i=0;i<200;i++){
      device=await p.evaluate(async()=>(await window.__TAURI_INTERNALS__.invoke("voice_status")).local.device);
      if(/Vulkan|CPU/.test(device))break;
      if(device==="加载失败")throw Error(device);
      await new Promise(r=>setTimeout(r,500));
    }
    console.log("使用设备",device);assert.match(device,/Vulkan|CPU/);
    await p.evaluate(()=>window.acceptPCM(0,2.8));
    await d.locator(".live-voice").getByText(/暂听/).waitFor({timeout:45000});
    assert.equal(requests.length,0);
    await d.locator(".live-voice").screenshot({path:join(out,"02 讲话中.png")});
    await p.evaluate(()=>window.acceptPCM(2.8,6.6));
    await d.locator(".live-voice").getByText(/模拟回答 · 已听清/).first().waitFor({timeout:60000});
    assert.equal(requests.length,1);
    assert.match(requests[0],/语音识别模型/);assert.match(requests[0],/【热词】/);
    await d.getByText(/画面热词 · 2/).click();
    await d.getByText("白塔、火焰盾",{exact:true}).waitFor();
    await d.screenshot({path:join(out,"03 画面热词.png")});
    assert.doesNotMatch(await d.locator(".live-voice").innerText(),/【热词】/);
    await p.evaluate(()=>window.acceptPCM(0,2.8));
    await d.locator(".live-voice").getByText(/暂听/).waitFor({timeout:45000});
    assert.equal(await p.evaluate(async()=>(await window.__TAURI_INTERNALS__.invoke("voice_status")).local.hints),2);
    assert.equal(requests.length,1);
    await click(d,"清空热词");await d.getByText(/画面热词 · 0/).waitFor();
    await click(d,"停止采集");
    assert.doesNotMatch(JSON.stringify(read()),/火焰盾/);
    console.log("模型选择与重开、暂听、整句单次提交、画面热词和停止清空通过");
  }catch(e){
    await p.screenshot({path:join(out,"诊断.png")}).catch(()=>{});throw e;
  }
 });
}finally{server.close()}
