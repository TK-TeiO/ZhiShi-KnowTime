import {customLabel,customService,isCustom,officialProfile,supportsImage,type CustomId} from "./customServices.ts";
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
export type ModelId = typeof chatProviders[number] | CustomId;
export type LearningTask = "notes" | "cards" | "assessment";
export type NoteRoute = "default" | "follow" | ModelId;
export type Assignments = {
  ai?: ModelId;
  pet?: "default" | ModelId;
  framesByModel?: Record<string,boolean>;
  sharedApiFrames?: boolean;
  sharedDeepseekFrames?: boolean;
} & Partial<Record<LearningTask, NoteRoute>>;
export type ModelChoice = { provider: string; apiModel?: string };
export type ChatSettings = ServiceConfig & {
  // provider / model 保留固定选择，与最近使用的模型分开存储。
  newChatMode?: "recent" | "fixed" | "default";
  lastChatModel?: ModelChoice;
  aiRoutes?: Assignments;
};

export function freshRouting(): Pick<ChatSettings, "newChatMode" | "aiRoutes"> {
  return {newChatMode:"default",aiRoutes:{
    pet:"default",notes:"default",cards:"default",assessment:"default",
  }};
}

export function defaultAI(d:ChatSettings):ServiceConfig {
  const id = d.aiRoutes?.ai;
  return {provider:id && (isCustom(id)||chatProviders.includes(id)) ? id : "none",endpoint:d.endpoint,model:d.model};
}

export function learningService(d:ChatSettings,current:ServiceConfig,choice:NoteRoute):ServiceConfig {
  if(choice==="follow") return current;
  if(choice==="default") return defaultAI(d);
  return {provider:isCustom(choice)||chatProviders.includes(choice)?choice:"none",model:d.model,endpoint:d.endpoint};
}

export function assignedPet(d:ChatSettings, saved:ServiceConfig):ServiceConfig {
  // An old private pet connection is not consent to use another account.
  const target=d.aiRoutes?.pet??(saved.provider==="codex"?"codex":"none");
  const id=target==="default" ? defaultAI(d).provider : target;
  const provider=isCustom(id)||chatProviders.some(p=>p===id) ? id : "none";
  const previous=provider==="api"?d.aiRoutes?.sharedApiFrames:provider==="deepseek"?d.aiRoutes?.sharedDeepseekFrames:false;
  const frames=!textOnly(provider)&&(d.aiRoutes?.framesByModel?.[provider]??previous)===true;
  return {provider,model:d.model,endpoint:d.endpoint,petCodex:saved.petCodex,
    apiFrames:frames,deepseekFrames:frames};
}

// 只记住模型标识。请求地址和凭据始终取自当前配置。
export function modelChoice({
  provider,
  model,
}: Pick<ServiceConfig, "provider" | "model">): ModelChoice {
  return provider === "api" ? { provider, apiModel: model } : { provider };
}

export function newChatService(d: ChatSettings): ServiceConfig {
  if (d.newChatMode==="default") return defaultAI(d);
  if (d.newChatMode==="recent" && !d.lastChatModel && d.aiRoutes) return defaultAI(d);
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
    lastChatModel: lastChatModel ?? (d.aiRoutes ? undefined : modelChoice(d)),
  };
}
export const defaultService = (): ServiceConfig => ({
  provider: "codex",
  endpoint: "https://api.openai.com/v1/chat/completions",
  model: "gpt-4.1-mini",
});
export const chatProviders = ["codex", "deepseek", "kimi", "glm", "glm-vision", "openrouter", "api"] as const;
export const chatOnly = (id: string) => id === "kimi" || id === "glm" || id === "glm-vision" || id === "openrouter";
export function textOnly(id:string){
  const p=officialProfile(id)??customService(id,"chat");
  return p ? !supportsImage(p) : false;
}
export const credentialTab = (id: string) => id === "glm-vision" ? "glm" : id;
export const serviceName = (id: string, d: ServiceConfig) =>
  isCustom(id) ? (customService(id,"chat") ? customLabel(customService(id,"chat")!) : "服务不可用") :
  officialProfile(id)?.label || (id === "none" ? "未选择模型" : id === "codex" ? "Codex CLI" : id === "deepseek" ? "DeepSeek · Flash"
    : id === "kimi" ? "Kimi · K3.2 Flash"
    : id === "glm" ? "GLM-4.7-Flash · 文字"
    : id === "glm-vision" ? "GLM-4.6V-Flash · 看图"
    : id === "openrouter" ? "GLM-5.3 · 免费"
    : id === "api" ? d.model.trim() || "自定义 API" : "未识别的服务");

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
  return d.provider === "codex" || (!textOnly(d.provider)&&d.apiFrames===true);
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
    ...(isCustom(d.provider) ? {profileRev:customService(d.provider,"chat")?.rev??""}:{}),
    ...(scope === "pet" && d.provider === "codex" && d.petCodex
      ? { petCodex: { model: d.petCodex.model, effort: d.petCodex.effort } }
      : {}),
  };
}
