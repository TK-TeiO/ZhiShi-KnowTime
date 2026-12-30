import { useEffect, useRef, useState } from "react";
import { checkBackupSize, previewBackup, restoreCopy } from "./libraryBackup";
import {
  Database,
  Download,
  FolderOpen,
  FolderInput,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import { call, native } from "./model";
import { ask } from "./PromptHost";
import type { ServiceScope } from "./serviceConfig";

const official = {
  deepseek: { name: "DeepSeek", model: "deepseek-flash", host: "api.deepseek.com" },
  kimi: { name: "Kimi", model: "kimi-k3.2-flash", host: "api.moonshot.cn" },
  glm: { name: "智谱", model: "GLM-4.7-Flash / GLM-4.6V-Flash", host: "open.bigmodel.cn" },
  openrouter: { name: "OpenRouter", model: "z-ai/glm-5.3:free", host: "openrouter.ai" },
};

export function OfficialSettings({
  provider,
  scope,
  busy,
  onSaved,
}: {
  provider: keyof typeof official;
  scope: ServiceScope;
  busy: boolean;
  onSaved: (available: boolean) => void;
}) {
  const { name, model, host } = official[provider];
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(native);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!native) return;
    call<boolean>("provider_status", { provider, scope })
      .then(setSaved)
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, []);
  async function verify() {
    if (busy || loading || (!value.trim() && !saved)) return;
    setLoading(true);
    setNotice("");
    setError("");
    const key = value.trim();
    try {
      await call("verify_provider", { provider, scope, key });
      setSaved(true);
      onSaved(true);
      setValue("");
      setNotice(
        key
          ? "验证通过，已在此 Windows 账户下加密保存。"
          : provider === "openrouter" ? "密钥验证通过，已查到免费型号。尚未发送问题。"
          : provider === "glm" ? "GLM-4.7-Flash 已回答测试，尚未测试看图。"
          : "密钥验证通过，模型在列表中。尚未发送问题。",
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  async function clear() {
    if (
      !(await ask({
        title: `清除共用账户的 ${name} 密钥？`,
        subject: name,
        icon: LockKeyhole,
        action: "清除密钥",
        danger: true,
        message: "该账户下的所有模型将暂时无法调用。"
          + "其他配置和学习记录会保留，服务商处的密钥仍然有效。",
      }))
    )
      return;
    setLoading(true);
    setNotice("");
    setError("");
    try {
      await call("remove_provider", { provider, scope });
      setSaved(false);
      onSaved(false);
      setValue("");
      setNotice("已清除本机密钥。");
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  if (!native) return <p>请在 Windows 桌面版中验证并保存 {name} 密钥。</p>;
  return (
    <div className="deepseekPrefs">
      <div className="configLine">
        <b>{model}</b>
        <code>{host}</code>
        <span className="spacer" />
        <small>
          {saved ? "本机已加密保存" : loading ? "正在检查…" : "尚未保存密钥"}
        </small>
      </div>
      <form
        className="keyForm"
        onSubmit={(e) => {
          e.preventDefault();
          void verify();
        }}
      >
        <label className="secretInput">
          <LockKeyhole />
          <input
            aria-label={
              `${name} API Key`
            }
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            placeholder={
              saved
                ? "输入新密钥替换此账户的共用密钥"
                : `粘贴 ${name} 官方 API Key`
            }
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError("");
              setNotice("");
            }}
            disabled={busy || loading}
          />
        </label>
        <button
          className="primary"
          disabled={busy || loading || (!value.trim() && !saved)}
        >
          <ShieldCheck />
          {loading
            ? "检查中…"
            : saved && !value.trim()
              ? "验证密钥"
              : "验证并保存"}
        </button>
        {saved && (
          <button
            type="button"
            disabled={loading || busy}
            className="danger"
            onClick={clear}
          >
            清除密钥
          </button>
        )}
      </form>
      {provider === "glm" ? <>
        <small>账户下的模型共用一把密钥。文字题可以选 4.7，截图题选 4.6V。</small>
        <small>每次验证会向 4.7 发送「仅回复 OK」，占用一次请求。不会发送你的对话、笔记或图片。</small>
      </> : provider === "openrouter" ? <>
        <small>预设的 GLM-5.3 只走免费线路。自行添加其他模型时注意价格，知时不会自动切换到付费模型。</small>
        <small>验证只检查密钥和免费型号。提问时，文字会经 OpenRouter 转给模型提供方。</small>
      </> : <small>
        本密钥仅供选择这个账户的功能
        使用。验证只查询官方模型列表。问答按 {name}
        账户单独计费，密钥不写入学习记录或导出文件。
      </small>}
      {provider === "kimi" && <small>在知识问答的模型菜单中选「Kimi · K3.2 Flash」。始终开启思考，默认低档，可在输入框旁调整。</small>}
      <Feedback notice={notice} error={error} />
    </div>
  );
}
function Feedback({ notice, error }: { notice: string; error: string }) {
  return error ? (
    <p className="settingError" role="alert">
      {error}
    </p>
  ) : notice ? (
    <p className="settingOk" role="status">
      {notice}
    </p>
  ) : null;
}

export function StorageSettings({
  download,
  ready,
}: {
  download: () => void;
  ready: () => Promise<number>;
}) {
  const [path, setPath] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<(ReturnType<typeof previewBackup> & {name:string; size:number})>();
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (native)
      call<string>("storage_info")
        .then(setPath)
        .catch((e) => setError(String(e)));
  }, []);
  async function open() {
    try {
      await call("open_storage");
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }
  async function inspect(file?: File) {
    if (!file || loading) return;
    setLoading(true);
    setPreview(undefined);
    setNotice("");
    setError("");
    try {
      checkBackupSize(file.size);
      const raw = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer());
      setPreview({...previewBackup(raw), name:file.name, size:file.size});
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  async function restore() {
    if (!preview || loading) return;
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const program = await restoreCopy(preview.body,
        () => call<string | null>("choose_storage"),
        directory => ask({
          title:"创建独立恢复副本？", subject:preview.name, icon:FolderInput, action:"创建副本",
          detail:directory + "\\知时恢复副本",
          message:"将在这里新建文件夹，写入学习库和知时程序。已有同名文件夹时会停止。不会切换或覆盖当前库。请只恢复自己信任的备份。",
        }),
        (directory,body) => call<string>("restore_library_backup",{directory,body}));
      if (program) {
        setPreview(undefined);
        setNotice("副本已校验，当前库未切换。请单独打开 " + program);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  async function move() {
    if (loading) return;
    setLoading(true);
    setNotice("");
    setError("");
    try {
      const directory = await call<string | null>("choose_storage");
      if (!directory) return;
      if (
        !(await ask({
          title: "切换保存位置？",
          subject: "新的本地文件夹",
          detail: directory,
          icon: FolderInput,
          action: "复制并切换",
          message:
            "学习记录将复制到此文件夹，原文件会保留。之后的新记录只写入新位置，请确认这是你自己的本地文件夹。",
        }))
      )
        return;
      const revision = await ready();
      const next = await call<string>("change_storage", {
        directory,
        revision,
      });
      setPath(next);
      setNotice("已切换。旧文件保留在原位置，后续修改只写入新文件。");
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="storagePrefs">
      <header>
        <h2>
          <Database />
          本地记录
        </h2>
        <button onClick={download}>
          <Download />
          导出 JSON 备份
        </button>
      </header>
      <small>
        明文备份包含当前学习记录、问答原文、笔记和题图，请妥善保管。不会导出服务配置、独立记忆、个人特征和同步授权。正在计时的任务不会续跑。
      </small>
      {native ? (
        <>
          <div className="storagePath">
            <small>当前数据库文件</small>
            <code>{path || "正在读取位置…"}</code>
          </div>
          <div className="row">
            <button
              className="primary"
              onClick={open}
              disabled={loading || !path}
            >
              <FolderOpen />
              打开文件夹
            </button>
            <button
              className="secondary"
              onClick={move}
              disabled={loading || !path}
            >
              <FolderInput />
              {loading ? "处理中…" : "更改位置"}
            </button>
          </div>
          <input hidden type="file" aria-label="选择 JSON 备份" accept=".json,application/json" ref={fileInput}
            onChange={e=>{void inspect(e.currentTarget.files?.[0]);e.currentTarget.value="";}} />
          <div className="row">
            <button className="secondary" disabled={loading} onClick={()=>fileInput.current?.click()}>
              <FolderOpen />选择 JSON 备份
            </button>
            <small>支持 v1，最大 128 MiB。只创建独立副本。</small>
          </div>
          {preview && <div className="storagePath" data-backup-preview>
            <code>{preview.name} · v1 · {preview.size.toLocaleString()} 字节 · {new Date(preview.createdAt).toLocaleString()}</code>
            <p>{preview.summary}</p>
            <small>选择存放副本的本地文件夹，确认后创建“知时恢复副本”。</small>
            <div className="row">
              <button className="primary" disabled={loading} onClick={restore}>恢复为独立副本</button>
              <button className="secondary" disabled={loading} onClick={()=>{setPreview(undefined);setError("");}}>取消</button>
            </div>
          </div>}
          <Feedback notice={notice} error={error} />
          <small>
            更改位置会复制计划、计时、手记和问答，不会覆盖同名库。密钥和程序缓存仍留在原目录。
          </small>
        </>
      ) : (
        <p>浏览器预览的记录只保存在此浏览器中。请在桌面版更改数据库位置。</p>
      )}
    </section>
  );
}
