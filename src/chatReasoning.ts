import { chatEffort, kimiLevel, openrouterLevel, type ChatCodex, type Thread } from "./conversations.ts";
import { effortNames } from "./serviceConfig.ts";

export type CodexModel = { id: string; efforts: string[]; suggested?: string | null };
export type CodexCatalog = {
  models: CodexModel[];
  active?: string | null;
  configured?: string | null;
  cached?: boolean;
};

export function cleanChatCodex(value?: ChatCodex): ChatCodex | undefined {
  if (typeof value?.model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(value.model)
      || typeof value.effort !== "string" || !/^(?:[a-z][a-z0-9_-]{0,31})?$/.test(value.effort)) return;
  return { model: value.model, effort: value.effort };
}

export function codexLabel(effort: string) {
  return Object.hasOwn(effortNames, effort) ? effortNames[effort] : effort;
}

// Switching models starts at the new model's own recommendation.
export function chooseCodex(model: CodexModel, effort?: string | null): ChatCodex {
  const allowed = (level?: string | null) => level && model.efforts.includes(level) ? level : undefined;
  return { model: model.id, effort: allowed(effort) ?? allowed(model.suggested) ?? model.efforts[0] ?? "" };
}

export const glmMode = (vision: boolean) => vision ? "glmVisionThinking" : "glmThinking";
export const routerLabels = { low: "低", high: "高", max: "最高" };

export function chatReasoning(provider: string, thread: Thread, skip: boolean, independent: boolean) {
  if (!independent && (provider === "glm" || provider === "glm-vision")) {
    const vision = provider === "glm-vision";
    const glmThinking = thread[glmMode(vision)] !== false;
    return { args: { glmThinking }, suffix: !glmThinking ? " · 不思考" : vision ? " · 自动思考" : " · 深度思考" };
  }
  if (!independent && provider === "openrouter") {
    const openrouterEffort = openrouterLevel(thread.openrouterEffort) ?? "max";
    return { args: { openrouterEffort }, suffix: " · " + routerLabels[openrouterEffort] + "强度" };
  }
  if (!independent && provider === "kimi") {
    const kimiEffort = kimiLevel(thread.kimiEffort) ?? "low";
    return { args: { kimiEffort }, suffix: " · " + effortNames[kimiEffort] + "强度" };
  }
  if (!independent && provider === "deepseek") {
    const { deepseekEffort, label } = chatEffort(thread.deepseekEffort, skip);
    return { args: { deepseekEffort }, suffix: " · " + label };
  }
  if (!independent && provider === "codex") {
    const chatCodex = cleanChatCodex(thread.chatCodex);
    if (chatCodex) {
      const { model, effort } = chatCodex;
      return { args: { chatCodex }, suffix: " · " + model + (effort ? " · " + codexLabel(effort) : "") };
    }
  }
  return { args: {}, suffix: "" };
}
