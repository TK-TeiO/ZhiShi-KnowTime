// WebView2 saves the *running* DOM. Reinitialize marked widgets in the
// reader's VM and supply local layout primitives missing from the host page.
const theme = `
:root{--viz-text:#202936;--viz-muted:#5f6877;--viz-border:#d9dfe7;--viz-panel:#f7f9fc;--viz-bg:#fff;--viz-accent:#2563eb;--viz-series-1:#2563eb;--viz-series-2:#078361;--viz-series-3:#cf4b25;--viz-series-4:#8c53cc;--viz-series-5:#be7606;--viz-series-6:#088299}
:root[data-theme=dark]{--viz-text:#ebeff6;--viz-muted:#b9c3d2;--viz-border:#455368;--viz-panel:#202b3c;--viz-bg:#162032;--viz-accent:#3976e9;--viz-series-1:#8abbff;--viz-series-2:#65dbb7;--viz-series-3:#ff987e}
main{padding:4px;color:var(--viz-text)}button{background:transparent;border:1px solid var(--viz-border);color:inherit;border-radius:8px;padding:6px 12px}
button:disabled{opacity:.5}button:hover:not(:disabled){filter:brightness(.92)}
.flex{display:flex}.flex-1{flex:1 1 0%}.flex-col{flex-direction:column}.flex-wrap{flex-wrap:wrap}.shrink-0{flex-shrink:0}
.grid{display:grid}.items-center{align-items:center}.items-start{align-items:flex-start}.items-end{align-items:flex-end}
.justify-between{justify-content:space-between}.justify-center{justify-content:center}.justify-end{justify-content:flex-end}
.w-full{width:100%}.h-full{height:100%}.min-w-0{min-width:0}.overflow-hidden{overflow:hidden}.overflow-auto{overflow:auto}
.relative{position:relative}.absolute{position:absolute}.hidden{display:none}.block{display:block}
.text-center{text-align:center}.text-right{text-align:right}.text-xs{font-size:12px}.text-sm{font-size:14px}.text-base{font-size:16px}
.text-lg{font-size:18px}.text-xl{font-size:20px}.text-2xl{font-size:24px}.font-medium{font-weight:500}.font-semibold{font-weight:600}.font-bold{font-weight:700}
.rounded{border-radius:4px}.rounded-md{border-radius:6px}.rounded-lg{border-radius:8px}.rounded-xl{border-radius:12px}.rounded-full{border-radius:999px}
`;

export function prepareWidget(root:DocumentFragment) {
  const scripts=Array.from(root.querySelectorAll("script"),s=>s.textContent||"").join("\n");
  for(const flag of ["ready","initialized","bound","init","mounted"]) {
    // Do not discard arbitrary data attributes used as model inputs.
    const guard=new RegExp("if\\s*\\(\\s*[\\w$.]+\\.dataset\\."+flag+"\\s*\\)\\s*\\{?\\s*return\\b");
    if(guard.test(scripts))root.querySelectorAll('[data-'+flag+'="1"],[data-'+flag+'="true"]').forEach(el=>el.removeAttribute("data-"+flag));
  }
  if(!root.querySelector('[style*="--viz-"]')&&!scripts.includes("--viz-"))return;
  let css=theme;
  const sizes={gap:"gap",p:"padding",px:"padding-inline",py:"padding-block",m:"margin",
    mt:"margin-top",mb:"margin-bottom",ml:"margin-left",mr:"margin-right",h:"height","min-h":"min-height",w:"width"};
  for(const [key,property] of Object.entries(sizes)){
    for(const i of [0,1,2,3,4,5,6,8,10,12,16,20,24]){
      if(root.querySelector("."+key+"-"+i)||scripts.includes(key+"-"+i))css+="."+key+"-"+i+"{"+property+":"+4*i+"px}";
    }
  }
  for(const [prefix,width] of [["",0],["sm:",540],["md:",720]] as const){
    let rules="";
    for(let i=1;i<=12;i++)rules+='[class~="'+prefix+'grid-cols-'+i+'"]{grid-template-columns:repeat('+i+',minmax(0,1fr))}';
    css+=width?"@media(min-width:"+width+"px){"+rules+"}":rules;
  }
  const style=root.ownerDocument.createElement("style");
  style.textContent=css;
  root.prepend(style);
}

