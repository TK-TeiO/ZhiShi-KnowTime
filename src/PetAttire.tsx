import {useId} from "react";
import type {Award} from "./growth";
import type {Brooch, Fabric} from "./petOutfit";

const silk = {
  midnight:["#171838","#272851","#434c83","#697cc1"],
  claret:["#3c122b","#741d3a","#a33850","#d86566"],
  forest:["#0d2835","#164649","#217268","#49a78a"],
};
const enamel = {
  "练习册":"#2855a2", "章节书签":"#ab3046", "常来坐坐":"#13816f", "专题小教员":"#693985",
};

// The ribbon tails tuck behind a folded cockade. The same embroidery is sewn
// flat on the cap band, without the tails.
export function Rosette({kind,flat=false}:{kind:Brooch;flat?:boolean}){
  const color=enamel[kind];
  return <g data-brooch={kind} data-site={flat?"cap":"coat"} strokeLinejoin="round" strokeLinecap="round" strokeWidth="2" stroke="#482640">
    {!flat&&<g fill={color}>
      <path d="M-13 5L-20 31L-9 25L-4 33L2 9M12 5L19 28L10 24L4 33L-1 12"/>
      <path d="M-12 13L-16 25M-5 14L-8 23M6 14L9 22M13 12L15 21" fill="none" stroke="#ffd37a"/>
    </g>}
    <path fill="#b96532" d="M0-20L6-16L13-16L16-9L20-3L17 4L17 10L10 13L6 19L0 17L-7 19L-12 14L-18 11L-17 4L-20-3L-16-9L-13-16L-6-16Z"/>
    <circle r="16.5" fill="#ffdc83" stroke="#ffefad"/>
    <circle r="13" fill={color} stroke="#8f482f"/>
    <path d="M-14 0A14 14 0 0 1 8-12" fill="none" stroke="#fffada"/>
    <g fill="#fff3b4" stroke="none">
      {kind==="专题小教员"?<path d="M0-11L3-4L11-3L5 2L7 10L0 6L-7 10L-5 2L-11-3L-3-4Z"/>:
        kind==="练习册"?<path d="M-10-7Q-5-8-1-5V8Q-4 5-10 5ZM10-7Q5-8 1-5V8Q4 5 10 5Z"/>:
        kind==="章节书签"?<path d="M-6-9H6V10L0 5L-6 10Z"/>:
        <path d="M0-11L3-5L9-6L6 0L10 5L4 6L0 11L-4 6L-10 5L-6 0L-9-6L-3-5Z"/>}
    </g>
  </g>;
}

export function Mortarboard({fabric,brooch}:{fabric:Fabric;brooch?:Brooch}){
  const id="silk"+useId().replace(/[^a-zA-Z0-9]/g,"");
  const [ink,dark,base,light]=silk[fabric];
  return <g data-cap={fabric} stroke={ink} strokeWidth="1.55" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <linearGradient id={id+"band"}>
        <stop stopColor={ink}/><stop offset=".3" stopColor={base}/><stop offset=".72" stopColor={dark}/><stop offset="1" stopColor={ink}/>
      </linearGradient>
      <linearGradient id={id+"silk"} x2=".65" y2="1">
        <stop stopColor={light}/><stop offset=".45" stopColor={base}/><stop offset=".96" stopColor={dark}/>
      </linearGradient>
      <linearGradient id={id+"gold"}>
        <stop stopColor="#a04c25"/><stop offset=".32" stopColor="#ffce54"/><stop offset=".54" stopColor="#fff5ba"/><stop offset=".8" stopColor="#fab641"/><stop offset="1" stopColor="#aa5729"/>
      </linearGradient>
    </defs>
    <path d="M-27-14Q0-28 27-14L27 3Q0-6-27 3Z" fill="#2f173c" opacity=".25" stroke="none"/>
    <path d="M-29-26L-27 0Q-1-11 27 0L29-26Z" fill={"url(#"+id+"band)"}/>
    <path d="M-26-3Q0-13 26-3" fill="none" stroke={"url(#"+id+"gold)"} strokeWidth="2"/>
    <path d="M-48-26L0-41L49-26L49-22L1-8L-48-22Z" fill={ink}/>
    <path d="M-49-26L-2-43Q0-44 3-43L49-26L1-11Z" fill={"url(#"+id+"silk)"}/>
    <path d="M-43-26L0-41L44-26L1-13Z" stroke={light} strokeWidth=".8" fill="none"/>
    <path d="M-48-24L1-10L48-24" stroke="#ecad59" strokeWidth="1" fill="none"/>
    <path d="M-38-28L-25-33M-20-35L-16-36" stroke="#ffedc3" strokeWidth="1.2"/>
    {brooch&&<g transform="translate(-18 -10) scale(.36)"><Rosette kind={brooch} flat/></g>}
    <path d="M1-25Q19-24 34-20Q39-19 39-15L40-5" fill="none" strokeWidth="4"/>
    <path d="M1-26Q19-25 34-21Q39-20 39-15L40-5" fill="none" stroke="#fbc152" strokeWidth="2.3"/>
    <path d="M1-26Q19-25 34-21" fill="none" stroke="#fff6b5" strokeWidth=".9"/>
    <g stroke="#773928" strokeWidth="1" fill={"url(#"+id+"gold)"}>
      <ellipse cy="-26" rx="4.3" ry="2.2"/>
      <path d="M38-4Q35 1 37 14L40 13L41 16L43 14L46 15Q44 1 42-4Z"/>
      <path d="M40-1L39 12M42 1L43 12" stroke="#c57230" strokeWidth=".7"/>
      <circle cx="40" cy="-7" r="3.2"/>
      <rect x="37" y="-5" width="6" height="3.6" rx="1.3"/>
    </g>
  </g>;
}
export function Keepsake({kind,fabric}:{kind:Award["kind"];fabric:Fabric}){
  const hat=kind==="学士帽";
  return <svg className="keepsake" aria-hidden="true" viewBox={hat?"-52 -58 104 86":"-29 -25 58 66"}>
    {hat?<Mortarboard fabric={fabric}/>:<Rosette kind={kind}/>}
  </svg>;
}
