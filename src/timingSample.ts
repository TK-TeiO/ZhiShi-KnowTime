// Shared with the offline desktop check so the example stays reproducible.
export const timingHtml=`<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>同步和异步 · 同一份工作要花多久？</title>
<style>
body{color:#173649;background:#f7faf9;font:14px/1.5 system-ui;padding:16px;font-variant-numeric:tabular-nums}
header,label,footer,.line{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
header,.line{justify-content:space-between}header b{font-size:17px}
strong,output{color:#116d5c;font-weight:700}input{flex:1;min-width:90px;accent-color:#117968}
#saving{padding:3px 10px;border-radius:8px;background:#d7f4eb}
p{margin:6px 0 14px}section{background:#fff;border:1px solid #d9e6e5;border-radius:12px;margin:12px 0;padding:12px}
.line{margin-bottom:6px}.lane{display:grid;grid-template-columns:3em minmax(0,1fr);gap:7px;align-items:center}
.lane+.lane{margin-top:5px}small{font-size:12px;color:#4b6472}
.track{display:flex;height:26px;background:#f1f4f6;position:relative;border-radius:5px;overflow:hidden}
.track span{display:grid;place-items:center;white-space:nowrap;font-size:12px;font-weight:600;color:#173649;overflow:hidden}
.read{background:#b3ecdc}.draw{background:#cddffc}.write{background:#ffdda1}
.wait{background:repeating-linear-gradient(125deg,#e7ebef 0 5px,#f7f9fc 5px 10px)}
i{position:absolute;top:0;bottom:0;border-right:2px solid #d1492e}
button{background:white;border-radius:8px;border:1px solid #c6d5d4;padding:6px 12px;color:#184a43}
#play{background:#136f60;border-color:#136f60;color:white}button:disabled{opacity:.5}
footer strong{margin-left:auto}#hint{margin:10px 0 0;color:#375665}
@media(max-width:460px){body{padding:9px}section{padding:9px}footer{gap:5px}button{padding:5px 7px}header b{font-size:16px}.line{font-size:13px}}
@media(max-width:340px){footer strong{margin:4px 0 0;width:100%}.line{gap:4px}.lane{gap:4px}header{gap:5px}}
html[data-theme=dark] body{color:#e4ebf8;background:#1a2530}html[data-theme=dark] section{background:#233543;border-color:#344959}
html[data-theme=dark] small,html[data-theme=dark] #hint{color:#bcd1de}html[data-theme=dark] .track{background:#3a4958}
html[data-theme=dark] strong:not(#saving),html[data-theme=dark] output{color:#86e7ce}
</style></head><body>
<header><b>同步和异步</b><strong id="saving"></strong></header>
<p>读文件时，主线程能先画表格吗？画表要 3 秒，读完且表格就绪后填数要 1 秒。</p>
<label>读文件 <input id="duration" type="range" min="1" max="8" step="1" value="4"><output id="readTime"></output></label>
<section>
<div class="line"><b>同步 · 读完再画表</b><strong id="sync"></strong></div>
<div class="lane"><small>磁盘</small><div class="track"><span class="read">读取</span><i></i></div></div>
<div class="lane"><small>主线程</small><div class="track"><span class="wait" id="block">等待</span><span class="draw">画表</span><span class="write">填</span><i></i></div></div>
</section>
<section>
<div class="line"><b>异步 · 读取时先画表</b><strong id="async"></strong></div>
<div class="lane"><small>磁盘</small><div class="track"><span class="read">读取</span><i></i></div></div>
<div class="lane"><small>主线程</small><div class="track"><span class="draw">画表</span><span class="wait" id="idle"></span><span class="write">填</span><i></i></div></div>
</section>
<footer><button id="play">播放</button><button id="back">−1 秒</button><button id="tick">+1 秒</button><button id="reset">复位</button><strong id="now"></strong></footer>
<p id="hint" aria-live="polite"></p>
<script>
const el=id=>document.getElementById(id);
let t=0,timer=0;
function pause(){clearInterval(timer);timer=0}
function show(){
  const r=Number(el("duration").value), sync=r+4, asyncEnd=Math.max(r,3)+1;
  t=Math.min(t,sync);
  if(t===sync)pause();
  const pct=n=>100*n/sync+"%";
  const width=(selector,n)=>document.querySelectorAll(selector).forEach(e=>e.style.width=pct(n));
  width(".read",r);width(".draw",3);width(".write",1);width("i",t);
  width("#block",r);width("#idle",Math.max(0,r-3));
  el("idle").textContent=r>4?"等待":r===4?"等":"";
  el("readTime").textContent=r+" 秒";
  el("sync").textContent=sync+" 秒";
  el("async").textContent=asyncEnd+" 秒";
  el("saving").textContent="节省 "+(sync-asyncEnd)+" 秒";
  el("now").textContent="已过 "+t+" 秒";
  el("play").textContent=timer?"暂停":t===sync?"重播":"播放";
  el("back").disabled=t===0;el("tick").disabled=t===sync;
  el("hint").textContent=t===0?"红线表示当前时间。点播放，看看哪一段等待可以省掉。":
    t===sync?"同步用时 "+r+" + 3 + 1 秒，异步用时 max("+r+", 3) + 1 秒。":
    t>=asyncEnd?"异步已完成，同步还在工作。":
    t<Math.min(3,r)?"同步在等待读取，异步已开始画表。":
    t<r?"异步已画好表，正等待读取完成。同步还没开始画表。":
    t<3?"文件已读完，异步还在画表。":"异步正在填数，同步仍在画表。";
}
el("duration").oninput=()=>{pause();show()};
el("play").onclick=()=>{
  if(timer)pause();
  else{
    if(t===Number(el("duration").value)+4)t=0;
    timer=setInterval(()=>{t++;show()},1000);
  }
  show();
};
el("tick").onclick=()=>{pause();t++;show()};
el("back").onclick=()=>{pause();t=Math.max(0,t-1);show()};
el("reset").onclick=()=>{pause();t=0;show()};
show();
</script></body></html>`;

export const timingExample=["~~~zhishi-app", timingHtml, "~~~"].join("\n");
