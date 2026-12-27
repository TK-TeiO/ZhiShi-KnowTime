// A portable answer, intentionally using only the model-facing format.
export const bubbleExample = `等值的元素会不会越过对方？留意 7C 和 7E。每次只比较相邻的两个数，左大右小时才交换。

~~~zhishi-app
<html lang="zh">
<head><title>冒泡排序 · 追踪相等的两个数</title>
<style>
body{--sea:#09695e;--soft:#def4eb;--line:#d9e6e6;--quiet:#526579;--paper:#f4f8fb;--blue:#315faa;--gold:#a55412;padding:12px 20px 4px;font:14px/1.55 system-ui,sans-serif}
html[data-theme=dark] body{--sea:#75e2ca;--soft:#153931;--line:#34455a;--quiet:#b9c7dd;--paper:#17212f;--blue:#96baff;--gold:#ffc384}
.flex{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.label{font-size:12px;color:var(--quiet)}
.metrics{font-size:13px;color:var(--quiet);font-variant-numeric:tabular-nums}
.metrics b{font-size:19px;color:var(--sea);margin:0 4px}
#stage{height:204px;position:relative;margin:5px 0 0;overflow:hidden;border-radius:15px;background:linear-gradient(180deg,transparent,var(--paper));isolation:isolate}
#stage svg{width:100%;height:100%;position:absolute;inset:0;z-index:-1}
.ball{position:absolute;display:grid;place-items:center;width:14.2857%;height:80px;left:0;transition:transform .46s cubic-bezier(.2,.82,.24,1)}
.disc{display:flex;justify-content:center;align-items:center;gap:2px;line-height:1;aspect-ratio:1;border:1px solid #a7c3eb;border-radius:50%;color:#163763;background:radial-gradient(circle at 32% 22%,#fff 3%,#e3f0ff 29%,#a9cafa 85%);box-shadow:0 5px 10px #28497016,inset -3px -4px 6px #213c6f0d;transition:box-shadow .3s}
strong{font-size:clamp(15px,3.4vw,24px);font-weight:650}
small{font-weight:600;transform:translateY(-3px)}
.same .disc{color:#7a3904;border-color:#f0b36e;background:radial-gradient(circle at 32% 22%,#fff 3%,#ffe9cd 29%,#ffc587 85%)}
.active .disc{outline:2px solid var(--blue);outline-offset:3px}
.fixed .disc{border-color:#81c9ba;background:radial-gradient(circle at 32% 22%,white,#9bdfca);color:#155c4b}
#slots{display:flex;color:var(--quiet);font:12px/26px system-ui}
#slots span{width:14.2857%;text-align:center;border-top:2px solid transparent}
#slots .done{border-color:var(--sea);background:var(--soft);color:var(--sea)}
#explain{padding:12px 14px;background:var(--paper);border-radius:12px;margin:12px 0}
#explain b{color:var(--blue);margin-right:8px}
#explain span{color:var(--quiet)}
#seek{width:100%;display:block;margin:15px 0;accent-color:var(--sea)}
button{background:transparent;color:inherit;border:1px solid var(--line);border-radius:22px;padding:6px 15px;font-size:13px}
button:disabled{opacity:.42}
#play{background:var(--sea);color:var(--paper);border-color:transparent;min-width:75px}
#shuffle{color:var(--blue);border-color:transparent;padding:4px}
@media(max-width:470px){body{padding:6px}button{padding:6px 9px}.flex{gap:5px}small{font-size:10px}.disc{gap:0}}
</style></head>
<body>
<div class="flex"><div class="metrics">比较<b id="count">0</b>次　交换<b id="swaps">0</b>次</div><button id="shuffle">换一组顺序 ↻</button></div>
<div id="stage"><svg viewBox="0 0 700 204" preserveAspectRatio="none"><path d="M0 50H700M0 104H700M0 158H700" stroke="#8ba2bc" stroke-opacity=".32" stroke-dasharray="4 5" fill="none"/><path id="arc" d="" fill="none" stroke="#5485d4" stroke-width="2" stroke-dasharray="5 4"/></svg></div>
<div id="slots"></div>
<div class="flex label"><span>蓝圈 · 刚比较　 绿色 · 已归位</span><span id="pos"></span></div>
<div id="explain"><b id="phase"></b><span id="why"></span></div>
<input type="range" id="seek" min="0" max="21" value="0" aria-label="选择比较步数">
<div class="flex"><div class="flex"><button id="prev">上一步</button><button id="play">播放</button><button id="next">下一步</button></div><span class="label" id="progress"></span></div>
<script>
const el=id=>document.getElementById(id);
const values=[9,3,7,1,7,2,5], balls=[], label=i=>values[i]+String.fromCharCode(65+i);
let steps=[],cursor=0,timer=0;
for(let i=0;i<7;i++){
  const b=document.createElement("div");
  b.innerHTML='<div class="disc" style="width:min(82%,'+(47+values[i]*2)+'px)"><strong>'+values[i]+'</strong><small>'+label(i).slice(1)+'</small></div>';
  el("stage").appendChild(b);balls.push(b);
  el("slots").appendChild(document.createElement("span"));
}
function plan(row){
  let swaps=0;
  steps=[{row:row.slice(),swaps,limit:7,pair:[],round:0,why:"观察橙色的两个 7。相等时保持原序，只有左边更大时才交换。"}];
  for(let end=6;end>0;end--){
    for(let i=0;i<end;i++){
      const a=row[i],b=row[i+1],swap=values[a]>values[b],same=values[a]===values[b];
      if(swap){row[i]=b;row[i+1]=a;swaps++}
      const limit=i===end-1?(end===1?0:end):end+1;
      steps.push({row:row.slice(),pair:[a,b],swaps,round:7-end,limit,why:label(a)+(swap?" ＞ ":same?" ＝ ":" ＜ ")+label(b)+(swap?"，交换位置。":same?"，保持原来的先后顺序。":"，无需交换。")+(i===end-1?" 本轮最大值 "+label(row[end])+" 已归位。":"")});
    }
  }
  el("seek").max=String(steps.length-1);draw(0)
}
function draw(k){
  cursor=Math.max(0,Math.min(k,steps.length-1));
  const s=steps[cursor],last=cursor===steps.length-1;
  if(last)stop();
  s.row.forEach((id,j)=>{
    const b=balls[id];
    b.className="ball"+(values[id]===7?" same":"")+(s.pair.includes(id)?" active":"")+(j>=s.limit?" fixed":"");
    b.style.transform="translate("+(j*100)+"%,"+(125-values[id]*13)+"px)";
    const slot=el("slots").children[j];slot.textContent=j<s.limit?String(j+1):"✓";slot.className=j<s.limit?"":"done"
  });
  const pts=s.pair.map(id=>[50+100*s.row.indexOf(id),165-values[id]*13]);
  el("arc").setAttribute("d",cursor?"M"+pts[0].join(" ")+" Q"+((pts[0][0]+pts[1][0])/2)+" 0 "+pts[1].join(" "):"");
  el("count").textContent=cursor;el("swaps").textContent=s.swaps;
  el("phase").textContent=last?"排序完成":!cursor?"初始序列":"第 "+s.round+" 轮";
  el("why").textContent=last?"两个 7 仍然保持初始顺序。共比较 "+cursor+" 次，交换 "+s.swaps+" 次。":s.why;
  el("progress").textContent=cursor+" / "+(steps.length-1)+" 次比较";
  el("pos").textContent=s.row.indexOf(2)<s.row.indexOf(4)?"7C 在 7E 之前":"7E 在 7C 之前";
  el("seek").value=cursor;el("prev").disabled=!cursor;el("next").disabled=last;
  el("play").textContent=timer?"暂停":last?"重播":"播放";
}
function stop(){clearInterval(timer);timer=0}
el("seek").addEventListener("input",e=>{stop();draw(Number(e.target.value))});
el("prev").addEventListener("click",()=>{stop();draw(cursor-1)});
el("next").addEventListener("click",()=>{stop();draw(cursor+1)});
el("play").addEventListener("click",()=>{
  if(timer){stop();draw(cursor);return}
  timer=setInterval(()=>draw(cursor+1),1050);draw(cursor===steps.length-1?0:cursor+1)
});
el("shuffle").addEventListener("click",()=>{
  stop();const row=steps[0].row.slice();
  for(let i=6;i>0;i--){const j=Math.floor(Math.random()*(i+1));[row[i],row[j]]=[row[j],row[i]]}
  plan(row);
});
plan([0,1,2,3,4,5,6]);
</script></body></html>
~~~`;
