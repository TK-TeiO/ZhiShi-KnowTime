import {civil,clockText,durationIn,parseClock} from "./coachTime.ts";
import {day,safeMemo} from "./petMemory.ts";
import {describe,summaryOf,studyText,type Rule,type Origin,type Fact,type Coach} from "./coachRules.ts";
import type {Data} from "./model";
export {checkDue,emptyCoach,summaryOf} from "./coachRules.ts";

type Result={text:string;state?:Coach};
const request=/提醒|督促|监督|催我|叫我|喊我|盯着我/;
const quiet=/今天.{0,10}(?:别|不要|不用|不必|不需要|暂停).{0,6}(?:催|督促|提醒|监督|打扰)/;
const ignore=/[“”‘’「」"'《》\n]|不要记|不要保存|不用记|别记|别用记忆|不要回忆|假如|假设|比如|例如|举例|翻译|造句|写一|他说|她说|台词|转述|怎么说|啥意思|什么意思|如果我是/;
export const personalText=(s:string)=>safeMemo(s)&&!ignore.test(s);
function put(c:Coach,f:Fact){
  const facts=c.facts.filter(x=>!(x.kind===f.kind&&(
    f.kind==="偏好"||f.kind==="日常"?x.text===f.text:day(x.time)===day(f.time))));
  return {...c,facts:[f,...facts].slice(0,360)};
}
function query(t:string,c:Coach,d:Data,at:number):Result|undefined{
  if(/^(?:查|看看|查看|列出|我有|现在有|还有|你有|都有哪些|有哪些|我的|你会|今天有).*(提醒|督促|监督)(?:规则|安排|任务|吗|我什么)?[?？]?$/.test(t)&&!/(点|分钟|小时|后|记得|帮我|每天)/.test(t)){
    return {text:c.rules.map(describe).join("；")||"当前没有待执行的提醒。"};
  }
  if(!/几[点时分]|什么时候|多少|多久|怎么样|有哪些|是什么|还记得|什么目标|查[看询]/.test(t))return;
  const date=day(civil(at,t.includes("昨天")?-1:t.includes("前天")?-2:0));
  for(const k of ["起床","入睡","目标","心情"] as const){
    if(!t.includes(k)||request.test(t))continue;
    const f=c.facts.find(f=>f.kind===k&&day(f.time)===date);
    return {text:date+" "+(f?clockText(f.time)+" · "+f.text+"（"+f.source+"）":"没有"+k+"记录。")};
  }
  if(/^(?:我)?今天(?:我)?(?:已?经?)?(?:学习?|专注|计时)(?:了)?(?:多久|多少分钟|多少时间|几个小时)[?？]?$/.test(t))return {text:studyText(summaryOf(d,at))+"。"};
}
function control(t:string,c:Coach,at:number):Result|undefined{
  if(/^(?:如果|要是|等).{0,14}(?:目标|任务|计划).{0,4}(?:完成|做完|学完).{0,6}(?:不用|别|不要).{0,4}(?:催|督促|提醒)/.test(t))
    return {text:"有当日任务完成记录时，会自动跳过学习督促。定时喝水、休息等提醒不受影响。"};
  const reschedule=t.match(/^(?:请|帮我)?(?:把|将)?(.*?)(?:的)?提醒(?:时间)?(?:改到|改成|改为|推迟到|提前到)(.+)$/);
  if(reschedule){
    const which=reschedule[1],clock=parseClock(reschedule[2]);
    const found=c.rules.filter((x,i)=>!which||(/^(刚才|刚刚|上一条)$/.test(which)?!i:describe(x).includes(which)));
    if(!clock||clock.raw!==reschedule[2]||found.length!==1||!["daily","once"].includes(found[0].kind))
      return {text:"没有改动。请指明一条定时提醒和新时间，例如“把喝水提醒改到下午三点”。"};
    const original=found[0];
    const value=original.kind==="daily"?clock.minute:civil(original.value,0,clock.minute);
    if(original.kind==="once"&&value<at)return {text:"这个时间已过，原安排不变。"};
    const changed={...original,value,last:undefined};
    return {state:{...c,rules:c.rules.map(r=>r===original?changed:r)},text:"已改为 · "+describe(changed)};
  }
  if(quiet.test(t))return {state:{...c,quiet:day(at)},text:"今天不再提醒，明天恢复长期安排。"};
  if(/^(请|给我|帮我)?(恢复|重新开启)(督促|提醒|监督)$/.test(t))
    return {state:{...c,quiet:undefined},text:"已解除今天的免打扰。"};
  if(/^(?:.{0,18}考试,)?(?:请|我希望|最近|以后|你|要|对我)*(?:严格|严厉|温柔|温和)(?:一?点|一些|一点儿)$/.test(t)){
    const strict=/严格|严厉/.test(t);
    return {state:{...c,strict},text:"以后会用更"+(strict?"直接":"温和")+"的语气督促你。"};
  }
  if(/^(?:我|现在|刚刚|已经)*(?:开始打游戏|开始玩游戏|开始游戏|不玩了|结束游戏|游戏结束)了?$/.test(t)){
    const game=t.includes("开始")?at:undefined;
    return {state:{...c,game},text:game?"这次游戏从 "+clockText(at)+" 开始计时。":"游戏计时已结束。"};
  }
  if(/^(?:请|帮我|把|以后|我|给我)*(?:取消|删除|停止|关闭|不用再|不要再|别再|不用|别)(?:.{0,14})(?:催我|提醒|督促|监督)(?:我|了|吧|任务|规则)*$/.test(t)){
    const key=t.replace(/^(?:请|帮我|把|以后|我|给我)*(?:取消|删除|停止|关闭|不用再|不要再|别再|不用|别)/,"")
      .replace(/全部|所有|的|我|催|提醒|督促|监督|任务|规则|了|吧/g,"");
    const rules=c.rules.filter(r=>key==="上一个"||key==="上一条"?r!==c.rules[0]:key&&!describe(r).includes(key));
    return {state:{...c,rules},text:"已取消 "+(c.rules.length-rules.length)+" 条提醒，剩余 "+rules.length+" 条。"};
  }
  const forget=t.match(/^(?:请|帮我)?(?:忘掉|删除|撤销)(今天|昨天)?(起床|入睡|目标|完成|心情|上一条)(?:时间|记录|记忆)?$/);
  if(forget){
    const date=day(civil(at,forget[1]==="昨天"?-1:0));
    const facts=c.facts.filter((f,i)=>forget[2]==="上一条"?i!==0:f.kind!==forget[2]||day(f.time)!==date);
    return {state:{...c,facts},text:"移除了 "+(c.facts.length-facts.length)+" 条记录。"};
  }
}
function record(t:string,c:Coach,at:number,source:Origin):Result|undefined{
  const save=(kind:Fact["kind"],text:string,time=at)=>({state:put(c,{kind,text,time,at,source}),text:"记下了 · "+day(time)+" "+clockText(time)+" "+text});
  if(/^(?:我|今天|已经|把|的|学习|任务|目标|计划|都|全部|全|高数|数学|英语)*(?:做完|学完|完成|搞定)了$/.test(t)&&/任务|目标|计划/.test(t))
    return save("完成","今天的任务已完成（本人报告）");
  if(/^(?:我|今天|现在|刚|已经|才|就|早上|早晨|早安|早|你好|早啊|晚上|昨晚|昨天|了|,|更正一下|更正|其实|是|改成|的|在|起床时间|[零〇一二两三四五六七八九十\d:点分半钟])*(?:起床|睡觉|睡了|睡着)(?:了|的|啦|咯|啊)*$/.test(t)){
    const kind=t.includes("起床")?"起床":"入睡";
    const clock=parseClock(t);
    if(!clock&&/昨|点|:/.test(t))return;
    const time=clock?civil(at,t.includes("昨")?-1:0,clock.minute):at;
    if(time>at)return {text:"这个时间还没到，没有写入作息。要安排提醒，可以说“明天八点提醒我起床”。"};
    return save(kind,kind==="起床"?"起床":"准备睡觉",time);
  }
  if(/^(我|今天|现在|有点|很|特别|感觉|心情|真的|好)*(开心|难过|沮丧|高兴|累|疲惫|困|焦虑|紧张|不舒服)(了|啊)?$/.test(t))return save("心情",t);
  if(/^(请|帮我|你)?记住[,一下]*.{2,60}$/.test(t)){
    const name=t.replace(/^(请|帮我|你)?记住(?:一下)?,?/,"");
    if(name.length>=2&&safeMemo(name))return save(/喜欢|习惯|偏好|叫我/.test(name)?"偏好":"日常",name);
  }
}
const unclear={text:"还没安排。请说明时间和要做的事，例如“每天早上九点还没学习就提醒我”或“二十分钟后提醒我喝水”。"};
function plan(t:string,target:string,at:number,source:Origin,goal?:string):Rule|undefined{
  const when=parseClock(t);
  const remaining=when?t.replace(when.raw,""):t;
  const length=durationIn(remaining);
  if(parseClock(remaining)||length&&durationIn(remaining.replace(length.raw,"")))return;
  const every=/每天|每日|以后|天天|每晚|每早|工作日/.test(t);
  const weekday=t.includes("工作日");
  const next=t.includes("明天")?1:0;
  const on=!every&&/今天|明天/.test(t)?day(civil(at,next)):undefined;
  const study=/学习|任务|目标|专注|督促|监督|催我|背单词|复习|写作业/.test(t)||!!goal;
  const check:Rule["check"]=when&&/还在.{0,2}游戏/.test(t)?"游戏中":/没.{0,3}起床|提醒我起床/.test(t)?"起床":/完成|做完|学完/.test(t)&&study?"完成":
    study&&/没|还不|督促|监督|催我|起床.{0,10}后/.test(t)?"学习":undefined;
  const core={source,created:at,target,check,on,weekday};
  if(/周[一二三四五六日末]|星期|周末|后天|每月|个月|明年|\d月|每周|昨天|今晚.*明早/.test(t))return;
  if(when&&length||/没.{0,4}起床/.test(t)&&length&&!when)return;
  if(when){
    if(every)return {...core,kind:"daily",value:when.minute};
    let value=civil(at,next,when.minute);
    if(value<at-59999&&!next&&!/今天|今晚/.test(t))value=civil(at,1,when.minute);
    if(value<at-59999)return;
    return {...core,kind:"once",value};
  }
  if(length){
    const value=length.ms;
    if(/游戏/.test(t))return {...core,kind:"game",value,check:undefined};
    if(/起床/.test(t))return {...core,kind:"wake",value};
    if(/(?:专注|学习|计时)(?:满|超过|连续|了)?/.test(t.split(length.raw)[0])&&/休息|活动|放松/.test(t))
      return {...core,kind:"focus",value,check:undefined};
    if(/每隔|每过|每[零〇一二两三四五六七八九十\d半]|隔.+一次/.test(t))
      return value>=60000?{...core,kind:"interval",value}:undefined;
    if(!next&&!every&&/后|过|倒计时/.test(t))return {...core,kind:"once",on:undefined,value:at+value};
    return;
  }
  if(study&&!/点|分钟|小时|秒|明天|每天|以后|工作日/.test(t))
    return {...core,kind:"once",value:at+30*60000};
}
function schedule(t:string,c:Coach,at:number,source:Origin,goal?:string):Result{
  if(/(?:不要|不必|不用|别|取消|不需要|不要再|停止|禁止|不想).{0,10}(提醒|催我|监督|督促|叫我)|[?？]|(?:提醒|督促|催我).*(?:提醒|督促|催我)/.test(t))return unclear;
  if(!goal&&/(?:如果|要是|要是我|一旦|只要)/.test(t)&&!/(?:起床|学习|专注|游戏|任务|完成)/.test(t))return unclear;
  const suffix=t.split(/提醒|督促|监督|催我|喊我|叫我|盯着我/).at(-1)!.replace(/^(?:一下|我|去|,|一次)+/,"").replace(/[吧啦,]+$/,"");
  const action=suffix.replace(/^(?:[一二三四五六七八九十两半\d]+个?(?:分钟|秒|小时)(?:以)?后|(?:早上|上午|下午|晚上)?[零一二三四五六七八九十两\d]+点(?:半|钟)?)/,"");
  const target=goal||action||(/没.{0,3}起床/.test(t)?"确认起床":/没.{0,4}完成|未完成/.test(t)?"检查今天的任务":/学习|督促|监督|专注|催我/.test(t)?"开始学习":"");
  if(!target||target.length>54||!safeMemo(target))return unclear;
  const r=plan(t,target,at,source,goal);
  if(!r)return unclear;
  const rules=c.rules.filter(x=>describe(x)!==describe(r)&&!(
    /改成|改到|改为/.test(t)&&x.target===r.target));
  if(rules.length>=40)return {text:"已有 40 条安排，请先取消一条。"};
  const extra=r.kind==="game"?" 从游戏复盘共享或你说“开始玩游戏”算起。":"";
  return {state:{...c,rules:[r,...rules]},text:"已安排 · "+describe(r)+"。"+extra+(c.quiet===day(at)?"今天免打扰中。":"")};
}
export function interpret(raw:string,c:Coach,d:Data,at:number,source:Origin):Result|undefined{
  if(!personalText(raw))return;
  let t=raw.normalize("NFKC").replace(/\s/g,"").replace(/[。.!！]+$/,"").replace(/。/g,",");
  t=t.replace(/每(小时|分钟)/g,"每一$1").replace(/^(?:能不能|可以|能否)(?:请你)?(.+(?:提醒我|督促我|监督我).*)[吗呢][?？]?$/,"$1");
  if(request.test(t))t=t.replace(/^(?:你)?(?:能不能|能否|可不可以|可以)(?:请你)?(?:帮我)?/,"").replace(/吗[?？]?$/,"");
  const answer=query(t,c,d,at);
  if(answer)return answer;
  if(!t||/[?？]|吗$|么$/.test(t))return;
  const setting=control(t,c,at);
  if(setting)return setting;
  if(/^(?:我|今天|现在|刚|早上|已经|你好|,)*(?:起床了|起床啦),/.test(t)&&request.test(t)){
    const wake=record("我起床了",c,at,source)!;
    const next=schedule(t.slice(t.lastIndexOf(",")+1),wake.state!,at,source);
    return {state:next.state??wake.state,text:wake.text+"。"+next.text};
  }
  const goal=t.match(/^(?:我)?(?:今天|今日)(?:我)?(?:的目标是|目标是|想要?|要|打算|计划|准备)(?:把)?([^,]{2,45})(?:,(.*))?$/);
  if(goal&&!request.test(goal[1])&&!/不想|取消|明天|问|知道|怎么|为什么|帮我|解释|学习一下如何/.test(goal[1])&&(!goal[2]||request.test(goal[2]))){
    const state=put(c,{kind:"目标",text:goal[1],time:at,at,source});
    const reminder=goal[2]&&request.test(goal[2])?schedule(goal[2],state,at,source,goal[1]):undefined;
    return {state:reminder?.state??state,text:"今日目标 · "+goal[1]+"。"+(reminder?.text??"")};
  }
  if(request.test(t)&&!/^.{0,10}记住我喜欢/.test(t)){
    if(!/^(?:请|麻烦|帮|你|我|现在|从|以后|每天|早|中|晚|下午|上午|下次|明|今|每|过|如果|要是|起床|学习|专注|打游戏|玩游戏|工作日|[零一二两三四五六七八九十\d半]|提醒|督促|监督|记得|隔|当|在)/.test(t))return;
    return schedule(t,c,at,source);
  }
  return record(t,c,at,source);
}
