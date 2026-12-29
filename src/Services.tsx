import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Settings, X, MessagesSquare, PawPrint } from "lucide-react";
import { call, native } from "./model";
import {
  chatOnly,
  chatProviders,
  credentialTab,
  customReady,
  serviceName as name,
  newChatService,
  effortNames,
  petEfforts,
  type PetModel,
  petFrames,
  type ChatSettings,
  type ServiceScope,
} from "./serviceConfig";
import { NewChatSettings } from "./NewChatSettings";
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
const labels = { codex: "本机 Codex", deepseek: "DeepSeek 官方", kimi: "Kimi 官方", glm: "智谱 GLM", openrouter: "OpenRouter", api: "自定义 API" };
const options = Object.keys(labels) as (keyof typeof labels)[];
type Official = Exclude<keyof typeof labels, "api" | "codex">;
const isOfficial = (id: string): id is Official =>
  id !== "codex" && id !== "api" && Object.hasOwn(labels, id);
type Props = {
  d: ChatSettings;
  scope?: ServiceScope;
  busy: boolean;
  patch: (u: Partial<ChatSettings>) => void;
  token: string;
  setToken: (value: string) => void;
  clearError: () => void;
  settings?: boolean;
  petModels?: PetModel[];
};
export function Services({
  d,
  busy,
  patch,
  token,
  setToken,
  clearError,
  scope = "chat",
  settings = false,
  petModels = [],
}: Props) {
  const [login, setLogin] = useState<Login>(native ? "checking" : "missing");
  const [keys, setKeys] = useState<Partial<Record<Official, boolean>>>({});
  const [configuring, setConfiguring] = useState(false);
  const [open, setOpen] = useState(false),
    [tab, setTab] = useState(() =>
      settings && scope === "chat" ? newChatService(d).provider : d.provider,
    );
  const [testing, test] = useState(false),
    [result, report] = useState("");
  const box = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const pet = scope === "pet";
  const providers = options.filter(p => !pet || !chatOnly(p));
  const choice = pet ? d.petCodex : undefined;
  const efforts = choice ? petEfforts(petModels, choice.model) : [];
  const locked = busy || testing;
  const ready = chatProviders.filter((p) => {
    if (pet && chatOnly(p)) return false;
    const key = credentialTab(p);
    return key === "codex" ? login === "ready" : isOfficial(key) ? keys[key] : customReady(d, token);
  });
  const active = credentialTab(settings && pet ? d.provider : tab);
  function availability(provider: Official, saved: boolean) {
    setKeys(previous => ({ ...previous, [provider]: saved }));
  }
  async function refresh() {
    if (!native) return;
    setLogin("checking");
    setLogin(await call<Login>("codex_status").catch(() => "unknown" as const));
  }
  function refreshKey() {
    if (!native) return;
    for (const provider of providers.filter(isOfficial)) {
      void call<boolean>("provider_status", { scope, provider })
        .then(ok => availability(provider, ok)).catch(() => availability(provider, false));
    }
  }
  useEffect(() => {
    void refresh();
    refreshKey();
  }, []);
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
    if (busy) setOpen(false);
  }, [busy]);
  function choose(provider: string) {
    if (locked) return;
    if (!settings || provider !== d.provider) {
      clearError();
      patch({ provider });
    }
    setOpen(false);
    trigger.current?.focus();
  }
  function configure() {
    setOpen(false);
    setConfiguring(true);
    setTab(d.provider);
    report("");
    dialog.current?.showModal();
  }
  async function probe() {
    test(true);
    report("");
    try {
      await call("test_codex", choice ? { petCodex: choice } : {});
      report("连接成功，已收到 Codex 回答。");
      setLogin("ready");
      clearError();
    } catch (e) {
      report(String(e));
    } finally {
      test(false);
    }
  }
  function prefs() {
    return (
      <>
        <div className={"row tabs" + (pet ? "" : " chat-service-tabs")}>
          {providers.map(p => (
            <button
              key={p}
              className={active === p ? "on" : ""}
              aria-pressed={active === p}
              disabled={locked}
              onClick={() => {
                report("");
                if (settings && pet) choose(p);
                else setTab(p);
              }}
            >
              {labels[p]}
            </button>
          ))}
        </div>
        {isOfficial(active) && (!pet || !chatOnly(active)) ? (
          <OfficialSettings key={active} provider={active} scope={scope} busy={locked}
            onSaved={available => availability(active, available)} />
        ) : active === "codex" ? (
          <>
            <div className="configLine">
              <b>Codex CLI</b>
              <small role="status">{loginText[login]}</small>
            </div>
            {choice && (
              <>
                <div className="pet-model-fields">
                  <label>
                    桌宠模型
                    <select disabled={locked} value={choice.model}
                      onChange={e => {
                        const model = e.target.value;
                        const allowed = petEfforts(petModels, model);
                        const effort = allowed.includes(choice.effort) ? choice.effort : "";
                        patch({ petCodex: { model, effort } });
                        report("");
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
                        report("");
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
              </>
            )}
            <p>
              使用本机 Codex
              的登录和额度。两处都选 Codex 时共用本机登录。测试仅发送一个简短问题，不附带聊天、截图或学习记录。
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
          </>
        ) : (
          <>
            <label>
              Chat Completions 完整地址
              <input
                disabled={locked}
                value={d.endpoint}
                onChange={(e) => {
                  setToken("");
                  patch({ endpoint: e.target.value.trim() });
                }}
              />
            </label>
            <label>
              {settings ? "模型名称" : "模型名称（仅当前对话）"}
              <input
                disabled={locked}
                value={d.model}
                onChange={(e) => patch({ model: e.target.value })}
              />
            </label>
            <label>
              {pet ? "桌宠密钥" : "知识问答密钥"}（仅本次运行有效）
              <input
                disabled={locked}
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
            <small>
              远程接口需 HTTPS
              地址、模型名和本次运行的密钥。本机接口可以不填密钥。请勿把密钥写进地址。
            </small>
          </>
        )}
      </>
    );
  }
  if (settings)
    return (
      <>
        {!pet && (
          <NewChatSettings
            config={d}
            disabled={locked}
            patch={patch}
            showTab={(id) => {
              report("");
              setTab(id);
            }}
          />
        )}
        <section id={pet ? "pet-service" : "chat-service"} className="ai-service">
          <div className="ai-heading">
            {pet ? <PawPrint /> : <MessagesSquare />}
            <h2>{pet ? "桌宠服务" : "知识问答服务"}</h2>
            {pet && <span title={name(active, d)}>{name(active, d)}</span>}
          </div>
          <p>
            {pet ? busy
              ? "正在使用这套服务。请先停止实时陪伴，再更换服务或密钥。"
              : "用于实时陪伴的语音对话和手动提问。密钥独立，切换造型不会改变服务。"
              : "在这里管理登录、接口和密钥。切换下方标签只查看配置，不会切换模型。"}
          </p>
          {prefs()}
          {pet && (active === "api" || active === "deepseek") && (
            <label className="frame-setting">
              <input type="checkbox" disabled={locked} checked={petFrames(d)}
                onChange={e => patch(active === "api" ? {apiFrames:e.target.checked} : {deepseekFrames:e.target.checked})} />
              <span>发送画面拼图
                <small>需要模型支持图片。关闭后只传提问和相关文字，画面仍可在本机回放。</small>
              </span>
            </label>
          )}
        </section>
      </>
    );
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
                知识问答服务配置
              </h2>
              <button
                aria-label="关闭配置"
                onClick={() => dialog.current?.close()}
              >
                <X />
              </button>
            </header>
            {configuring && prefs()}
            <footer>
              <small>{active === "api" ? "接口地址和密钥由知识问答共用，模型名称按对话保存。" : "切换配置页不会改变当前问答服务。"}</small>
              <button onClick={() => dialog.current?.close()}>完成</button>
            </footer>
          </div>
        </div>
      </dialog>
    </>
  );
}
