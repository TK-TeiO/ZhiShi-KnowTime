// Trusted bootstrap text evaluated only INSIDE the per-card QuickJS instance.
// All virtual nodes and user callbacks stay there. Only JSON leaves the VM.
export const installGuest = String.raw`
(function (dom, html, width, theme, seed) {
  const {parseHTML,Element,Event,HTMLElement,HTMLCanvasElement,HTMLInputElement,HTMLSelectElement} = dom;
  const document = parseHTML(html).document;
  document.documentElement.dataset.theme=theme;
  const scripts = [...document.querySelectorAll("script")];
  const code = scripts.map(n=>n.textContent).join("\n;\n");
  scripts.forEach(n=>n.remove());
  // Only simulated data (shuffle, examples etc.) uses this local seed.
  // Reopening a saved exercise must start with the same initial example.
  if(seed) Math.random=()=>{
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
    return (seed>>>0)/4294967296;
  };
  const ids = new WeakMap(), boxes = new Map(), contexts = new WeakMap();
  let nodes=new Map(), counter=0, clock=0, serial=0, drawing=[], gradient=0;
  const idOf=n=>{if(!ids.has(n))ids.set(n,++counter);return ids.get(n)};
  const timers = new Map(), frames = new Map();
  const schedule = (fn,ms,again,args) => {
    if(typeof fn!=="function" || timers.size>120)throw Error("timer");
    const delay=Math.max(12,Number(ms)||0);
    timers.set(++serial,{fn,args,delay,at:clock+delay,again});return serial;
  };
  const docEvents = new dom.EventTarget();
  Object.assign(globalThis,dom,{
    window:globalThis,self:globalThis,document,devicePixelRatio:1,innerWidth:width,innerHeight:420,
    console:{log(){},warn(){},error(){},info(){},debug(){}},
    performance:{now:()=>clock},
    matchMedia:q=>({matches:q.includes("dark")&&theme==="dark",addEventListener(){},removeEventListener(){}}),
    setTimeout:(f,t,...a)=>schedule(f,t,false,a),setInterval:(f,t,...a)=>schedule(f,t,true,a),
    clearTimeout:id=>timers.delete(id),clearInterval:id=>timers.delete(id),
    requestAnimationFrame:fn=>{if(frames.size>100)throw Error("frames");frames.set(++serial,fn);return serial},
    cancelAnimationFrame:id=>frames.delete(id),
    addEventListener:(...a)=>docEvents.addEventListener(...a),removeEventListener:(...a)=>docEvents.removeEventListener(...a),
    dispatchEvent:e=>docEvents.dispatchEvent(e)
  });
  Element.prototype.setPointerCapture=Element.prototype.releasePointerCapture=()=>{};
  const attr=(el,k,d)=>Number(el.getAttribute(k))||d;
  const rect=el=>{
    const [x,y,w,h]=boxes.get(idOf(el))||[0,0,attr(el,"width",innerWidth),attr(el,"height",280)];
    return {x,y,width:w,height:h,left:x,top:y,bottom:y+h,right:x+w};
  };
  // The VM has no live DOM. Use explicit CSS/SVG values and measured geometry,
  // leaving stylesheet-only values empty so the component can use its defaults.
  globalThis.getComputedStyle=el=>{
    const measured=rect(el);
    const read=k=>{
      const value=el.style?.getPropertyValue(k)||el.getAttribute(k);
      if(value)return value;
      return k==="width"||k==="height"?measured[k]+"px":"";
    };
    return new Proxy({getPropertyValue:read},{get:(obj,k)=>typeof k!=="string"||k in obj?
      obj[k]:read(k.replace(/[A-Z]/g,c=>"-"+c.toLowerCase()))});
  };
  Element.prototype.getBoundingClientRect=function(){return rect(this)};
  for(const key of ["clientWidth","clientHeight","offsetWidth","offsetHeight"]){
    Object.defineProperty(Element.prototype,key,{get(){return rect(this)[key.endsWith("Width")?"width":"height"]}});
  }
  Object.defineProperty(HTMLInputElement.prototype,"checked",{
    get(){return this.hasAttribute("checked")},
    set(b){
      if(b&&!this.checked&&this.type==="radio"&&this.name&&this.isConnected){
        const form=this.closest("form");
        for(const item of (form||document).querySelectorAll('input[type="radio"][checked]')){
          if(item.name===this.name&&item.closest("form")===form)item.removeAttribute("checked");
        }
      }
      this.toggleAttribute("checked",!!b);
    }
  });
  // linkedom leaves these assignments on the JS object. Reflect them as
  // attributes so the native control and the script use the same scale.
  for(const key of ["min","max","step"]){
    Object.defineProperty(HTMLInputElement.prototype,key,{
      configurable:true,enumerable:true,
      get(){return this.getAttribute(key)??""},
      set(value){this.setAttribute(key,String(value))}
    });
  }
  // A range's live value is distinct from its markup (the step base).
  // Constrain it before scripts read it, including when a lesson shortens
  // its timeline without assigning a new position.
  const input=HTMLInputElement.prototype, value=Object.getOwnPropertyDescriptor(input,"value");
  const positions=new WeakMap();
  const numeric=(s,fallback)=>s!=null&&/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)&&Number.isFinite(+s)?+s:fallback;
  const rounded=n=>Number(n.toPrecision(15));
  function position(el,raw){
    const min=numeric(el.min,0),max=numeric(el.max,100);
    if(max<=min)return String(min);
    const v=Math.max(min,Math.min(max,numeric(raw,min/2+max/2)));
    if(el.step.toLowerCase()==="any")return String(v);
    const stride=numeric(el.step,1),step=stride>0?stride:1;
    const base=numeric(el.min,numeric(el.getAttribute("value"),0));
    // Round away binary noise before resolving halfway points toward +∞.
    const lo=Math.ceil(rounded((min-base)/step)),hi=Math.floor(rounded((max-base)/step));
    const k=Math.max(lo,Math.min(hi,Math.round(rounded((v-base)/step))));
    return String(lo<=hi&&Number.isSafeInteger(k)?rounded(base+rounded(k*step)):v);
  }
  Object.defineProperty(input,"value",{...value,
    get(){return this.type==="range"?positions.get(this)??position(this,this.getAttribute("value")):value.get.call(this)},
    set(v){if(this.type==="range")positions.set(this,position(this,String(v)));else value.set.call(this,v)}
  });
  for(const op of ["setAttribute","removeAttribute"]){
    const apply=input[op];
    input[op]=function(key,...args){
      const scale=this.type==="range"&&(key==="min"||key==="max"||key==="step");
      const before=scale&&this.value;
      apply.call(this,key,...args);
      if(scale)positions.set(this,position(this,before));
      else if(key==="type"||key==="value")positions.delete(this);
    };
  }
  Object.defineProperty(HTMLInputElement.prototype,"valueAsNumber",{get(){return Number(this.value)},set(n){this.value=String(n)}});
  const optionValue=o=>o.getAttribute("value")??o.textContent;
  const choose=(opts,index)=>opts.forEach((o,i)=>o.toggleAttribute("selected",i===index));
  Object.defineProperty(HTMLSelectElement.prototype,"value",{
    get(){const o=this.querySelector("option[selected]")||this.options[0];return o?optionValue(o):""},
    set(v){const opts=this.options;choose(opts,opts.findIndex(o=>optionValue(o)===String(v)))}
  });
  // The virtual DOM uses an HTML parser for SVG fragments. Expand self-closing
  // shapes to avoid nesting the following nodes inside the preceding shape.
  const markup=Object.getOwnPropertyDescriptor(Element.prototype,"innerHTML");
  if(markup?.set&&markup.get){
    const assign=markup.set;
    Object.defineProperty(Element.prototype,"innerHTML",{...markup,set(v){
      if(this.localName==="svg"||this.ownerSVGElement||this.closest?.("svg"))
        v=String(v).replace(/<(line|path|rect|circle|polyline|polygon|ellipse|stop|use)(\s[^<>]*?)?\/>/gi,(_,tag,a)=>"<"+tag+(a||"")+"></"+tag+">");
      assign.call(this,v);
    }});
  }
  Object.defineProperty(HTMLSelectElement.prototype,"selectedIndex",{
    get(){const opts=[...this.querySelectorAll("option")],i=opts.findIndex(o=>o.hasAttribute("selected"));return i<0&&opts.length?0:i},
    set(i){
      const opts=[...this.querySelectorAll("option")],changed=this.selectedIndex!==Number(i);
      choose(opts,Number(i));
      if(changed)this.replaceChildren(...opts.map(o=>o.cloneNode(true)));
    }
  });
  const observers=new Set();
  globalThis.ResizeObserver=class{
    constructor(fn){this.fn=fn;this.targets=new Map()}
    observe(n){if(observers.size>80)throw Error("observer");this.targets.set(n,"");observers.add(this)}
    unobserve(n){this.targets.delete(n);if(!this.targets.size)observers.delete(this)}
    disconnect(){this.targets.clear();observers.delete(this)}
    check(){
      const changes=[];
      for(const [target,prev] of this.targets){
        const contentRect=rect(target),key=contentRect.width+"/"+contentRect.height;
        if(prev!==key){this.targets.set(target,key);changes.push({target,contentRect})}
      }
      if(changes.length)this.fn(changes,this);
    }
  };
  for(const key of ["width","height"])Object.defineProperty(HTMLCanvasElement.prototype,key,{
    get(){return attr(this,key,key==="width"?300:150)},set(n){this.setAttribute(key,n)}
  });
  HTMLCanvasElement.prototype.getContext=function(type){
    if(type!=="2d")return null;
    if(contexts.has(this))return contexts.get(this);
    const emit=(op,...a)=>{
      if(drawing.length>=9000)throw Error("drawing");
      // Chart.js passes undefined for the optional text width. JSON would turn it into null.
      if((op==="fillText"||op==="strokeText")&&a.length===4&&a[3]===undefined)a.pop();
      drawing.push([idOf(this),op,...a]);
    };
    const state={canvas:this,fillStyle:"#000",strokeStyle:"#000",lineWidth:1,globalAlpha:1,font:"10px sans-serif",
      measureText(s){return {width:String(s).length*(parseFloat(this.font)||12)*0.63}}};
    for(const op of ["createLinearGradient","createRadialGradient"])state[op]=(...a)=>{
      const key=++gradient;emit(op,key,...a);
      return {paint:key,addColorStop:(t,c)=>emit("stop",key,t,c)};
    };
    const ctx=new Proxy(state,{
      get:(obj,k)=>k in obj?obj[k]:(...args)=>emit(k,...args),
      set:(obj,k,v)=>{obj[k]=v;emit("set",k,v?.paint?{paint:v.paint}:v);return true;}
    });
    contexts.set(this,ctx);return ctx;
  };
  function serialize(n,depth){
    if(n.nodeType===3)return n.textContent;
    if(n.nodeType!==1 || n.localName==="style")return null;
    if(depth>44||nodes.size>1500)throw Error("size");
    const key=idOf(n);nodes.set(key,n);
    const attrs=[...n.attributes].map(a=>[a.name,a.value]);
    if(n.localName==="input")attrs.push(["value",n.value]);
    return [key,n.localName,attrs,[...n.childNodes].map(c=>serialize(c,depth+1)).filter(x=>x!==null)];
  }
  function emitEvent(node,name,detail={}){
    const event=new Event(name,{bubbles:true,cancelable:true});
    Object.assign(event,detail);
    node.dispatchEvent(event);
    if(node===docEvents && typeof globalThis["on"+name]==="function")globalThis["on"+name](event);
    if(node.nodeType===1 && node.hasAttribute("on"+name)){
      Function("event",node.getAttribute("on"+name)).call(node,event);
    }
  }
  // Static styles and attributes are still filtered by the trusted renderer.
  globalThis.__step = function(packet){
    clock=packet.time;
    for(const b of packet.boxes||[]) boxes.set(b[0],b.slice(1));
    if(packet.width && packet.width!==innerWidth){innerWidth=packet.width;emitEvent(docEvents,"resize")}
    for(const msg of packet.events||[]){
      const n=msg.id===0?document.body:nodes.get(msg.id);
      if(!n)continue;
      if(msg.selectedIndex!==undefined&&n.localName==="select")choose(n.options,msg.selectedIndex);
      else if(msg.value!==undefined)n.value=msg.value;
      if(msg.checked!==undefined)n.checked=msg.checked;
      emitEvent(n,msg.name,msg.detail);
      emitEvent(docEvents,msg.name,msg.detail);
    }
    for(const observer of [...observers])observer.check();
    const todo=[...frames];
    for(const [id,t] of [...timers]){
      if(clock<t.at)continue;
      if(t.again)t.at=clock+t.delay;else timers.delete(id);
      t.fn(...t.args);
    }
    for(const [id,fn] of todo)if(frames.delete(id))fn(clock);
    nodes=new Map();
    const tree=[...document.body.childNodes].map(n=>serialize(n,0)).filter(x=>x!==null);
    const style=[...document.querySelectorAll("style")].map(s=>s.textContent).join("\n");
    const wake=frames.size?0:timers.size?Math.min(...[...timers.values()].map(t=>t.at-clock)):-1;
    const encoded=JSON.stringify({tree,style,body:[...document.body.attributes].map(a=>[a.name,a.value]),drawing,wake});
    drawing=[];return encoded;
  };
  for(const n of document.querySelectorAll("[id]")){
    if(/^[a-zA-Z_]\w*$/.test(n.id) && !(n.id in globalThis))globalThis[n.id]=n;
  }
  globalThis.__ready=()=>{emitEvent(document,"DOMContentLoaded");emitEvent(docEvents,"DOMContentLoaded");emitEvent(docEvents,"load")};
  return code;
})
`;

