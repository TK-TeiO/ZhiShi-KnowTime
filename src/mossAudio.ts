export type MossVoice = {id:string;name:string;accent:string;gender:string};
export type MossProfile = {
  source:"environment"|"local"; model:string; voice:string; voices:MossVoice[]; auto:boolean; rev:string;
};
export type MossState = {hasEnv:boolean; profile:MossProfile|null};

// Cache the original recording, so speed changes do not start another billable synthesis.
// Coalesce overlapping clicks as well. Failed requests are never cached or auto-retried.
export class PracticeAudio {
  private ready = new Map<string,ArrayBuffer>();
  private pending = new Map<string,Promise<ArrayBuffer>>();
  private bytes = 0;
  private run = 0;

  private readonly maxBytes:number;
  private readonly capacity:number;
  constructor(maxBytes=12*1024*1024,capacity=40) {
    this.maxBytes=maxBytes;
    this.capacity=capacity;
  }
  abandonPending() {
    this.run++;
    this.pending.clear();
  }
  clear() {
    this.abandonPending();
    this.ready.clear();
    this.bytes=0;
  }
  get(rev:string,text:string,generate:()=>Promise<ArrayBuffer>) {
    const id=JSON.stringify([rev,text]);
    const found=this.ready.get(id);
    if(found) {
      this.ready.delete(id);
      this.ready.set(id,found);
      return Promise.resolve(found);
    }
    const current=this.pending.get(id);
    if(current)return current;
    if(this.pending.size>=3)return Promise.reject("正在生成其他读音，请稍后再点。");
    const run=this.run;
    const job=generate().then(audio=>{
      if(this.run===run && audio.byteLength>0 && audio.byteLength<=this.maxBytes) {
        this.ready.set(id,audio);
        this.bytes+=audio.byteLength;
        while(this.bytes>this.maxBytes || this.ready.size>this.capacity) {
          const first=this.ready.keys().next().value;
          if(first===undefined)break;
          this.bytes-=this.ready.get(first)!.byteLength;
          this.ready.delete(first);
        }
      }
      return audio;
    }).finally(()=>{if(this.run===run)this.pending.delete(id);});
    this.pending.set(id,job);
    return job;
  }
}
