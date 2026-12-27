import { useEffect, useRef, useState, type RefObject } from "react";
import { Github, X, CircleCheck, CloudAlert, RefreshCw } from "lucide-react";
import { call, native, type Data } from "./model";
import { encodeSync, reconcile, repoName, type Remote, type GitHubSync } from "./noteSync";
import "./githubNotes.css";

export function useGitHubNotes(
  d: Data, ref: RefObject<Data>, patch: (p: Partial<Data>) => void,
  ready: () => Promise<number>, editing: () => boolean,
) {
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [progress, report] = useState("");
  const running = useRef(false);
  const editor = useRef(editing);
  editor.current = editing;
  const [refresh, update] = useState(0);
  const sync = d.github;
  function configure(github?: GitHubSync) {
    // Pausing prevents the next transfer. An already sent request can still finish.
    if (running.current && github?.enabled !== false) return;
    fail("");
    report("");
    patch({ github });
  }
  async function run() {
    let state = ref.current.github;
    if (running.current || !native || !state?.enabled) return;
    if (editor.current()) return report("等待保存或关闭编辑器");
    running.current = true;
    setBusy(true);
    fail("");
    report("正在检查版本…");
    const local = ref.current.notes;
    const target = state.target;
    try {
      await ready();
      const remote = await call<Remote>("github_scan", {
        repo: target.repo, interactive: false, expected: target,
      });
      let pulled = 0;
      const result = await reconcile(local, state.base, remote.files, async (hash) => {
        if (!ref.current.github?.enabled || ref.current.notes !== local)
          throw Error("本机笔记有变化，稍后重试");
        report("正在读取第 " + ++pulled + " 篇…");
        return call<string>("github_read", { target, hash });
      }, ref.current.localExclusions);
      if (ref.current.notes !== local || editor.current() || ref.current.github !== state)
        return report("本机笔记有变化，稍后重试");
      const changed = result.notes !== local;
      if (changed || pulled) {
        state = { ...state, base: result.base, conflicts: (state.conflicts ?? 0) + result.conflicts };
        patch({ github: state, notes: result.notes });
        if (changed) update((v) => v + 1);
        await ready();
      }
      let count = 0;
      for (const job of result.push) {
        if (ref.current.notes !== result.notes || ref.current.github !== state)
          return report("本机笔记有变化，稍后继续");
        if (count) await new Promise((r) => setTimeout(r, 1100));
        if (ref.current.notes !== result.notes || ref.current.github !== state)
          return report("本机笔记有变化，稍后继续");
        report("正在写入 " + ++count + " / " + result.push.length);
        const sha = await call<string>("github_write", {
          target, id: job.id, previous: job.previous ?? null,
          raw: encodeSync(job.id, job.note),
        });
        state = { ...state, enabled: !!ref.current.github?.enabled,
          base: { ...state.base, [job.id]: { sha, digest: job.digest } } };
        patch({ github: state });
        await ready();
        if (!ref.current.github?.enabled) return;
      }
      if (ref.current.github !== state || ref.current.notes !== result.notes)
        return report("本机笔记有变化，稍后继续");
      if (count || pulled || !state.last) {
        patch({ github: { ...state, last: Date.now() } });
        await ready();
      }
      report("已同步");
    } catch (e) {
      if (!ref.current.github?.enabled) return;
      fail(e instanceof Error ? e.message : String(e));
      report("同步异常");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!sync?.enabled || !native) return;
    const timer = window.setTimeout(run, 3500);
    const tick = window.setInterval(run, 90000);
    window.addEventListener("online", run);
    return () => {
      clearTimeout(timer);
      clearInterval(tick);
      window.removeEventListener("online", run);
    };
  }, [sync?.enabled, sync?.target, d.notes]);
  return { sync, busy, progress, error, run, configure, refresh };
}

