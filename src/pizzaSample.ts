// Draw in the same coordinate system on both sides. One inch is 12 SVG units.
// Keep the artwork in the portable lesson so an exported note works offline.
const toppings = Array.from({ length: 8 }, (_, i) => `
  <g transform="rotate(${i * 45 + 12})">
    <ellipse cx="0" cy="-92" rx="6" ry="2" fill="#ae511d"/>
    <circle cx="14" cy="-89" r="2" fill="#ffd990"/>
    <circle cx="0" cy="-63" r="13" fill="#bc3e23"/>
    <circle cx="-2" cy="-65" r="10" fill="#e7562f"/>
    <path d="M-7 -67l3 -2m6 8l2 -1" stroke="#ffab68" stroke-width="3" stroke-linecap="round"/>
    <path d="M17 -70Q36 -70 27 -49Q13 -52 17 -70" fill="#4f842f"/>
    <path d="M18 -68L26 -52" stroke="#95ad44" stroke-width="2"/>
    <circle cx="-15" cy="-45" r="4" fill="#ffeaa4"/>
    <path d="M0 0L-38 -92" stroke="#8d401d" stroke-width="1.7" opacity=".6"/>
    ${i % 2 ? '<circle cx="4" cy="-29" r="10" fill="#cd4526"/>' : '<circle cx="6" cy="-32" r="6" stroke="#513729" stroke-width="4" fill="none"/>'}
  </g>`).join("");
const pie = `<circle cy="4" r="100" fill="#9b441e"/>
  <circle r="98" fill="#e9973e"/><circle r="87" fill="#c84320"/>
  <circle r="82" fill="#ffca60"/><circle r="76" fill="#ffda77"/>
  ${toppings}`;
const small = [0,1,2,3].map(i => `<g id="pie${i}"><g transform="scale(.48) rotate(${i * 14})">${pie}</g></g>`).join("");

