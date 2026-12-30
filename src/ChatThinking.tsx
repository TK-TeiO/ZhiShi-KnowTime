import { useEffect, useId, useRef, useState, type MouseEvent, type RefObject } from "react";
import { Brain, Check, RefreshCw } from "lucide-react";
import { chatEffort, kimiLevel, kimiLevels, openrouterLevel, openrouterLevels, type ChatCodex } from "./conversations";
import { effortNames } from "./serviceConfig";
import { chooseCodex, cleanChatCodex, codexLabel, glmMode, modelThinking, routerLabels, type CodexCatalog } from "./chatReasoning";
import { call, native } from "./model";
import type { Chats } from "./useChats";

type Props = { chats: Chats; input: RefObject<HTMLTextAreaElement | null> };
const levels = [
  ["low", "低", "适合日常提问和演示"],
  ["high", "高", "适合复杂计算和推导"],
  ["max", "最高", "适合难题，可能用时更久、消耗更多额度"],
] as const;

function DeepSeekThinking({ chats, input }: Props) {
  const name = useId();
  const { current, draft, edit } = chats;
  const enabled = !draft.skipThinking;
  const selected = chatEffort(modelThinking("deepseek",current).deepseek);
  const keepSelection = (event: MouseEvent) => {
    if (event.button === 0 && document.activeElement === input.current) event.preventDefault();
  };
  return <>
    <button type="button" className="deep-thinking" role="switch" aria-checked={enabled}
      title={enabled ? "仅这一问关闭思考，成功后自动恢复" : "重新开启深度思考"}
      onMouseDown={keepSelection} onClick={() => edit({ skipThinking: enabled })}>
      <Brain aria-hidden="true" />深度思考<span aria-hidden="true" />
    </button>
    {enabled ? (
      <div className="chat-effort" role="radiogroup" aria-label="DeepSeek 思考强度">
        {levels.map(([value, label, hint]) => (
          <label key={value} title={hint}>
            <input type="radio" name={name} value={value} aria-label={label + "强度思考"}
              checked={selected.deepseekEffort === value} onMouseDown={keepSelection}
              onChange={() => chats.changeThread(current.id, { deepseekEffort: value })} />
            <span><Check aria-hidden="true" />{label}</span>
          </label>
        ))}
      </div>
    ) : <strong role="status">仅本次不思考，答完恢复{selected.label}思考</strong>}
  </>;
}

function KimiThinking({ chats }: Props) {
  const { current } = chats;
  return <label className="codex-option" title="Kimi K3.2 Flash 始终开启思考。高档适合难题，通常需要更多时间和额度。">
    Kimi 思考
    <select aria-label="Kimi 思考强度" value={modelThinking("kimi",current).kimi}
      onChange={e => chats.changeThread(current.id, { kimiEffort: kimiLevel(e.target.value) })}>
      {kimiLevels.map(level => <option key={level} value={level}>{effortNames[level]}</option>)}
    </select>
  </label>;
}

function GlmThinking({ chats, input }: Props) {
  const vision = chats.service.provider === "glm-vision";
  const key = glmMode(vision);
  const enabled = modelThinking(chats.service.provider,chats.current).glm;
  return <button type="button" className="deep-thinking" role="switch" aria-checked={enabled}
    title={vision ? "开启时由视觉模型按题目判断是否思考，选择记在当前对话" : "仅改变当前对话中 GLM-4.7-Flash 的思考模式"}
    onMouseDown={e => { if (e.button === 0 && document.activeElement === input.current) e.preventDefault(); }}
    onClick={() => chats.changeThread(chats.current.id, { [key]: !enabled })}>
    <Brain aria-hidden="true" />{vision ? "自动思考" : "深度思考"}<span aria-hidden="true" />
  </button>;
}

