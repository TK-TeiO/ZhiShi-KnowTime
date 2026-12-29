import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {newQuickJSWASMModuleFromVariant} from "quickjs-emscripten-core";
import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import {guestSource} from "./src/programGuest.ts";
import {captureAction, readProgramSnapshot, recordProgram, replayTick} from "./src/programReplay.ts";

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

test("独立 QuickJS 恢复相同随机题、滑块、按钮与计时，重开后仍可继续操作",async()=>{
  const html='<html><body><input type="range" id="delay" value="4"><button id="next">前进</button><output id="result"></output><script>'+
    'let n=0, r=Math.random(), v=4; delay.oninput=()=>v=delay.valueAsNumber; next.onclick=()=>n++; setInterval(()=>n+=2,100);'+
    '</script></body></html>';
  const library=readFileSync(new URL(import.meta.resolve("linkedom/worker")),"utf8");
  const module=await newQuickJSWASMModuleFromVariant(variant);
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
  function simulate(packets) {
    const vm=module.newContext();
    const until=Date.now()+5000;
    vm.runtime.setMemoryLimit(24*1024*1024);
    vm.runtime.setInterruptHandler(()=>Date.now()>until);
    function run(s) {
      const h=vm.unwrapResult(vm.evalCode(s));
      try{return vm.dump(h)}finally{h.dispose()}
    }
    const step=p=>run("__step("+JSON.stringify(p)+")");
    try{
      run(run(guestSource(library,html,520,"light",saved.seed)));
      run("__ready()");
      step({time:0});
      for(const packet of packets)step(packet);
      const before=run("[n,v,r]");
      step({time:230,events:[{id:2,name:"click"}]});
      assert.equal(run("n"),6);
      return before;
    }finally{vm.dispose()}
  }
  const live=simulate([{time:25,events:[{id:1,name:"input",value:"7"}]},
    {time:66,events:[{id:2,name:"click"}]},{time:104},{time:210}]);
  assert.deepEqual(live.slice(0,2),[5,7]);
  assert.deepEqual(simulate(saved.ticks.map(t=>replayTick(t,id=>nodes.get(id)))),live);
});
