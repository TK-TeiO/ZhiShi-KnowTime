import { mergeLibrary, readLibrary, type Binding, type Decision, type Local } from "./librarySync.ts";
import { seal, unseal } from "./syncVault.ts";
import { reconcile, type Remote } from "./noteSync.ts";

export interface LibraryTransport {
  scan: () => Promise<Remote>;
  read: (sha:string,legacy?:boolean) => Promise<string>;
  write: (raw:string,previous?:string)=>Promise<string>;
}
export async function transfer(local:Local,state:Binding,key:CryptoKey,api:LibraryTransport,
    guard:()=>void,choices:Record<string,Decision>={}, progress:(s:string)=>void=()=>{},recovery?:string,unchanged=false) {
  const scan=await api.scan();
  guard();
  const {repoId,repo,branch}=state.target;
  if(scan.target.repoId!==repoId||scan.target.repo!==repo||scan.target.branch!==branch)
    throw Error("仓库或分支已改变，请重新连接。");
  if(!scan.library&&(state.generation||state.sha)) throw Error("远端缺少加密资料包。请先恢复文件，不会自动覆盖。");
  if(unchanged&&state.generation&&scan.library&&scan.library===state.sha&&!Object.keys(choices).length){
    return {conflicts:[],merged:local,restored:false,sha:state.sha,base:state.base,generation:state.generation,uploaded:0,downloaded:0,legacyCopies:0};
  }
  const raw=scan.library?await api.read(scan.library):null;
  guard();
  progress("正在解密并核对两端变化…");
  const remote=raw===null?undefined:readLibrary(await unseal(raw,repoId,key),state.generation);
  if(remote && state.sha && remote.generation===state.generation && scan.library!==state.sha)
    throw Error("仓库同一版本内容已变化，请先核对版本。");
  let imported=0,legacyCopies=0;
  if(!remote && Object.keys(scan.files).length){
    // Read legacy notes once. Never mirror newly merged records back to the plaintext path.
    const d=local.data;
    const base=d.github?.target.repoId===repoId?d.github.base:{};
    const result=await reconcile(d.notes,base,scan.files,async sha=>{
      guard();imported++;
      return api.read(sha,true);
    },d.localExclusions);
    local={...local,data:{...d,notes:result.notes}};
    legacyCopies=result.conflicts;
  }
  const plan=await mergeLibrary(local,state.base,remote,choices);
  guard();
  if(!("library" in plan) || !plan.library) return {conflicts:plan.conflicts};
  const {library,base,merged,uploaded,downloaded}=plan;
  let sha=scan.library;
  if(!sha||uploaded){
    progress("正在加密并提交…");
    const body=await seal(library,repoId,key,recovery);
    guard();
    sha=await api.write(body,sha??undefined);
    guard();
  }
  if(!sha) throw Error("未能确认仓库版本，请稍后重试。");
  return {conflicts:[],merged,restored:plan.restored,base,sha,generation:library.generation,uploaded,
    downloaded:downloaded+imported,legacyCopies,copies:"copies" in plan?plan.copies:0};
}

// Only an explicit request supplied by the person at the composer can start a transfer.
export function syncIntent(text:string):"run"|"status"|undefined {
  const q=text.normalize("NFKC").toLowerCase().replace(/[\s，,。！!.？?]/g,"")
    .replace(/^(?:请|麻烦|可以)?(?:你)?(?:帮我|给我|替我)?/,"").replace(/(?:吧|好吗|一下吧|谢谢|一下|下|了)$/,"");
  if(/^(?:查看|看看|查下|查询)?(?:知时|github)?同步(?:状态|进度|结果|了吗|好了吗|完成了吗|成功了吗)$/.test(q))return "status";
  if(/^(?:从github|从仓库)(?:恢复|拉取)(?:一下)?(?:我的)?(?:知时)?(?:全部)?(?:资料|数据|文件)$/.test(q))return "run";
  const parts=q.split("同步");
  if(parts.length!==2||q.length>90)return;
  const rest=parts.join("").replace(/全部内容|学习记录|另一台设备|资料库|我的|这个|这台|一下|立即|现在|手动|重新|双向|全量|全部|知时|github|文件|数据|资料|电脑|手机|本机|本地|云端|最新|平台|[再从把将用到与和上的下至自我里来去]/g,"");
  if(!rest)return "run";
}
