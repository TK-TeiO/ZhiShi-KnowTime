import {parseSubmission,validateUrl,type CatalogEntry} from "../community/schema.ts";
import {bankFile,parseBank,limit,type Bank} from "./questionBank.ts";
import {verifyBankImages} from "./bankImages.ts";
import {parseTemplate,templateFile,verifyTemplateImages,type SharedTemplate} from "./sharedTemplates.ts";
import {checkSecrets} from "./quickIntake.ts";

export type Kind=CatalogEntry["kind"];
export const names={bank:"题库",plan:"计划书",note:"笔记"};
export const ext={bank:".zqb",plan:".zplan",note:".znote"};
export const kinds=Object.keys(names) as Kind[];
export const official="https://raw.githubusercontent.com/TK-TeiO/ZhiShi-KnowTime/main/community/catalog.json";
export const submitPage="https://github.com/TK-TeiO/ZhiShi-KnowTime/upload/main/community/submissions";
export const reason=(e:unknown)=>e instanceof Error?e.message:String(e);
export const size=(n:number)=>n<1024?n+" B":n<1048576?(n/1024).toFixed(1)+" KiB":(n/1048576).toFixed(2)+" MiB";
export type Asset={kind:"bank";bank:Bank}|{kind:"plan"|"note";value:SharedTemplate};
export type Package={asset:Asset;title:string;raw:string;fileName:string;sha256:string;bytes:number};
export function byPath(path:string){
  const kind=kinds.find(k=>path.toLowerCase().endsWith(ext[k]));
  if(!kind)throw Error("请选择 .zqb 题库、.zplan 计划书或 .znote 笔记。");
  return kind;
}
export async function fingerprint(raw:string){
  const data=new TextEncoder().encode(raw);
  if(!data.length||data.length>limit)throw Error("文件为空或超过 16 MiB。");
  const digest=await crypto.subtle.digest("SHA-256",data);
  const sha256=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  return {bytes:data.length,sha256};
}
export async function readAsset(kind:Kind,raw:string,expected?:CatalogEntry):Promise<Asset>{
  if(expected){
    const {bytes,sha256}=await fingerprint(raw);
    if(expected.kind!==kind||bytes!==expected.bytes||sha256!==expected.sha256)
      throw Error("文件大小或校验值与目录不一致，已停止导入。请刷新目录或联系作者。");
  }
  if(kind==="bank"){
    const bank=parseBank(raw);
    if(expected&&expected.title!==bank.title)throw Error("题库标题与目录不一致。");
    await verifyBankImages(bank);
    return {kind,bank};
  }
  const value=parseTemplate(raw);
  if(kind!==value.kind||expected&&expected.title!==value.title)throw Error("资料类型或标题不一致。");
  await verifyTemplateImages(value);
  return {kind,value};
}
export async function prepare(asset:Asset):Promise<Package>{
  const kind=asset.kind;
  const raw=asset.kind==="bank"?bankFile(asset.bank):templateFile(asset.value);
  const clean=await readAsset(kind,raw);
  // Scan the projected public text, never unrelated local notes or previous revisions.
  JSON.parse(raw,(_key,v)=>{
    if(typeof v==="string"&&!/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(v))checkSecrets(v);
    return v;
  });
  const title=clean.kind==="bank"?clean.bank.title:clean.value.title;
  const {bytes,sha256}=await fingerprint(raw);
  return {raw,bytes,sha256,title,asset:clean,fileName:kind+"-"+sha256.slice(0,24)+ext[kind]};
}
export function submission(pack:Package,fields:Pick<CatalogEntry,"author"|"license"|"description"|"version"|"url">){
  const {title,asset,bytes,sha256}=pack;
  const item=parseSubmission(JSON.stringify({...fields,title,bytes,sha256,kind:asset.kind}));
  for(const v of Object.values(item))if(typeof v==="string")checkSecrets(v);
  return item;
}
export async function fileText(file:File,max=limit){
  if(file.size>max)throw Error("所选文件超过 "+size(max)+"。");
  return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
}
export function saveFile(name:string,raw:string){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([raw],{type:"application/octet-stream"}));a.download=name;
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
export function checkedAddress(url:string,kind:Kind|"catalog"){
  const address=url.trim();
  validateUrl(address,kind==="catalog"?".json":ext[kind]);
  return address;
}
