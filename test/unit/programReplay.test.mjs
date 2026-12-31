import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {newQuickJSWASMModuleFromVariant} from "quickjs-emscripten-core";
import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import {guestSource} from "../../src/programGuest.ts";
import {captureAction, readProgramSnapshot, recordProgram, replayTick} from "../../src/programReplay.ts";

test("控件只存数字和事件类型，选择项只留序号，手填内容清除并停止本次记录", () => {
  const button = {localName:"button", value:"标签"};
  const select = {localName:"select", selectedIndex:1, options:[{value:"甲"},{value:"乙"}]};
  const elements = new Map([[1,button],[2,select],[3,{localName:"input",type:"checkbox",checked:true}]]);
  const published = [], reasons = [];
  const rec=recordProgram(42,undefined,s=>published.push(s),reason=>reasons.push(reason));
  rec.frame(23,false);
  assert.equal(published.length,0);
  for(const [id,el] of elements) rec.accept(captureAction(id,el,id===1?"click":"change"));
  rec.frame(100,false);
  const first=published.at(-1);
  assert.deepEqual(first.ticks,[[100,[1,"click"],[2,"select","change",1],[3,"checkbox","change",1]]]);
  assert.equal(replayTick(first.ticks[0],id=>elements.get(id)).events[1].value,"乙");
  assert.throws(()=>replayTick(first.ticks[0],()=>undefined));
  assert.throws(()=>replayTick(first.ticks[0],()=>button));
  rec.frame(200,true);
  assert.equal(first.ticks.length,1);
  assert.deepEqual(published.at(-1).ticks,[...first.ticks,200]);
  for (const type of ["text","password","number","email"]) {
    const el={localName:"input",type,get value(){throw Error("不应读取");}};
    assert.equal(captureAction(3,el,"keyup"),undefined);
    assert.equal(captureAction(3,el,"input"),"private");
    rec.accept(captureAction(3,el,"input"));
  }
  rec.accept(captureAction(1,button,"click"));
  rec.frame(300,true);
  assert.equal(published.at(-1),undefined);
  assert.deepEqual(reasons,["private"]);
  assert.equal(captureAction(3,{localName:"canvas"},"pointermove",1),"gesture");
});

test("导入时拒绝越界、乱序和携带任意键值的动作，超限后不回放半截记录",()=>{
  const base={v:1,seed:1,ticks:[[12,[1,"range","input",0.5]]]};
  assert.deepEqual(readProgramSnapshot({...base,extra:"无关"}),base);
  for (const ticks of [
    [],[100,99],[-1],[86400001],[Infinity],[null],[[2]],[[3,[1,"click","额外输入"]]],
    [[1,[0,"click"]]], [[0,[1,"range","keyup",0]]], [[0,[1,"select","change",-1]]],
    [[0,[1,"checkbox","input",2]]],[[1,[3,"range","input","0"]]],
    [[1,[1,"text","change","秘密"]]],Array(901).fill(1),
    Array(241).fill([2,[1,"click"]]),Array(240).fill([86400000,[10000000,"range","change",1.2345678901234567e-80]]).concat(Array(660).fill(86400000)),
  ]) assert.equal(readProgramSnapshot({...base,ticks}),undefined);
  for (const seed of [0,-1,1.5,"1",2**32]) assert.equal(readProgramSnapshot({...base,seed}),undefined);
  let latest,issue;
  const rec=recordProgram(1,base,s=>latest=s,p=>issue=p);
  for(let i=0;i<899;i++)rec.frame(50+i,true);
  assert.equal(latest.ticks.length,900);
  rec.frame(1000,true);
  assert.equal(latest,undefined);
  assert.equal(issue,"limit");
});

test("连续操作后立即收藏包含尚未发出的动作，真正发帧时不重复，旧预览保持不变",()=>{
  const initial={v:1,seed:9,ticks:[[11,[1,"range","input",3]]]};
  let latest;
  const issues=[];
  const rec=recordProgram(9,initial,s=>latest=s,p=>issues.push(p));
  rec.accept([1,"range","input",7],21);
  const first=latest;
  assert.deepEqual(readProgramSnapshot(first)?.ticks,[...initial.ticks,[21,[1,"range","input",7]]]);
  rec.accept([2,"click"],22);
  const preview=latest;
  assert.deepEqual(preview.ticks.at(-1),[22,[1,"range","input",7],[2,"click"]]);
  rec.frame(30,false);
  assert.deepEqual(latest.ticks,[...initial.ticks,[30,[1,"range","input",7],[2,"click"]]]);
  assert.deepEqual(first.ticks.at(-1),[21,[1,"range","input",7]]);
  assert.equal(preview.ticks.at(-1)[0],22);
  assert.equal(initial.ticks.length,1);
  rec.accept([2,"click"],31);
  rec.accept("private",32);
  rec.frame(33,true);
  assert.equal(latest,undefined);
  assert.deepEqual(issues,["private"]);
});

