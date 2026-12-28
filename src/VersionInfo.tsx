import {useEffect,useState} from "react";
import {CheckCircle2, Info, RefreshCw} from "lucide-react";
import {call,native} from "./model";
import {version} from "../package.json";

const messages={
  ok:"更新成功，程序文件已校验。",
  pending:"有更新待安装，请保存修改并关闭知时。退出后再打开即可查看结果。",
  busy:"程序仍被占用，更新尚未安装。关闭所有知时窗口后重新运行更新。",
  failed:"上次更新未完成，请检查更新日志并重试。",
  restored:"上次更新未完成，已恢复到原版本。",
  none:"当前运行版本"
};
type State={version:string;status:keyof typeof messages};
export function VersionInfo(){
  const [info,set]=useState<State>({version,status:"none"});
  const [error,warn]=useState(false);
  async function read(){
    if(!native)return;
    try{
      const response=await call<State>("app_version_status",{});
      if(response&&response.status in messages){set(response);warn(false)}
    }catch{warn(true)}
  }
  useEffect(()=>{void read()},[]);
  return <section className="zs-version"><header><h2>关于知时</h2><span className="spacer"/>
    <button onClick={read} title="刷新本机更新状态"><RefreshCw/>刷新状态</button></header>
    <div className="row">{info.status==="ok"?<CheckCircle2/>:<Info/>}<strong>知时 {info.version}</strong>
    <small role="status">{error?"未能读取本机更新状态":messages[info.status]}</small></div>
  </section>
}