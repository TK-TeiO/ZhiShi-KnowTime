import {getServices,subscribeServices} from "./customServices";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Check, ChevronDown, Settings, X } from "lucide-react";
import { call, native } from "./model";
import {
  chatProviders, credentialTab, customReady, serviceName as name,
  effortNames, petEfforts, type PetModel, type ChatSettings, type ModelId,
} from "./serviceConfig";
import { OfficialSettings } from "./SettingsPanels";
import "./services.css";

type Login = "checking" | "ready" | "missing" | "signed_out" | "unknown";
const loginText: Record<Login, string> = {
  checking: "正在检查本机登录…",
  ready: "已登录",
  missing: "未找到 Codex CLI",
  signed_out: "尚未登录，请在终端运行 codex login。",
  unknown: "无法确认登录状态，请重新检查。",
};
export const labels = { codex: "本机 Codex", deepseek: "DeepSeek 官方", kimi: "Kimi 官方", glm: "智谱 GLM", openrouter: "OpenRouter", api: "自定义 API" };
export const options = Object.keys(labels) as (keyof typeof labels)[];
type Official = Exclude<keyof typeof labels, "api" | "codex">;
const isOfficial = (id: string): id is Official =>
  id !== "codex" && id !== "api" && Object.hasOwn(labels, id);

export type AccountProps = {
  d: ChatSettings;
  busy: boolean;
  patch: (u: Partial<ChatSettings>) => void;
  token: string;
  setToken: (value: string) => void;
  clearError: () => void;
};

export function useConnections(d:ChatSettings, token:string) {
  const [login,setLogin]=useState<Login>(native?"checking":"missing");
  const [keys,setKeys]=useState<Record<string,boolean>>({});
  const [checked,setChecked]=useState(false);
  const round=useRef(0);
  async function refresh() {
    const id=++round.current;
    if (!native) {setChecked(true);return;}
    const checks=options.filter(isOfficial);
    const [next,items]=await Promise.all([
      call<Login>("codex_status").catch(()=>"unknown" as const),
      Promise.all(checks.map(async provider=>{
        const ok=await call<boolean>("provider_status",{scope:"chat",provider}).catch(()=>false);
        return [provider,ok] as const;
      })),
    ]);
    if(id!==round.current)return;
    setLogin(next);
    setKeys(Object.fromEntries(items));
    setChecked(true);
  }
  useEffect(()=>{void refresh();return ()=>{++round.current;};},[]);
  const profiles=useSyncExternalStore(subscribeServices,getServices);
  const ready:ModelId[]=chatProviders.filter(p=>p==="codex"?login==="ready":
    p==="api"?customReady(d,token):keys[credentialTab(p)]);
  ready.push(...profiles.filter(p=>p.kind==="chat"&&(!p.official||keys[credentialTab(p.official)])).map(p=>p.id));
  return {ready,keys,login,refresh,checked,profiles};
}

export function PetCodexOptions({d,petModels,patch,locked}:{
  d:ChatSettings;petModels:PetModel[];patch:AccountProps["patch"];locked:boolean;
}) {
  const choice=d.petCodex;
  if(!choice)return null;
  const efforts=petEfforts(petModels,choice.model);
  return <>
    <div className="pet-model-fields">
      <label>
        桌宠模型
        <select disabled={locked} value={choice.model}
          onChange={e => {
            const model = e.target.value;
            const allowed = petEfforts(petModels, model);
            const effort = allowed.includes(choice.effort) ? choice.effort : "";
            patch({ petCodex: { model, effort } });
          }}>
          <option value="">CLI 默认模型</option>
          {choice.model && !petModels.some(m => m.id === choice.model) &&
            <option value={choice.model}>{choice.model}（已保存）</option>}
          {petModels.map(({ id }) =>
            <option key={id} value={id}>{id}</option>)}
        </select>
      </label>
      <label>
        思考强度
        <select disabled={locked} value={choice.effort}
          onChange={e => {
            patch({ petCodex: { ...choice, effort: e.target.value } });
          }}>
          <option value="">模型默认</option>
          {choice.effort && !efforts.includes(choice.effort) &&
            <option value={choice.effort}>{choice.effort}（已保存）</option>}
          {efforts.map(id => <option key={id} value={id}>
            {effortNames[id]} · {id}
          </option>)}
        </select>
      </label>
    </div>
    <p>
      {petModels.length
        ? "列出本机 Codex 缓存中支持图片的模型。看屏幕建议先试低思考，复杂画面可调高。"
        : "暂未读到本机看图模型列表，请在 Codex 登录并刷新模型后重启知时。"}
      只影响桌宠，不改终端或知识问答。CLI 默认模型由独立会话决定。
    </p>
  </>;
}

