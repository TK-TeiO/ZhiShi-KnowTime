import type { ChatBook } from "./conversations";

// 学习库只保存服务偏好。密钥由各自的会话或 Windows 凭据文件提供。
export type ServiceScope = "chat" | "pet";
export type PetModel = { id: string; efforts: string[] };
export type PetCodex = { model: string; effort: string };
export const effortNames: Record<string, string> = {
  minimal: "最低", low: "低", medium: "中", high: "高",
  xhigh: "很高", max: "最大", ultra: "超高", persistent: "持续", none: "无",
};

export function petChoice(models: PetModel[], saved?: PetCodex): PetCodex {
  // Respect explicit choices, including an empty override for CLI defaults.
  if (saved) return saved;
  const quick = models.find(m => m.id === "gpt-6.2-sol" && m.efforts.includes("low"));
  return { model: quick?.id ?? "", effort: quick ? "low" : "" };
}

export function petEfforts(models: PetModel[], id: string) {
  return models.find(m => m.id === id)?.efforts ?? ["low", "medium", "high", "xhigh"];
}

export type ServiceConfig = {
  provider: string;
  endpoint: string;
  model: string;
  apiFrames?: boolean;
  deepseekFrames?: boolean;
  petCodex?: PetCodex;
};
export type ModelChoice = { provider: string; apiModel?: string };
export type ChatSettings = ServiceConfig & {
  // provider / model 保留固定选择，与最近使用的模型分开存储。
  newChatMode?: "recent" | "fixed";
  lastChatModel?: ModelChoice;
};

// 只记住模型标识。请求地址和凭据始终取自当前配置。
export function modelChoice({
  provider,
  model,
}: Pick<ServiceConfig, "provider" | "model">): ModelChoice {
  return provider === "api" ? { provider, apiModel: model } : { provider };
}

export function newChatService(d: ChatSettings): ServiceConfig {
  const last = d.newChatMode === "fixed" ? undefined : d.lastChatModel;
  return {
    provider: last?.provider ?? d.provider,
    endpoint: d.endpoint,
    model: last?.apiModel ?? d.model,
  };
}

export function threadService(
  d: ChatSettings,
  thread: Partial<ModelChoice>,
): ServiceConfig {
  const base = thread.provider ? d : newChatService(d);
  return {
    provider: thread.provider ?? base.provider,
    endpoint: d.endpoint,
    model: thread.apiModel ?? base.model,
  };
}

// 旧版没有单独记上次选择。只在升级时按用户发问时间推断，
// 避免重命名、浏览历史或较晚完成的回答改变下一次选择。
export function initChatPreferences(d: ChatSettings, book: ChatBook) {
  let lastChatModel = d.lastChatModel;
  let latest = 0;
  const threads = book.threads.map((thread) => {
    if (!thread.messages.length && !thread.provider) return thread;
    const provider = thread.provider ?? d.provider;
    const choice = modelChoice({ provider, model: thread.apiModel ?? d.model });
    if (!d.newChatMode && !d.lastChatModel && thread.provider) {
      let time = 0;
      for (const message of thread.messages) {
        if (message.role === "user") time = Math.max(time, message.at ?? 0);
      }
      if (time > latest || (!latest && book.selected === thread.id)) {
        latest = time;
        lastChatModel = choice;
      }
    }
    return { ...thread, ...choice };
  });
  return {
    chat: { ...book, threads },
    newChatMode: d.newChatMode ?? "recent",
    lastChatModel: lastChatModel ?? modelChoice(d),
  };
}
export const defaultService = (): ServiceConfig => ({
  provider: "codex",
  endpoint: "https://api.openai.com/v1/chat/completions",
  model: "gpt-4.1-mini",
});
export const chatProviders = ["codex", "deepseek", "kimi", "glm", "glm-vision", "openrouter", "api"] as const;
export const chatOnly = (id: string) => id === "kimi" || id === "glm" || id === "glm-vision" || id === "openrouter";
export const textOnly = (id: string) => id === "glm" || id === "openrouter";
export const credentialTab = (id: string) => id === "glm-vision" ? "glm" : id;
export const serviceName = (id: string, d: ServiceConfig) =>
  id === "codex" ? "Codex CLI" : id === "deepseek" ? "DeepSeek · Flash"
    : id === "kimi" ? "Kimi · K3.2 Flash"
    : id === "glm" ? "GLM-4.7-Flash · 文字"
    : id === "glm-vision" ? "GLM-4.6V-Flash · 看图"
    : id === "openrouter" ? "GLM-5.3 · 免费"
    : id === "api" ? d.model.trim() || "自定义 API" : "未识别的服务";

export function customReady(d: ServiceConfig, key: string) {
  try {
    const u = new URL(d.endpoint);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    return !u.username && !u.password && !!d.model.trim() &&
      ((u.protocol === "https:" && !!key.trim()) ||
        (local && ["http:", "https:"].includes(u.protocol)));
  } catch {
    return false;
  }
}

export function petFrames(d: ServiceConfig) {
  if (d.provider === "api") return d.apiFrames !== false;
  if (d.provider === "deepseek") return d.deepseekFrames === true;
  return d.provider === "codex";
}

// 仅允许所选服务的字段进入 IPC，避免把其他服务的地址或密钥一起发出。
export function serviceArgs(scope: ServiceScope, d: ServiceConfig, key: string) {
  const api = d.provider === "api";
  return {
    scope,
    provider: d.provider,
    endpoint: api ? d.endpoint.trim() : "",
    model: api ? d.model.trim() : "",
    key: api ? key.trim() : "",
    ...(scope === "pet" && d.provider === "codex" && d.petCodex
      ? { petCodex: { model: d.petCodex.model, effort: d.petCodex.effort } }
      : {}),
  };
}
