// 学习库只保存服务偏好。密钥由各自的会话或 Windows 凭据文件提供。
export type ServiceScope = "chat" | "pet";
export type ServiceConfig = {
  provider: string;
  endpoint: string;
  model: string;
  apiFrames?: boolean;
  deepseekFrames?: boolean;
};
// 问答按会话记住选择。接口地址只读当前设置，密钥不会进入对话。
export function threadService(
  defaults: ServiceConfig,
  thread: { provider?: string; apiModel?: string },
): ServiceConfig {
  return {
    provider: thread.provider ?? defaults.provider,
    endpoint: defaults.endpoint,
    model: thread.apiModel ?? defaults.model,
  };
}
export const defaultService = (): ServiceConfig => ({
  provider: "codex",
  endpoint: "https://api.openai.com/v1/chat/completions",
  model: "gpt-4.1-mini",
});
export const serviceName = (id: string, d: ServiceConfig) =>
  id === "codex" ? "Codex CLI" : id === "deepseek" ? "DeepSeek · Flash"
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
  };
}
