import {Channel,invoke as call} from "@tauri-apps/api/core";
import {spokenText} from "./liveSession.ts";

export type VoiceChoice={rev:string;voice:string;stream:boolean;interrupt:boolean};
type Chunk={stage:"starting"}|{hz:number;pcm:string}|{done:true};
function bytes(raw:string){return Uint8Array.from(atob(raw),c=>c.charCodeAt(0));}

// A reply owns its Tauri channel and audio clock. Never enqueue a late reply.
export class LiveSpeaker {
  private choice?:VoiceChoice;
  private notify:(busy:boolean,playing:boolean,label:string)=>void;
  private cancel?:()=>void;
  constructor(choice:VoiceChoice|undefined,notify:LiveSpeaker["notify"]){
    this.choice=choice;this.notify=notify;
  }
  mute(){this.stop();this.choice=undefined;this.notify(false,false,"本次已静音");}
  stop(){this.cancel?.();}
  say(raw:string){
    const choice=this.choice;
    if(!choice)return;
    this.stop();
    const text=spokenText(raw);
    if(!text){this.notify(false,false,"回答过长或含特殊内容，只显示文字。");return;}
    let closed=false,registered=false,playing=false,done=false,pending=0,tail=0;
    let ctx:AudioContext|undefined;
    const abort=()=>void call("stop_pet_request",{requestId:progress.id}).catch(()=>{});
    const finish=(label="")=>{
      if(closed)return;
      closed=true;this.cancel=undefined;
      clearTimeout(timer);
      if(registered&&!done)abort();
      if(ctx)void ctx.close().catch(()=>{});
      this.notify(false,false,label);
    };
    const timer=window.setTimeout(()=>finish("播放超时，保留文字。"),45000);
    this.cancel=()=>finish();
    this.notify(true,false,"正在准备语音…");
    const fail=(e:unknown)=>finish(typeof e==="string"?e.slice(0,100):"语音不可用，保留文字。");
    function audio(){
      if(!ctx)ctx=new AudioContext();
      if(ctx.state==="suspended")void ctx.resume().catch(fail);
      return ctx;
    }
    const enqueue=(buffer:AudioBuffer)=>{
      if(closed)return;
      const ac=audio();
      const part=ac.createBufferSource();
      part.buffer=buffer;part.connect(ac.destination);
      part.onended=()=>{if(--pending===0&&done)finish();};
      pending++;
      const start=Math.max(ac.currentTime+0.035,tail);
      part.start(start);
      tail=start+buffer.duration;
      if(!playing){playing=true;this.notify(true,true,"正在说话");}
    };
    const progress=new Channel<Chunk>(chunk=>{
      if("stage" in chunk){registered=true;if(closed)abort();return;}
      if(closed||done||!choice.stream)return;
      try{
        if("done" in chunk){
          done=true;
          if(!pending)finish(playing?"":"没有收到可播放语音。");
          return;
        }
        const pcm=bytes(chunk.pcm);
        const data=new DataView(pcm.buffer);
        const buffer=audio().createBuffer(1,pcm.length/2,chunk.hz);
        const channel=buffer.getChannelData(0);
        for(let i=0;i<channel.length;i++)channel[i]=data.getInt16(i*2,true)/32768;
        enqueue(buffer);
      }catch(e){fail(e);}
    });
    void call<string>("pet_moss_reply",{
      rev:choice.rev,voice:choice.voice,stream:choice.stream,text,progress,
    }).then(async raw=>{
      if(closed||choice.stream)return;
      const buffer=await audio().decodeAudioData(bytes(raw).buffer);
      if(closed)return;
      done=true;enqueue(buffer);
    }).catch(fail);
  }
}
