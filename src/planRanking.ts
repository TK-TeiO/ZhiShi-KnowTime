import type {Item} from "./model.ts";
import {rangeIssue,type Range} from "./review.ts";
import {planTitle,sharePlan,templateFile} from "./sharedTemplates.ts";
import {fingerprint} from "./resourceFiles.ts";
import {checkSecrets} from "./quickIntake.ts";

const header={format:"zhishi-plan-score",version:1} as const;
export const scoreLimit=4096;
export const peerLimit=200;
export type Contest=Range&{plan:string};
export type Result={member:string;alias:string;seconds:number};
export type PlanScore=typeof header & Contest & Result;
export type Board={member:string;alias:string;peers:Result[]};

export async function planFingerprint(items:Item[],bookId:string){
  const root=items.find(i=>i.id===bookId&&!i.parent);
  if(!root)throw Error("请先选择一份计划书。");
  const template=sharePlan(items,root,planTitle(root));
  return (await fingerprint(templateFile(template))).sha256;
}

function check(ok:unknown,reason="成绩单格式不正确，请选择知时导出的 .zscore 文件。"):asserts ok{
  if(!ok)throw Error(reason);
}
function shape(v:unknown,keys:string[]):asserts v is Record<string,unknown>{
  check(v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)));
}
function participant(member:unknown,alias:unknown){
  check(typeof member==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(member));
  check(typeof alias==="string"&&alias===alias.trim()&&/^[\p{L}\p{N} ·_-]{1,20}$/u.test(alias)&&
    !/\d{7}/.test(alias)&&/[\p{L}\p{N}]/u.test(alias),"请用 1 至 20 个字的别名，可含字母、短数字和空格，请勿填写联系方式。");
  checkSecrets(alias);
  return {member,alias};
}
function result(v:Record<string,unknown>,range:Range):Result{
  const {seconds}=v;
  const from=new Date(range.from+"T00:00:00");
  const end=new Date(range.to+"T00:00:00");
  end.setHours(24,0,0,0);
  check(typeof seconds==="number"&&Number.isSafeInteger(seconds)&&seconds>=0&&seconds<=(+end-+from)/1000,
    "学习时长超出所选日期的范围。");
  return {...participant(v.member,v.alias),seconds};
}
function normalized(v:unknown):PlanScore{
  shape(v,["format","version","plan","from","to","member","alias","seconds"]);
  const {plan,from,to}=v;
  check(v.format===header.format&&v.version===header.version);
  check(typeof plan==="string"&&/^[a-f0-9]{64}$/.test(plan));
  check(typeof from==="string"&&typeof to==="string"&&!rangeIssue({from,to},to),"成绩单日期无效。");
  return {...header,plan,from,to,...result(v,{from,to})};
}

export function scoreFile(score:PlanScore){
  return JSON.stringify(normalized(score),null,2);
}
export function ownScore(contest:Contest,member:string,alias:string,totalMs:number){
  return normalized({...header,plan:contest.plan,from:contest.from,to:contest.to,member,alias:alias.trim(),seconds:Math.floor(totalMs/1000)});
}
export function parseScore(raw:string,contest:Contest):Result{
  check(raw.length<=scoreLimit&&new TextEncoder().encode(raw).length<=scoreLimit,"成绩单不能超过 4 KiB。");
  let value:unknown;
  try{value=JSON.parse(raw.replace(/^\uFEFF/,""))}catch{throw Error("无法读取这份成绩单。")}
  const score=normalized(value);
  check(score.plan===contest.plan,"计划书版本不同，请核对共享标题、任务顺序、层级和目标时长。");
  check(score.from===contest.from&&score.to===contest.to,
    "日期不一致，请先把统计范围调至 "+score.from+" 至 "+score.to+"。");
  return {member:score.member,alias:score.alias,seconds:score.seconds};
}
export function withPeer(board:Board,score:Result):Board{
  check(score.member!==board.member,"这是自己的成绩，无需重复导入。");
  const old=board.peers.find(r=>r.member===score.member);
  check(!old||old.seconds!==score.seconds||old.alias!==score.alias,"已导入相同成绩。");
  check(old||board.peers.length<peerLimit,"本期最多对比 "+peerLimit+" 位同伴，请先移除旧成绩。");
  return {...board,peers:[...board.peers.filter(p=>p.member!==score.member),score]};
}
export function standings(board:Board,totalMs:number){
  const self={member:board.member,alias:board.alias,seconds:Math.floor(totalMs/1000)};
  const rows=[self,...board.peers].sort((a,b)=>b.seconds-a.seconds);
  let rank=1;
  return rows.map((row,index)=>{
    if(index&&rows[index-1].seconds!==row.seconds)rank=index+1;
    return {...row,rank,own:row===self,difference:row.seconds-self.seconds};
  });
}

// Stored outside the learning library and excluded from sync and migration.
// Local keys include the book ID. No local IDs enter the shared score.
export function boardPrefix(bookId:string){
  return "zhishi.plan-ranking.v1."+JSON.stringify(bookId)+":";
}
export function boardKey(bookId:string,c:Contest){
  return boardPrefix(bookId)+c.plan+":"+c.from+":"+c.to;
}
export function readBoard(raw:string|null,contest:Contest):Board{
  if(raw===null)return {member:crypto.randomUUID(),alias:"",peers:[]};
  const data:unknown=JSON.parse(raw);
  shape(data,["member","alias","peers"]);
  const {member}=participant(data.member,data.alias||"我");
  const {alias,peers}=data;
  check(typeof alias==="string"&&Array.isArray(peers)&&peers.length<=peerLimit);
  const seen=new Set([member]);
  return {member,alias,peers:peers.map(v=>{
    shape(v,["member","alias","seconds"]);
    const row=result(v,contest);
    check(!seen.has(row.member));
    seen.add(row.member);
    return row;
  })};
}
