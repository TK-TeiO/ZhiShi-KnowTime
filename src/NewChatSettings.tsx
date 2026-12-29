import { MessageSquarePlus } from "lucide-react";
import {
  newChatService,
  serviceName,
  type ChatSettings,
} from "./serviceConfig";

const modes = [
  ["recent", "记住上次使用的模型", "沿用最近手动选择或提问时用的模型。"],
  ["fixed", "始终使用指定模型", "新对话都用它，聊天时仍可单独切换。"],
] as const;

type Props = {
  config: ChatSettings;
  disabled: boolean;
  patch: (change: Partial<ChatSettings>) => void;
  showTab: (provider: string) => void;
};

export function NewChatSettings({ config, disabled, patch, showTab }: Props) {
  const next = newChatService(config);
  const name = serviceName(next.provider, next);
  const mode = config.newChatMode ?? "recent";
  return (
    <section className="new-chat-model" aria-label="新对话模型">
      <div className="ai-heading">
        <MessageSquarePlus />
        <h2>新对话模型</h2>
        <span role="status" title={name}>
          下次使用 · {name}
        </span>
      </div>
      <p>历史对话各自保留模型。仅查看旧对话不会改变这里的选择。</p>
      <div
        className="model-modes"
        role="radiogroup"
        aria-label="新对话使用的模型"
      >
        {modes.map(([value, title, hint]) => (
          <label key={value}>
            <input
              type="radio"
              name="new-chat-mode"
              aria-label={title}
              value={value}
              checked={mode === value}
              disabled={disabled}
              onChange={() => {
                patch({ newChatMode: value });
                showTab(
                  newChatService({ ...config, newChatMode: value }).provider,
                );
              }}
            />
            <span>
              {title}
              <small>{hint}</small>
            </span>
          </label>
        ))}
      </div>
      {mode === "fixed" && (
        <label className="model-fixed">
          固定模型
          <select
            value={config.provider}
            disabled={disabled}
            onChange={(e) => {
              const provider = e.target.value;
              patch({ provider });
              showTab(provider);
            }}
          >
            <option value="codex">{serviceName("codex", config)}</option>
            <option value="deepseek">{serviceName("deepseek", config)}</option>
            <option value="kimi">{serviceName("kimi", config)}</option>
            <option value="api">
              自定义 API{config.model.trim() ? " · " + config.model.trim() : ""}
            </option>
          </select>
        </label>
      )}
    </section>
  );
}