const html = `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>披萨挑战 · 一张大的和两张小的，哪份更多？</title>
<style>
body{--ink:#392f26;--muted:#705c49;--panel:#fff7e9;--accent:#a03916;--line:#e9d3b6;--paper:#fffdfa;--green:#14664f;
  background:var(--paper);color:var(--ink);font:15px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums;margin:0;padding:10px 16px}
html[data-theme=dark] body{--ink:#fff2da;--muted:#ddcbb7;--panel:#332b25;--paper:#211c1a;--line:#674e39;--accent:#ffab73;--green:#91e3bc}
[hidden]{display:none!important}
header,footer,.options,label,.tools{display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
header,footer{justify-content:space-between}header{margin-bottom:12px}
small{font-size:13px;color:var(--muted)}
h2{font-size:19px;line-height:1.3;margin:0}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
section{min-width:0;background:var(--panel);border-radius:15px;padding:10px 6px;text-align:center}
section b{font-size:17px}section span{color:var(--accent)}
svg{display:block;width:100%;max-width:204px;margin:auto}
.options{margin:14px 0 0}
button{cursor:pointer;background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:9px;
 font:inherit;font-weight:600;padding:7px 16px}
button:hover,button[aria-pressed=true]{background:var(--green);border-color:var(--green);color:var(--paper)}
button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.tools,label{font-size:14px;height:34px;gap:5px}
.tools button{padding:3px 12px}
input{accent-color:var(--accent);min-width:0;width:58%;max-width:195px}
output{display:block;color:var(--muted);font-size:14px;margin-top:4px}
#result{color:var(--green);font-weight:700;font-size:17px}
footer{margin-top:9px;gap:5px}footer button{font-size:13px;padding:4px 10px}
p{margin:5px 0 0}#challenge{color:var(--accent);font-size:14px}
@media(max-width:520px){body{padding:9px;font-size:14px}.grid{gap:6px}section b,#result{font-size:15px}
header{gap:3px;margin-bottom:8px}h2{font-size:16px}header small{font-size:12px}
section{padding:8px 2px}.options{gap:5px}.options button{padding:7px 9px}.tools button{padding:3px 8px}
.tools,label,output{font-size:12px}.tools{gap:3px}label{gap:2px}input{width:59%}svg{max-width:170px}}
</style></head><body>
<header><h2 id="ask"></h2><small>尺寸指直径，两边按同一比例绘制</small></header>
<div class="grid">
<section><b>一张 <span id="size">12</span> 英寸</b>
<svg viewBox="-112 -112 224 224" aria-hidden="true"><g id="big">${pie}</g></svg>
<div id="adjust" hidden><label>直径<input type="range" min="8" max="16" step="1" value="12" id="diameter" aria-label="左边披萨直径"></label>
<output id="areaA"></output></div></section>
<section><b><span id="pieces">两</span>张 8 英寸</b>
<svg viewBox="-112 -112 224 224" aria-hidden="true">${small}</svg>
<div id="count" hidden><div class="tools" role="group" aria-label="右边披萨张数">
<button id="n2">2 张</button><button id="n3">3 张</button><button id="n4">4 张</button></div>
<output id="areaB"></output></div></section>
</div>
<div class="options" id="guess"><button id="left">左边更多</button><button id="tie">一样多</button><button id="right">右边更多</button></div>
<div id="answer" hidden>
<footer><strong id="result" role="status"></strong><button id="again">重新猜</button></footer>
<p id="why"></p>
<p id="challenge"></p></div>
<script>
const el=id=>document.getElementById(id);
const slider=el("diameter");
let count=2;
function draw(guess){
  const d=Number(slider.value), r=d/2, a=r*r, b=16*count;
  el("size").textContent=d;
  el("pieces").textContent=["两","三","四"][count-2];
  el("big").setAttribute("transform","scale("+d*0.06+")");
  for(let i=0;i<4;i++){
    const item=el("pie"+i);
    const x=count===3 && i===2 ? 0 : i%2 ? 52 : -52;
    const y=count===2 ? 0 : i<2 ? -51 : 51;
    item.setAttribute("transform","translate("+x+" "+y+")");
    item.setAttribute("opacity",i<count?"1":"0");
  }
  for(let n=2;n<=4;n++)el("n"+n).setAttribute("aria-pressed",String(n===count));
  el("areaA").textContent=r+"² × π = "+a+"π 平方英寸";
  el("areaB").textContent=count+" × 4² × π = "+b+"π 平方英寸";
  const winner=a===b?"tie":a>b?"left":"right";
  const percent=Math.abs(a-b)*100/Math.min(a,b);
  const rounded=Math.round(percent*10)/10;
  const ratio=d/8, equivalent=ratio*ratio;
  const shown=Math.round(equivalent*100)/100;
  el("why").textContent="直径是 8 英寸披萨的 "+ratio+" 倍，面积就是 "+ratio+" × "+ratio+
    (equivalent===shown?" = ":" ≈ ")+shown+" 倍。";
  const intro=guess ? (guess===winner?"猜对了！":"再看一眼，") : "";
  el("result").textContent=intro+(a===b?"两边面积相等":(a>b?"左边比右边":"右边比左边")+(rounded===percent?"多 ":"约多 ")+rounded+"%");
  el("challenge").textContent=a===b?"你找到了！一张 16 英寸披萨正好抵四张 8 英寸披萨。直径翻倍，面积变成 4 倍。":
    count===4?"保持右边 4 张，拖动左边的直径，试试怎样能让两边面积相等。":"试试看：把右边改成 4 张，再拖动左边的直径，让两边面积相等。";
}
function reveal(guess){
  el("guess").hidden=!!guess;
  for(const id of ["answer","adjust","count"])el(id).hidden=!guess;
  el("ask").textContent=guess?"换个尺寸，结果会变吗？":"同样厚的圆披萨，你选哪份？";
  draw(guess);
}
for(const id of ["left","tie","right"])el(id).onclick=()=>reveal(id);
for(let n=2;n<=4;n++)el("n"+n).onclick=()=>{count=n;draw()};
slider.oninput=()=>draw();
el("again").onclick=()=>{slider.value="12";count=2;reveal()};
reveal();
</script></body></html>`;

export const pizzaExample = ["~~~zhishi-app", html, "~~~"].join("\n");