export function isIcon(el:Element) {
  if(el.querySelector("text,title,desc,animate,animateTransform"))return false;
  const size=(el.getAttribute("viewBox")||el.getAttribute("viewbox")||"").trim().split(/[,\s]+/).map(Number);
  const w=el.getAttribute("width")||"",h=el.getAttribute("height")||"";
  const tiny=(s:string)=>/^\d+(?:px)?$/.test(s)&&Number.parseInt(s)<=32 || /^(?:1|1\.5|2)(?:em|rem)$/.test(s);
  return (tiny(w)&&tiny(h)) || (!w&&!h&&size.length===4&&size[2]<=32&&size[3]<=32)
    || (!w&&!h&&size.length!==4&&!el.querySelector("g"));
}

// Render static figures into PNGs. SVG markup is never inserted in the live DOM.
export async function diagram(el:Element) {
  if(el.outerHTML.length>300000||el.querySelector("foreignObject,script,image,use,style,animate,animateTransform,filter"))return;
  const box=el.getAttribute("viewBox")?.split(/[,\s]+/).map(Number);
  const w=box?.[2]||Number.parseFloat(el.getAttribute("width")||"");
  const h=box?.[3]||Number.parseFloat(el.getAttribute("height")||"");
  if(!(w>0 && h>0))return;
  const scale=Math.min(2,2000/Math.max(w,h));
  const canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
  if(!box)el.setAttribute("viewBox","0 0 "+w+" "+h);
  el.setAttribute("width",String(canvas.width));el.setAttribute("height",String(canvas.height));
  el.setAttribute("xmlns","http://www.w3.org/2000/svg");
  const svg=el.outerHTML;
  if(/(?:\s(?:[\w:-]*href|on\w+|src)\s*=|url\s*\(\s*(?!#[\w-]+\s*\))|@import)/i.test(svg))return;
  const img=new Image();
  img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
  await img.decode();
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  ctx.drawImage(img,0,0);
  return canvas.toDataURL("image/png");
}

// Preserve visible options only. No hidden key, submission or inference.
export function practiceSheet(root:DocumentFragment) {
  const groups=[...root.querySelectorAll('[role="radiogroup"]')];
  if(!groups.length||groups.length>20)return;
  const panels=groups.map(group=>{
    const title=group.previousElementSibling?.textContent?.trim();
    const labels=[...group.querySelectorAll('label')];
    const options=(labels.length?labels:[...group.querySelectorAll('[role="radio"]')]).map(n=>n.textContent?.trim()||"");
    if(!title||title.length>300||options.length<2||options.length>12||options.some(o=>!o||o.length>300))return;
    const section=root.ownerDocument.createElement("section");
    const heading=root.ownerDocument.createElement("strong");
    heading.textContent=title;section.append(heading);
    for(const text of options){
      const b=root.ownerDocument.createElement("button");
      b.textContent=text;section.append(b);
    }
    return section.outerHTML;
  });
  if(panels.some(p=>!p))return;
  const content=`<style>section{margin:12px 0}strong{display:block}button{font:inherit;border:1px solid #9aa7b8;border-radius:8px;background:none;color:inherit;padding:6px 12px;margin:5px 7px 0 0}button.selected{background:#235bc0;color:white}button.selected:before{content:"● "}</style>
<p>按原题选择，可重新作答。选中仅代表你的选择，不判分，不计入复习记录。</p>
${panels.join('')}<button id="clear">重新作答</button> <span id="count"></span>
<script>
const parts=[...document.querySelectorAll('section')];
function update(){document.getElementById('count').textContent='已选 '+parts.filter(p=>p.querySelector('.selected')).length+' / '+parts.length;}
function clearOne(p){p.querySelectorAll('button').forEach(b=>b.className='');}
parts.forEach(p=>p.querySelectorAll('button').forEach(b=>b.onclick=()=>{clearOne(p);b.className='selected';update()}));
document.getElementById('clear').onclick=()=>{parts.forEach(clearOne);update()};update();
</script>`;
  return {last:groups[groups.length-1],content};
}

export function flattenMetrics(root:DocumentFragment){
  for(const el of root.querySelectorAll("h1,h2,h3")){
    if(!/^[\d.,+\-%％\s]+(?:次|秒|个|分|页)?$/.test(el.textContent?.trim()||""))continue;
    const label=el.ownerDocument.createElement("strong");
    label.textContent=el.textContent;
    el.replaceWith(" ",label," ");
  }
}
