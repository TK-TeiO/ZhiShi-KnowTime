import {Channel} from "@tauri-apps/api/core";
import {call} from "./model";

export const speakers = {
  aiden:"Aiden · 美式英语", ryan:"Ryan · 英语",
  serena:"Serena · 普通话", vivian:"Vivian · 普通话",
  uncle_fu:"Uncle Fu · 普通话", eric:"Eric · 四川话", dylan:"Dylan · 北京话",
  ono_anna:"Ono Anna · 日语", sohee:"Sohee · 韩语",
};
export type Speaker=keyof typeof speakers;
const key="zhishi.voice.qwen.v1";
export function qwenProfile(){
  try {
    const saved=JSON.parse(localStorage.getItem(key)??"{}");
    const rev:Speaker=Object.hasOwn(speakers,saved.voice)?saved.voice:"aiden";
    return {rev,auto:saved.auto===true};
  } catch {return {rev:"aiden" as Speaker,auto:false};}
}
export function saveSpeaker(voice:Speaker,auto:boolean){
  localStorage.setItem(key,JSON.stringify({voice,auto}));
}

type Chunk={stage:string}|{offset:number;pcm:string};
// Schedule PCM blocks against a single clock. A complete WAV is returned for
// subsequent replays and pitch-preserving slow playback.
export function localSpeech(text:string,voice:Speaker,stream:boolean,
  status:(label?:string)=>void,ended:()=>void,interrupted:()=>boolean){
  let ctx:AudioContext|undefined;
  let closed=false, complete=false, offset=0, tail=0, pending=0;
  function append(bytes:Uint8Array){
    if(!ctx || !bytes.length || closed)return;
    const buffer=ctx.createBuffer(1,bytes.byteLength/2,24000);
    const samples=buffer.getChannelData(0);
    const pcm=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let i=0;i<samples.length;i++)samples[i]=pcm.getInt16(i*2,true)/32768;
    const part=ctx.createBufferSource();
    part.buffer=buffer;
    part.connect(ctx.destination);
    part.onended=()=>{
      pending--;
      if(!closed&&complete&&!pending)ended();
    };
    const start=Math.max(tail,ctx.currentTime+0.025);
    part.start(start);
    tail=start+buffer.duration;
    pending++;
    if(!offset)status();
    offset+=bytes.byteLength;
  }
  const progress=new Channel<Chunk>(data=>{
    if(closed||complete||interrupted())return;
    if("stage" in data){status(data.stage);return;}
    if(!stream||data.offset!==offset)return;
    try {
      ctx??=new AudioContext({sampleRate:24000});
      if(ctx.state==="suspended")void ctx.resume().catch(()=>{});
      if(ctx.state==="running")append(Uint8Array.from(atob(data.pcm),c=>c.charCodeAt(0)));
    } catch { /* Use the final WAV if Web Audio is unavailable. */ }
  });
  const wav=call<ArrayBuffer>("read_qwen",{text,voice,progress}).then(audio=>{
    complete=true;
    // The binary result may reach the webview before the last channel message.
    if(!closed && offset && !interrupted()){
      append(new Uint8Array(audio,44+offset));
      if(!pending)ended();
    }
    return audio;
  });
  return {wav,started:()=>offset>0,stop(){
    if(closed)return;
    closed=true;
    if(!complete)void call("stop_qwen",{id:progress.id}).catch(()=>{});
    if(ctx)void ctx.close().catch(()=>{});
  }};
}