export function guestSource(
  virtualSource: string,
  html: string,
  width: number,
  theme: string,
  seed = 0,
) {
  const preamble = `globalThis.Intl={NumberFormat:class{constructor(_,opts){this.digits=opts?.maximumFractionDigits??3}format(val){return String(+Number(val).toFixed(this.digits))}}};
        globalThis.atob=s=>{
        const alpha="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let result="",bits=0,n=0;
        for (const c of s){const k=alpha.indexOf(c);if(k<0)continue;
          n=n<<6|k; bits+=6;
          if(bits>=8){bits-=8;result+=String.fromCharCode((n>>bits)&255)}
        }return result;
      }`;
  const pos = virtualSource.lastIndexOf("export {");
  if (pos < 0) throw Error("library");
  const dom =
    "(()=>{" +
    virtualSource.slice(0, pos) +
    "\nreturn {parseHTML,Element,HTMLElement,HTMLCanvasElement,HTMLInputElement,HTMLSelectElement,SVGElement,Event:GlobalEvent,CustomEvent,EventTarget:DOMEventTarget,Node,DOMParser}})()";

  return (
    preamble +
    "\n" +
    installGuest +
    "(" +
    dom +
    "," +
    JSON.stringify(html) +
    "," +
    width +
    "," +
    JSON.stringify(theme) +
    "," +
    (seed >>> 0) +
    ")"
  );
}
