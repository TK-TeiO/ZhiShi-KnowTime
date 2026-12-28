import { call, native } from "./model";

type Snapshot = { revision: number; body: unknown };
// 浏览器只做单标签页预览。桌面端私有记录绝不回退到浏览器存储。
const previewKey = "zhishi-traits-preview-v1";
export async function loadTraits(): Promise<Snapshot> {
  const result: Snapshot = native
    ? await call("trait_load")
    : JSON.parse(
        sessionStorage.getItem(previewKey) || '{"revision":0,"body":null}',
      );
  if (
    !result ||
    !Number.isSafeInteger(result.revision) ||
    result.revision < 0 ||
    (result.body !== null &&
      (!result.body ||
        typeof result.body !== "object" ||
        Array.isArray(result.body)))
  )
    throw new Error("个人特征读取失败，已暂停记录。");
  return result;
}

export async function saveTraits(
  revision: number,
  body: unknown,
): Promise<number> {
  if (native) {
    const next = await call<number>("trait_save", { revision, body });
    if (next !== revision + 1) throw new Error("特征记录版本不一致。");
    return next;
  }
  const current = JSON.parse(
    sessionStorage.getItem(previewKey) || '{"revision":0}',
  );
  if (revision !== current.revision) throw new Error("特征记录已更新。");
  sessionStorage.setItem(
    previewKey,
    JSON.stringify({ revision: revision + 1, body }),
  );
  return revision + 1;
}