test("尚未发出的操作也受时长、帧数、单帧动作数和总动作数限制",()=>{
  for(const [ticks,amount,time] of [
    [[1],1,86400001],[Array(900).fill(1),1,2],[[1],49,2],[Array(240).fill([1,[2,"click"]]),1,2]
  ]){
    let latest={v:1,seed:2,ticks};
    const rec=recordProgram(2,latest,s=>latest=s,reason=>assert.equal(reason,"limit"));
    for(let i=0;i<amount;i++) rec.accept([1,"click"],time);
    assert.equal(latest,undefined);
  }
});

// Use the real guest and inspect what reaches the renderer. Reading the
// property alone also succeeds when it is only a JS expando in the VM.
async function guest(html) {
  const library=readFileSync(new URL(import.meta.resolve("linkedom/worker")),"utf8");
  const module=await newQuickJSWASMModuleFromVariant(variant);
  return (seed,check)=>{
    const vm=module.newContext();
    const until=Date.now()+5000;
    vm.runtime.setMemoryLimit(24*1024*1024);
    vm.runtime.setInterruptHandler(()=>Date.now()>until);
    function run(s) {
      const h=vm.unwrapResult(vm.evalCode(s));
      try{return vm.dump(h)}finally{h.dispose()}
    }
    const step=p=>JSON.parse(run("__step("+JSON.stringify(p)+")"));
    try{
      run(run(guestSource(library,html,520,"light",seed)));
      run("__ready()");
      return check(run,step);
    }finally{vm.dispose()}
  };
}

test("演示脚本设置的总步数、起点和步长会同步到真实控件，也能从已有标记读回",async()=>{
  const open=await guest('<html><body><input type="range" id="seek" value="0">'+
    '<input type="number" id="speed" min="0.25" max="3" step="0.25">'+
    '<script>seek.max=21;seek.oninput=()=>seek.value=Math.min(seek.valueAsNumber,+seek.max)</script></body></html>');
  open(35,(run,step)=>{
    const [id,,attrs]=step({time:0}).tree[0];
    assert.equal(Object.fromEntries(attrs).max,"21");
    assert.deepEqual(run("[seek.min,seek.max,seek.step,speed.min,speed.max,speed.step]"),["","21","","0.25","3","0.25"]);
    const after=step({time:10,events:[{id,name:"input",value:"11"}]});
    assert.equal(Object.fromEntries(after.tree[0][2]).value,"11");
    run('seek.min=-2; seek.max=4.5; seek.step=0.5; seek.valueAsNumber=2.5; speed.step="any"');
    const [range,number]=step({time:20}).tree;
    const {min,max,step:stride,value}=Object.fromEntries(range[2]);
    assert.deepEqual([min,max,stride,value],["-2","4.5","0.5","2.5"]);
    assert.equal(Object.fromEntries(number[2]).step,"any");
    run('seek.setAttribute("max","100");seek.removeAttribute("step")');
    assert.deepEqual(run("[seek.max,seek.step]"),["100",""]);
  });
});

test("旧笔记超出新量程的进度先经过控件，再送给演示，不改写原记录",()=>{
  const slider={localName:"input",type:"range",set value(v){this.n=Math.min(21,+v)},get value(){return String(this.n)}};
  const saved=[10,[3,"range","input",47],[3,"range","change",47]];
  const result=replayTick(saved,()=>slider);
  assert.deepEqual(result.events.map(e=>e.value),["21","21"]);
  assert.equal(saved[1][3],47);
});

