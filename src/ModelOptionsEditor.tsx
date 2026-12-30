import {type ModelOptions} from "./customServices";
import {effortNames} from "./serviceConfig";
import {kimiLevels,openrouterLevels} from "./conversations";

type Props={
  options:ModelOptions; set:(options:ModelOptions)=>void;
  extra:string; change:(value:string)=>void; adapter?:string; official:boolean; locked:boolean;
};

export function extraOptions(raw:string):ModelOptions["extra"]{
  if(!raw.trim())return;
  let obj;
  try{obj=JSON.parse(raw);}catch{throw "附加参数需要标准 JSON，例如 {\"top_p\":0.8}。";}
  if(!obj||Array.isArray(obj)||typeof obj!=="object")throw "请填写一个 JSON 对象。";
  for(const [name,v] of Object.entries(obj)){
    if(typeof v==="number" && Number.isFinite(v)){
      if(name==="top_p"&&v>0&&v<=1)continue;
      if((name==="frequency_penalty"||name==="presence_penalty")&&Math.abs(v)<=2)continue;
      if(name==="seed"&&Number.isInteger(v)&&v>=-2147483648&&v<=2147483647)continue;
    }
    throw "附加参数的名称或数值超出范围。仅允许下方列出的四项。";
  }
  return obj;
}

export function ModelOptionsEditor({options:o,set,extra,change,adapter,official,locked}:Props){
  const vision=adapter!=="glm"&&adapter!=="openrouter";
  const levels=adapter==="kimi"?kimiLevels:openrouterLevels;
  const numeric=(k:"maxTokens"|"temperature"|"historyTurns"|"timeout",title:string,min:number,max:number,hint:string)=>
    <label>{title}
      <input type="number" min={min} max={max} step={k==="temperature"?"any":1} placeholder={hint}
        value={o[k]??""} onChange={e=>set({...o,[k]:e.target.value===""?undefined:e.target.valueAsNumber})}/>
    </label>;
  return <details className="sm-options">
    <summary>高级设置<span>{[o.historyTurns===0?"不带历史":o.historyTurns!==undefined?"最近 "+o.historyTurns+" 轮":"",o.stream===false?"整段返回":"",
      o.maxTokens?o.maxTokens+" tokens":"",o.timeout?o.timeout+" 秒":"",o.vision===false?"仅文字":""].filter(Boolean).join(" · ")}</span></summary>
    <fieldset disabled={locked}>
      <div className="sc-pair">
        {numeric("historyTurns","附带历史轮数",0,100,"0 至 100，留空按字数截取")}
        {numeric("maxTokens","最大输出 Token",1,1000000,"留空由服务决定")}
        {numeric("timeout","请求超时（秒）",5,1800,"5 至 1800，留空使用默认值")}
        {adapter?<label>默认思考模式
          <select aria-label="默认思考模式" value={o.effort??""} onChange={e=>set({...o,effort:e.target.value||undefined})}>
            <option value="">沿用原设置</option>
            {adapter.startsWith("glm")?<><option value="enabled">{adapter==="glm"?"深度思考":"自动思考"}</option>
              <option value="disabled">不思考</option></>:levels.map(k=><option key={k} value={k}>{effortNames[k]}</option>)}
          </select>
        </label>:numeric("temperature","随机性（Temperature）",0,2,"0 至 2，留空由服务决定")}
      </div>
      <div className="sm-checks">
        <label className="frame-setting"><input type="checkbox" checked={o.stream!==false}
          onChange={e=>set({...o,stream:e.target.checked})}/>流式显示回答</label>
        {vision?<label className="frame-setting"><input type="checkbox" checked={o.vision??(!official||!!adapter)}
          onChange={e=>set({...o,vision:e.target.checked})}/>允许发送图片</label>:<small>此预设仅支持文字</small>}
      </div>
      <small>历史轮数仅限制知识问答自动附带的对话。填 0 只问本轮，手动附上的资料仍会发送。{adapter?"在对话中单独选的思考模式优先。":"请按模型支持的能力设置，图片仍需手动添加或授权。"}</small>
      {!adapter&&<label>附加参数（可选）
        <textarea rows={2} spellCheck={false} value={extra} placeholder={'{"top_p":0.9}'} onChange={e=>change(e.target.value)}/>
        <small>允许 top_p（大于 0 且 ≤ 1）、seed（32 位整数）、frequency_penalty 和 presence_penalty（−2 至 2）。</small>
      </label>}
      <button type="button" onClick={()=>{set({});change("");}}>恢复默认参数</button>
    </fieldset>
  </details>;
}
