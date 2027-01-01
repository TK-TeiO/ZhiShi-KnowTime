import test from "node:test";
import assert from "node:assert/strict";
import {createServer} from "vite";
import {setImmediate as tick} from "node:timers/promises";

// Use only inert tracks and fixed text. Never open a device or load speech models.
test("麦克风先于尾句字幕提交，播放时抑制回声，耳机可打断，回放丢弃旧回复",async t=>{
  const server=await createServer({configFile:false,logLevel:"error",server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true},plugins:[{name:"virtual-voice-input",enforce:"pre",
    load(id){
      if(id.endsWith("/src/model.ts"))return 'export function call(){throw Error("真实听写不可用")}';
      if(id.endsWith("/src/audioTap.ts"))return 'export const encode=()=>"",prepareTap=async()=>false,tap=(_,track,m,w,accept)=>{track.accept=accept;return ()=>delete track.accept}';
    }}]});
  t.after(()=>server.close());
  const {VoiceLoop}=await server.ssrLoadModule("/src/liveVoice.ts");
  const events=[],order=[],questions=[];
  let resolveMedia,resolveReply;
  const provider={ask:async args=>{
    questions.push(args);
    await new Promise(resolve=>resolveReply=resolve);
    return {text:"模拟回复",accept:()=>events.push("accepted")};
  }};
  const loop=new VoiceLoop({sampleRate:16000},provider,v=>events.push(v.stage),async()=>({image:"",count:0}),()=>{});
  t.after(()=>loop.close());
  const mic={},other={};
  await loop.init(mic,other);
  loop.recognize=async()=>{
    order.push("识别");
    if(order.length===1)return "守住白塔";
    return new Promise(resolve=>resolveMedia=resolve);
  };
  const block=new Float32Array(2048).fill(.2);
  loop.holdOutput(true);
  mic.accept(block);other.accept(block);assert.equal(events.at(-1),"ready");
  loop.holdOutput(false);loop.holdOutput(true,true);
  mic.accept(block);assert.equal(events.at(-1),"listening");
  loop.holdOutput(false,true);
  other.accept(block);
  const flush=loop.background.flush.bind(loop.background);
  loop.background.flush=()=>{order.push("字幕");flush();};
  mic.accept(new Float32Array(12800));
  assert.deepEqual(order,["识别","字幕","识别"]);
  for(let i=0;!questions.length&&i<25;i++)await new Promise(r=>setTimeout(r,25));
  assert.equal(questions.length,1);
  assert.equal(questions[0].question,"守住白塔");assert.equal(questions[0].captions,"");
  loop.duringPlayback(true);
  resolveMedia("旧字幕");resolveReply();await tick();
  assert.equal(loop.recent(),"");
  assert.equal(events.at(-1),"replay");
  assert.ok(!events.includes("accepted"));
});
