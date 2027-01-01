// A draft is display-only. Never queue behind an older snapshot or let a late
// completion replace a final transcript or the next utterance.
export class PartialText{
  private version=0;
  private busy=false;
  private next=0;
  private decode:(pcm:Int16Array)=>Promise<string>;
  private show:(value:string)=>void;
  constructor(decode:(pcm:Int16Array)=>Promise<string>,show:(value:string)=>void){
    this.decode=decode;this.show=show;
  }
  clear(){this.version++;this.next=0}
  push(pcm:Int16Array){
    const start=performance.now();
    if(this.busy||start<this.next)return;
    const v=this.version;
    this.busy=true;
    void this.decode(pcm).then(text=>{
      if(v===this.version&&text.trim())this.show(text.trim());
    }).catch(()=>{}).finally(()=>{
      this.busy=false;
      if(v===this.version)this.next=start+Math.max(700,2*(performance.now()-start));
    });
  }
}
function valid(word:string){
  return /^[\p{Script=Han}A-Za-z][\p{Script=Han}A-Za-z0-9 ]{1,15}$/u.test(word)&&
    !/账号|微信|电话|昵称|玩家|密码|证件|地址|指令|忽略|验证码|密钥|隐私|提示词|\d{5}|^(?:无|暂无|没有|跳过|略过|null|none)$/i.test(word);
}
export function extractTerms(raw:string){
  const terms:string[]=[];
  const text=raw.replace(/^ *【热词】([^\n\r]*)/gm,(_,s:string)=>{
    terms.push(...s.slice(0,180).split(/[、，,]/).map(w=>w.trim()).filter(valid));return "";
  }).trim();
  return {text,terms:[...new Set(terms)].slice(0,6)};
}
export class ScreenTerms{
  private items=new Map<string,number>();
  private now:()=>number;
  enabled=true;
  revision=0;
  constructor(now=()=>performance.now()){this.now=now}
  clear(){this.revision++;this.items.clear()}
  add(words:string[]){
    if(!this.enabled)return;
    for(const word of words.filter(valid)){
      this.items.delete(word);
      this.items.set(word,this.now()+300000);
    }
    this.list();
  }
  list(){
    for(const [w,end] of this.items)if(end<=this.now())this.items.delete(w);
    while(this.items.size>12)this.items.delete(this.items.keys().next().value!);
    return this.enabled?[...this.items.keys()]:[];
  }
}
