// Save a small, versioned reference to a bundled library. URLs are identifiers
// only. The desktop app and the guest never fetch them or evaluate downloaded JS.
export const libraries = {
  three: "Three.js r160",
  orbit: "OrbitControls r160",
  chart: "Chart.js 4.4.9",
  matter: "Matter.js 0.20.0",
} as const;
export type Library = keyof typeof libraries;
const names=Object.keys(libraries) as Library[];

export function dependencies(html:string) {
  const marker=/<meta name="zhishi-offline-v1" content="([a-z,]+)">/.exec(html)?.[1]?.split(",");
  return names.filter(k=>marker?.includes(k));
}

function identify(request:string):Library|undefined{
  let path=request.trim();
  if(!path || path.length>500 || /[\\?#%\s]/.test(path) || path.includes(".."))return;
  if(/^https:\/\//i.test(path)){
    let url:URL;
    try{url=new URL(path)}catch{return}
    if(url.username||url.password||url.port)return;
    if(url.hostname==="cdn.jsdelivr.net" && url.pathname.startsWith("/npm/"))path=url.pathname.slice(5);
    else if(url.hostname==="cdnjs.cloudflare.com" && url.pathname.startsWith("/ajax/libs/"))path=url.pathname.slice(11);
    else if(["unpkg.com","esm.sh"].includes(url.hostname))path=url.pathname.slice(1);
    else return;
    path=path.replace(/\/\+esm$/,"");
  }else{
    // Save As rewrites references to sibling filenames, sometimes with .download.
    path=path.replace(/^(?:\.\/)?(?:answer_files\/)?/,"").replace(/\.download$/i,"");
    if(path.includes("/") && !path.startsWith("three/addons/") && path!=="chart.js/auto")return;
  }
  if(/^(?:three(?:\.js)?(?:@|\/)(?:0\.\d+\.\d+|r\d+|latest)\/(?:build\/)?|three\/build\/)?three(?:\.module)?(?:\.min)?\.js$/i.test(path)||
      /^three(?:@(?:0\.\d+\.\d+|latest))?$/.test(path))return "three";
  if(/^(?:three(?:@(?:0\.\d+\.\d+|latest))?\/(?:examples\/jsm?|addons)\/controls\/)?OrbitControls(?:\.min)?\.js$/.test(path))return "orbit";
  if(path==="chart.js/auto"||/^(?:chart\.js(?:@4(?:\.\d+){0,2}|@latest|\/4\.\d+\.\d+)?\/(?:dist\/)?)?chart(?:\.umd)?(?:\.min)?\.js$/i.test(path)||
      /^chart\.js@(?:4(?:\.\d+){0,2}|latest)$/.test(path))return "chart";
  if(/^(?:matter-js(?:[@\/]0\.\d+\.\d+)?\/(?:build\/)?)?matter(?:\.min)?\.js$/i.test(path)||
      /^matter-js(?:@0\.\d+\.\d+)?$/.test(path))return "matter";
}

const globals={three:"THREE",orbit:"THREE.OrbitControls",matter:"Matter",chart:"Chart"};

// Translate only simple static imports. Do not load a module graph or a URL.
export function embedLibraries(root:DocumentFragment):string|undefined {
  const used=new Set<Library>();
  const aliases=new Map<string,string>();
  for(const el of root.querySelectorAll<HTMLScriptElement>('script[type="importmap"]')){
    try {
      const map=JSON.parse(el.textContent||"").imports;
      for(const [k,v] of Object.entries(map)){
        if(typeof v!=="string"||!["three","three/addons/","chart.js","matter-js"].includes(k))return;
        aliases.set(k,v);
      }
    }catch{return}
    el.remove();
  }
  for(const script of root.querySelectorAll<HTMLScriptElement>("script")){
    const src=script.getAttribute("src");
    if(src!==null){
      const dep=identify(src);
      if(!dep||script.textContent?.trim()||script.type==="module")return;
      used.add(dep);
      script.remove();
      continue;
    }
    if(script.type!=="module")continue;
    let code=(script.textContent||"").trim();
    const init:string[]=[];
    for(;;){
      code=code.replace(/^(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)+/,"");
      const m=/^import\s*(\*\s+as\s+[\w$]+|\{[^}]+\}|[\w$]+)\s*from\s*["']([^"']+)["']\s*;?\s*/.exec(code);
      if(!m)break;
      const path=aliases.get(m[2])??(m[2].startsWith("three/addons/")&&aliases.has("three/addons/")?
        aliases.get("three/addons/")+m[2].slice(13):m[2]);
      const dep=identify(path);
      if(!dep)return;
      used.add(dep);
      const binding=m[1].replace(/^\*\s+as\s+/,"").replace(/\s+as\s+/g,":");
      if(!/^[\w\s$:{},]+$/.test(binding))return;
      const symbol=dep==="orbit"&&binding.startsWith("{")?"THREE":globals[dep];
      init.push("const "+binding+"=globalThis."+symbol+";");
      code=code.slice(m[0].length);
    }
    if(/\b(?:import|export)\b/.test(code))return;
    script.removeAttribute("type");
    script.textContent='(()=>{"use strict";'+init.join("")+"\n"+code+"\n})();";
  }
  if(used.has("orbit"))used.add("three");
  return used.size ? '<meta name="zhishi-offline-v1" content="'+names.filter(n=>used.has(n)).join(",")+'">' : "";
}