test("动态缩短量程、设置小数步长和缺省值时，脚本和画面使用同一个滑块进度",async()=>{
  const open=await guest('<html><body><input id="seek" type="range" min="0" max="21" value="19">'+
    '<input id="middle" type="range" min="5" max="15"><input type="number" id="free" min="2" value="0"></body></html>');
  open(35,(run,step)=>{
    assert.deepEqual(run("[seek.value,middle.value,middle.valueAsNumber,free.value]"),["19","10",10,"0"]);
    assert.equal(run('seek.max=6;seek.valueAsNumber'),6);
    assert.equal(run('seek.max=21;seek.valueAsNumber'),6);
    assert.equal(run('seek.step=2;seek.value=3;seek.valueAsNumber'),4);
    assert.equal(run('seek.setAttribute("max",9);seek.value=18;seek.valueAsNumber'),8);
    assert.equal(run('seek.min=-2;seek.step=0.1;seek.valueAsNumber=2.15;seek.value'),"2.2");
    assert.equal(run('seek.min=-0.3;seek.value=0;seek.valueAsNumber'),0);
    run('seek.min=-2');
    assert.equal(run('seek.step="any";seek.value=2.15;seek.valueAsNumber'),2.15);
    assert.equal(run('seek.max=-4;seek.valueAsNumber'),-2);
    const [range,mid]=step({time:5}).tree;
    assert.equal(Object.fromEntries(range[2]).value,"-2");
    assert.equal(Object.fromEntries(mid[2]).value,"10");
  });
});

test("下拉项即使值相同也按序号恢复，单选按钮只取消同组，重开后可以换回",async()=>{
  const open=await guest('<html><body><select id="mode"><option value="shared">甲</option><option value="shared">乙</option></select>'+
    '<input type="radio" name="speed" id="slow" checked><input type="radio" name="speed" id="fast">'+
    '<input type="radio" name="else" id="other" checked>'+
    '<script>let chosen=-1;mode.onchange=()=>chosen=mode.selectedIndex;</script></body></html>');
  const select={localName:"select",selectedIndex:1,options:[{value:"shared"},{value:"shared"}]};
  const radio={localName:"input",type:"radio",checked:true};
  const controls=new Map([[1,select],[4,radio],[5,radio]]);
  let saved;
  const rec=recordProgram(33,undefined,s=>saved=s,assert.fail);
  rec.accept(captureAction(1,select,"change"),2);
  rec.accept(captureAction(5,radio,"click"),3);
  assert.equal(JSON.stringify(saved).includes("shared"),false);
  const packet=replayTick(readProgramSnapshot(saved).ticks[0],id=>controls.get(id));
  open(saved.seed,(run,step)=>{
    step({time:0});
    const frame=step(packet);
    assert.deepEqual(run("[chosen,mode.selectedIndex,slow.checked,fast.checked,other.checked]"),[1,1,false,true,true]);
    const selected=frame.tree[0][3].map(o=>Object.hasOwn(Object.fromEntries(o[2]),"selected"));
    assert.deepEqual(selected,[false,true]);
    step(replayTick([4,[4,"radio","change",1],[1,"select","change",0]],id=>controls.get(id)));
    assert.deepEqual(run("[chosen,mode.selectedIndex,slow.checked,fast.checked,other.checked]"),[0,0,true,false,true]);
  });
});

test("独立 QuickJS 恢复相同随机题、滑块、按钮与计时，重开后仍可继续操作",async()=>{
  const html='<html><body><input type="range" id="delay" value="4"><button id="next">前进</button><output id="result"></output><script>'+
    'let n=0, r=Math.random(), v=4; delay.oninput=()=>v=delay.valueAsNumber; next.onclick=()=>n++; setInterval(()=>n+=2,100);'+
    '</script></body></html>';
  const open=await guest(html);
  const seed=123456;
  const input={localName:"input",type:"range",valueAsNumber:7};
  const button={localName:"button"};
  const nodes=new Map([[1,input],[2,button]]);
  let snapshot;
  const rec=recordProgram(seed,undefined,s=>snapshot=s,assert.fail);
  rec.accept(captureAction(1,input,"input"));
  rec.frame(25,true);
  rec.accept(captureAction(2,button,"click"));
  rec.frame(66,true);
  rec.frame(104,true);
  rec.frame(210,true);
  const saved=readProgramSnapshot(JSON.parse(JSON.stringify(snapshot)));
  const simulate=packets=>open(saved.seed,(run,step)=>{
      step({time:0});
      for(const packet of packets)step(packet);
      const before=run("[n,v,r]");
      step({time:230,events:[{id:2,name:"click"}]});
      assert.equal(run("n"),6);
      return before;
  });
  const live=simulate([{time:25,events:[{id:1,name:"input",value:"7"}]},
    {time:66,events:[{id:2,name:"click"}]},{time:104},{time:210}]);
  assert.deepEqual(live.slice(0,2),[5,7]);
  assert.deepEqual(simulate(saved.ticks.map(t=>replayTick(t,id=>nodes.get(id)))),live);
});