type Controls = ReturnType<typeof useGitHubNotes>;
export function GitHubNotes({ controls, count }: { controls: Controls; count: number }) {
  const { sync, error, busy, run, progress, configure } = controls;
  const dialog = useRef<HTMLDialogElement>(null);
  const [repo, setRepo] = useState("");
  const [preview, setPreview] = useState<Remote>();
  const [checking, check] = useState(false);
  const [issue, warn] = useState("");
  const [disconnect, confirm] = useState(false);
  const status = !sync ? "连接私有仓库" : !sync.enabled ? "已暂停"
    : error ? "同步异常" : sync.conflicts ? "请核对冲突" : progress || "等待同步";
  async function open() {
    warn("");
    confirm(false);
    setPreview(undefined);
    dialog.current?.showModal();
    if (native && !sync && !repo) {
      const hint = await call<string>("github_hint").catch(() => "");
      if (typeof hint === "string") setRepo((value) => value || hint);
    }
  }
  async function inspect() {
    check(true);
    warn("");
    try {
      const result = await call<Remote>("github_scan", {
        repo: repoName(repo), interactive: true, expected: null,
      });
      if (!result?.target?.repo) throw Error("未能核对仓库。");
      setPreview(result);
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally { check(false); }
  }
  const link = (install: boolean) =>
    call("github_open", { install }).catch((e) => warn(String(e)));
  const target = sync?.target ?? preview?.target;
  return <>
    <button className="gh-entry" title={"GitHub · " + status} onClick={open}>
      <Github /> GitHub
      <span data-warn={!!error || !!sync?.conflicts}>{status}</span>
    </button>
    <dialog ref={dialog} className="gh-dialog" aria-label="GitHub 笔记同步">
      <header>
        <Github /><h2>GitHub 笔记同步</h2>
        <button aria-label="关闭同步面板" onClick={() => dialog.current?.close()}><X /></button>
      </header>
      <p>带有摘录的笔记仅存本机。追加摘录后整篇停止同步，仓库中的原版本会保留。</p>
      {!native ? <p>请在 Windows 桌面版中连接 GitHub。</p> : !target ? <>
        <p>用自己的 GitHub 账号，在电脑之间同步可共享的知识笔记。请准备一个个人私有仓库，可直接用空仓库。</p>
        <label>私有仓库地址
          <input placeholder="https://github.com/用户名/仓库名" value={repo}
            disabled={checking} onChange={(e) => setRepo(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !checking && !e.nativeEvent.isComposing) void inspect(); }} />
        </label>
        <div className="gh-links">
          <button onClick={() => link(false)}>新建仓库 · 选择 Private ↗</button>
          <button onClick={() => link(true)}>安装 Git for Windows ↗</button>
        </div>
        <p>通过 Git Credential Manager 登录，必要时浏览器会打开授权页。检查仓库只读，下一步再开启同步。</p>
        <footer><button className="primary" disabled={checking || !repo.trim()} onClick={inspect}>
          {checking ? "等待 GitHub 验证…" : "登录并检查仓库"}
        </button></footer>
      </> : <>
        <div className="gh-target">
          <strong>{target.repo}</strong>
          <span>私有 · {target.branch} · zhishi/notes/</span>
        </div>
        {!sync ? <>
          <b>可同步 {count} 篇 · 远端 {Object.keys(preview!.files).length} 个同步文件</b>
          <p>开启后自动合并两端的知识笔记。正文、已收录的问答、题图、演示和引用会以明文保存在私有仓库。独立对话、其他手记、计时与密钥留在本机。</p>
          <p>在知时删除也会同步。Git 历史保留旧版本。请勿把仓库转为公开或共享给不信任的人。</p>
          <footer>
            <button onClick={() => setPreview(undefined)}>换个仓库</button>
            <button className="primary" onClick={() => configure({ target, enabled: true, base: {} })}>开启双向同步</button>
          </footer>
        </> : <>
          <b role="status">{error ? <CloudAlert /> : busy ? <RefreshCw /> : <CircleCheck />} {status}</b>
          <p>可同步 {count} 篇知识笔记{sync.last ? " · 最近同步 " + new Date(sync.last).toLocaleString() : ""}</p>
          <p>开启后，启动、保存和恢复网络时自动同步，运行中约每 90 秒检查一次。删除会同步，旧内容仍可在 Git 历史中找到。</p>
          {!!sync.conflicts && <div className="gh-warn">有 {sync.conflicts} 处冲突。请搜索「本机冲突副本」核对。删除与编辑相遇时保留编辑稿。
            <button disabled={busy} onClick={() => configure({ ...sync, conflicts: 0 })}>已核对</button>
          </div>}
          {disconnect ? <>
            <p>断开会清除本机同步关联，保留两端的笔记和 Git 登录。再次连接时会重新合并。</p>
            <footer><button onClick={() => confirm(false)}>取消</button>
              <button disabled={busy} onClick={() => { configure(); confirm(false); setPreview(undefined); setRepo(""); }}>确认断开</button></footer>
          </> : <footer>
            <button disabled={busy} onClick={() => confirm(true)}>断开连接</button>
            <button disabled={busy && !sync.enabled} onClick={() => configure({ ...sync, enabled: !sync.enabled })}>
              {sync.enabled ? "暂停同步" : "恢复同步"}
            </button>
            {sync.enabled && <button className="primary" disabled={busy} onClick={run}>立即同步</button>}
          </footer>}
        </>}
      </>}
      {(issue || error) && <p role="alert" className="gh-warn">{issue || error}</p>}
    </dialog>
  </>;
}
