// Local civil time. Relative durations are elapsed time, not calendar arithmetic.
const digits="零一二三四五六七八九";
function number(s:string){
  s=s.replace(/两/g,"二").replace(/〇/g,"零");
  if(!/^[零一二三四五六七八九十\d]+$/.test(s))return NaN;
  const dec=(x:string)=>Number([...x].map(c=>digits.includes(c)?digits.indexOf(c):c).join(""));
  if(!s.includes("十"))return dec(s);
  const [a,b,c]=s.split("十");
  return c===undefined?(a?dec(a):1)*10+dec(b):NaN;
}
export function civil(at:number,offset=0,minute=0){
  const d=new Date(at);
  d.setDate(d.getDate()+offset);
  return d.setHours(0,minute,0,0);
}
export function hm(n:number){
  return [Math.floor(n/60),n%60].map(a=>String(a).padStart(2,"0")).join(":");
}
export function clockText(at:number){
  const d=new Date(at);
  return hm(d.getHours()*60+d.getMinutes());
}
export function parseClock(s:string){
  const m=s.match(/(凌晨|早上|早晨|上午|中午|下午|晚上|晚间|早|晚)?([零〇一二两三四五六七八九十\d]{1,3})(?:点钟?|:)(半|一刻|三刻|[零〇一二两三四五六七八九十\d]{1,3}分?)?/);
  if(!m)return;
  let h=number(m[2]);
  const min=!m[3]?0:m[3]==="半"?30:m[3]==="一刻"?15:m[3]==="三刻"?45:number(m[3].replace("分",""));
  if(!(min>=0&&min<60&&h>=0&&h<24)||m[0].endsWith(":"))return;
  if(/下午|晚/.test(m[1])&&h<12||m[1]==="中午"&&h<6)h+=12;
  if(h===12&&/凌晨|晚上/.test(m[1]))h=0;
  return {minute:h*60+min,raw:m[0]};
}
export function durationIn(s:string){
  const m=s.match(/(半|[零〇一二两三四五六七八九十\d]{1,4})个?(半)?(小时|钟头|分钟|分|刻钟|秒钟?)/);
  if(!m)return;
  const n=(m[1]==="半" ? 0.5:number(m[1]))+(m[2] ? 0.5:0);
  const scale=/小时|钟头/.test(m[3])?3600:m[3]==="刻钟"?900:m[3].startsWith("秒")?1:60;
  const seconds=n*scale;
  if(seconds>=1&&seconds<=86400)return {ms:seconds*1000,raw:m[0]};
}