export function AccountEditor({d,busy,patch,token,setToken,clearError,active,connections,changed}:AccountProps & {
  active:keyof typeof labels; connections:ReturnType<typeof useConnections>;
  changed:(available:boolean)=>void;
}) {
  const [testing,test]=useState(false),[result,report]=useState("");
  const {login,refresh}=connections;
  const locked=busy||testing;
  async function probe(){
    test(true);report("");
    try {
      await call("test_codex",{});
      report("连接成功，已收到 Codex 回答。");
      changed(true);
      clearError();
    } catch(e) {report(String(e));}
    finally {test(false);}
  }
  if(isOfficial(active))return <OfficialSettings provider={active} scope="chat" busy={locked} onSaved={changed}/>;
  if(active==="codex")return <>
    <div className="configLine">
      <b>Codex CLI</b>
      <small role="status">{loginText[login]}</small>
    </div>
    <p>
      使用本机 Codex
      的登录和额度。各功能共用本机登录。测试仅发送一个简短问题，不附带聊天、截图或学习记录。
    </p>
    <div className="row">
      <button
        disabled={locked || login === "checking" || !native}
        onClick={() => {
          void refresh();
          report("");
        }}
      >
        重新检查登录
      </button>
      <button
        className="primary"
        disabled={locked || login !== "ready"}
        onClick={probe}
      >
        {testing ? "测试中…" : "测试连接"}
      </button>
    </div>
    {result && (
      <p
        role="status"
        className={
          result.startsWith("连接成功") ? "settingOk" : "settingError"
        }
      >
        {result}
      </p>
    )}

  </>;
  return <CustomAccount {...{d,busy:locked,patch,token,setToken,clearError,changed}}/>;
}

