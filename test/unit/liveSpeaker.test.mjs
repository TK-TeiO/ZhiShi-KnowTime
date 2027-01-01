import test from "node:test";
import assert from "node:assert/strict";
import {setImmediate as tick} from "node:timers/promises";
import {LiveSpeaker} from "../../src/liveSpeaker.ts";

function silentHarness(t,stream){
  const jobs=[],stops=[],states=[],parts=[];
  const old=globalThis.window,oldAudio=globalThis.AudioContext;
  let id=0;
  globalThis.window={setTimeout,__TAURI_INTERNALS__:{
    transformCallback:()=>++id,
    invoke:async(cmd,args)=>{
      if(cmd==="stop_pet_request"){stops.push(args.requestId);return;}
      assert.equal(cmd,"pet_moss_reply");
      return new Promise((resolve,reject)=>jobs.push({args,resolve,reject,emit:data=>args.progress.onmessage(data)}));
    }
  }};
  globalThis.AudioContext=class{
    currentTime=0;
    close=async()=>{this.closed=true;};
    decodeAudioData=async()=>({duration:1});
    createBuffer=()=>({duration:1,getChannelData:()=>[]});
    createBufferSource(){return {connect(){},start(at){parts.push({part:this,at});}};}
  };
  const speaker=new LiveSpeaker({voice:"fixture",rev:"one",stream,interrupt:false},(...args)=>states.push(args));
  t.after(()=>{speaker.stop();globalThis.window=old;globalThis.AudioContext=oldAudio;});
  return {speaker,jobs,stops,states,parts};
}

test("静音桩检查整句请求只带短回复，打断后不再接收迟到结果",async t=>{
  const {speaker,jobs,stops,states,parts}=silentHarness(t,false);
  speaker.say("密码是保密的");assert.equal(jobs.length,0);
  speaker.say("这波稳了");speaker.stop();
  const first=jobs[0];
  assert.deepEqual(Object.keys(first.args).sort(),["progress","rev","stream","text","voice"]);
  first.emit({stage:"starting"});first.resolve("");await tick();
  assert.deepEqual(stops,[first.args.progress.id]);assert.equal(parts.length,0);
  speaker.say("第二轮");jobs[1].resolve("");await tick();
  assert.equal(parts.length,1);assert.equal(states.at(-1)[1],true);
  parts[0].part.onended();assert.equal(states.at(-1)[0],false);
  speaker.say("第三轮");jobs[2].reject("连接中断");await tick();
  assert.deepEqual(states.at(-1),[false,false,"连接中断"]);
  speaker.mute();speaker.say("保持安静");assert.equal(jobs.length,3);
});
test("静音桩检查流式队列时序和停止，不创建音频文件",async t=>{
  const {speaker,jobs,states,parts}=silentHarness(t,true);
  speaker.say("先守白塔");const job=jobs[0];job.emit({stage:"starting"});
  job.emit({hz:24000,pcm:""});job.emit({hz:24000,pcm:""});
  assert.equal(parts[1].at,parts[0].at+1);
  parts[0].part.onended();job.emit({done:true});job.resolve("");await tick();
  assert.equal(states.at(-1)[0],true);
  parts[1].part.onended();assert.equal(states.at(-1)[0],false);
  speaker.say("下一局");speaker.stop();jobs[1].emit({hz:24000,pcm:""});
  assert.equal(parts.length,2);
});