function OpenRouterThinking({ chats }: Props) {
  const { current } = chats;
  return <label className="codex-option" title="OpenRouter · GLM-5.3 免费线路始终思考，默认最高。只接收文字。">
    GLM-5.3 思考
    <select aria-label="GLM-5.3 思考强度" value={modelThinking("openrouter",current).openrouter}
      onChange={e => chats.changeThread(current.id, { openrouterEffort: openrouterLevel(e.target.value) })}>
      {openrouterLevels.map(level => <option key={level} value={level}>{routerLabels[level]}</option>)}
    </select>
  </label>;
}

function CodexThinking({ chats, input }: Props) {
  const [list, setList] = useState<CodexCatalog>();
  const [refresh, setRefresh] = useState(0);
  const restore = useRef(false);
  const saved = cleanChatCodex(chats.current.chatCodex);
  useEffect(() => {
    let current = true;
    void call<CodexCatalog>("chat_codex_models", { refresh: refresh > 0 })
      .catch(() => ({ models: [] }))
      .then(result => { if (current) setList(result); });
    return () => { current = false; };
  }, [refresh]);

  const models = list?.models ?? [];
  const model = models.find(m => m.id === (saved?.model ?? list?.active));
  const changed = !!list && !!saved && (!model ||
    (model.efforts.length ? !model.efforts.includes(saved.effort) : !!saved.effort));
  const level = list?.configured ?? model?.suggested;
  const trackMouse = () => { restore.current = document.activeElement === input.current; };
  function save(chatCodex?: ChatCodex) {
    chats.changeThread(chats.current.id, { chatCodex });
    if (restore.current) input.current?.focus({ preventScroll: true });
    restore.current = false;
  }
  return <>
    <label className="codex-option">模型
      <select aria-label="Codex 模型" title="跟随 CLI 或为当前对话指定模型" value={saved?.model ?? ""}
        disabled={!list || (!models.length && !saved)} onMouseDown={trackMouse}
        onChange={e => {
          const next = models.find(m => m.id === e.target.value);
          save(next ? chooseCodex(next) : undefined);
        }}>
        <option value="">{!list ? "读取中…" : list.active ? "CLI 默认 · " + list.active : "CLI 默认"}</option>
        {saved && !model && <option disabled value={saved.model}>{saved.model}</option>}
        {models.map(m => <option key={m.id} value={m.id}>{m.id}</option>)}
      </select>
    </label>
    {!!model?.efforts.length && <label className="codex-option">推理强度
      <select aria-label="Codex 推理强度" value={saved?.effort ?? ""}
        title="指定推理强度会将当前模型和档位一起记在本对话" onMouseDown={trackMouse}
        onChange={e => save(chooseCodex(model, e.target.value))}>
        {!saved && <option value="">{level ? "默认 · " + codexLabel(level) : "CLI 默认"}</option>}
        {changed && <option disabled value={saved?.effort}>原档位不可用</option>}
        {model.efforts.map(e => <option key={e} value={e}>
          {codexLabel(e) === e ? e : codexLabel(e) + " · " + e}
        </option>)}
      </select>
    </label>}
    <button type="button" className="codex-refresh" disabled={!list} aria-label="刷新 Codex 模型"
      title="重新读取本机 Codex 可用模型和推理强度" onClick={() => { setList(undefined); setRefresh(n => n + 1); }}>
      <RefreshCw aria-hidden="true" />
    </button>
    {changed ? <strong role="status">原选择已不可用，请重选或切回 CLI 默认</strong>
      : list && !models.length ? <small role="status">暂未读到模型，使用 CLI 默认</small>
      : list && !model ? <small>{list.cached ? "本机缓存 · " : ""}选好模型后可调推理</small>
      : model && !model.efforts.length ? <small>此模型未提供推理档位</small>
      : list?.cached ? <small>本机缓存</small> : null}
  </>;
}

export function ChatThinking(props: Props) {
  switch (props.chats.service.provider) {
    case "deepseek": return <DeepSeekThinking {...props} />;
    case "kimi": return <KimiThinking {...props} />;
    case "glm":
    case "glm-vision": return <GlmThinking {...props} />;
    case "openrouter": return <OpenRouterThinking {...props} />;
    case "codex": return native ? <CodexThinking {...props} /> : null;
    default: return null;
  }
}