// Keep edits local until the user saves a complete configuration. A key
// entered for one endpoint can never travel to another endpoint.
function CustomAccount({d,busy,patch,token,setToken,clearError,changed}:
  AccountProps & {changed:(ok:boolean)=>void}) {
  const [endpoint,address]=useState(d.endpoint);
  const [model,choose]=useState(d.model);
  const [input,enter]=useState("");
  const [status,report]=useState("");
  const [replaced,replace]=useState(false);
  const previous=!replaced && endpoint===d.endpoint ? token : "";
  const secret=input.trim()||previous;
  const valid=customReady({...d,endpoint,model},secret) && !/[?#]/.test(endpoint);
  return <form onSubmit={event=>{
    event.preventDefault();
    if(!valid||busy)return;
    patch({endpoint:endpoint.trim(),model:model.trim()});
    setToken(secret);
    enter("");replace(false);clearError();changed(true);
    report("配置已保存，尚未调用接口。");
  }}>
    <label>Chat Completions 完整地址
      <input disabled={busy} autoComplete="off" value={endpoint} onChange={e=>{
        address(e.target.value.trim());enter("");report("");replace(true);
      }}/>
    </label>
    <label>模型名称
      <input disabled={busy} value={model} onChange={e=>{choose(e.target.value);report("");}}/>
    </label>
    <label>接口密钥（仅本次运行有效）
      <input disabled={busy} type="password" autoComplete="new-password" value={input}
        placeholder={previous?"本次已填写，留空继续使用":"本机接口可留空"}
        onChange={e=>{enter(e.target.value);report("");}}/>
    </label>
    <small>远程接口需要 HTTPS 和密钥。本机可用 localhost 或 127.0.0.1。地址中请勿填写账号、密钥、查询参数或片段。</small>
    <div className="row">
      <button className="primary" disabled={busy||!valid}>保存接口</button>
      {token&&<button type="button" disabled={busy} onClick={()=>{
        setToken("");enter("");changed(false);report("已清除本次密钥。");
      }}>清除本次密钥</button>}
      {status&&<small role="status">{status}</small>}
    </div>
  </form>;
}

export function Services({d,busy:locked,clearError,patch,token,center}:AccountProps & {center:ReactNode}) {
  const [configuring,setConfiguring]=useState(false);
  const [open,setOpen]=useState(false);
  const box=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),dialog=useRef<HTMLDialogElement>(null);
  const {ready,login,refresh:refreshKey}=useConnections(d,token);
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    }
    function close(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  useEffect(() => {
    if (locked) setOpen(false);
  }, [locked]);

  function choose(provider:string){
    if(locked)return;
    clearError();
    patch({provider});
    setOpen(false);
    trigger.current?.focus();
  }
  function configure(){
    setOpen(false);
    setConfiguring(true);
    dialog.current?.showModal();
  }
  return (
    <>
      <div
        className="serviceControl"
        ref={box}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node))
            setOpen(false);
        }}
      >
        <button
          type="button"
          className="servicePick"
          title="切换当前对话的模型，对下一次发送生效"
          aria-label={"切换问答服务，当前为 " + name(d.provider, d)}
          disabled={locked}
          ref={trigger}
          aria-expanded={open}
          aria-controls={open ? "serviceOptions" : undefined}
          onClick={() => {
            setOpen(!open);
            if (!open) refreshKey();
          }}
        >
          <span>{name(d.provider, d)}</span>
          <ChevronDown />
        </button>
        <button
          className="serviceGear"
          type="button"
          title="配置问答服务"
          aria-label="配置问答服务"
          disabled={locked}
          onClick={configure}
        >
          <Settings />
        </button>
        {open && (
          <div id="serviceOptions" role="group" aria-label="已配置的问答服务">
            {ready.map((p) => (
              <button
                type="button"
                key={p}
                aria-pressed={d.provider === p}
                onClick={() => choose(p)}
              >
                <span>{name(p, d)}</span>
                {d.provider === p && <Check />}
              </button>
            ))}
            {!ready.length && (
              <small>
                {login === "checking"
                  ? "正在检查已配置的服务…"
                  : "暂无可用服务，请点击齿轮配置。"}
              </small>
            )}
          </div>
        )}
      </div>
      <dialog
        className="serviceDialog"
        ref={dialog}
        aria-label="配置问答服务"
        onClose={() => {
          setConfiguring(false);
          refreshKey();
        }}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <div className="review">
          <div>
            <header>
              <h2>
                <Settings />
                AI 服务中心
              </h2>
              <button
                aria-label="关闭配置"
                onClick={() => dialog.current?.close()}
              >
                <X />
              </button>
            </header>
            {configuring && <>
              {center}
              {d.provider==="api" && <details className="sc-thread-model">
                <summary>只改本次对话的模型</summary>
                <label>本次对话的自定义模型
                  <input value={d.model} disabled={locked} onChange={e=>patch({model:e.target.value})}/>
                </label>
              </details>}
            </>}
            <footer>
              <small>已开始的对话保留原有模型。</small>
              <button onClick={() => dialog.current?.close()}>完成</button>
            </footer>
          </div>
        </div>
      </dialog>
    </>
  );
}
