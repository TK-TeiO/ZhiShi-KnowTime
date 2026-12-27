// Portable wire format. No device path, Git credential or recovery code in the envelope.
const utf8 = new TextEncoder();
const maxPlain = 128 * 1024 * 1024;
const maxWire = 64 * 1024 * 1024;
const large = "加密资料包超出上限（原文 128 MB，加密文件 64 MB）。已停止，未截断资料。";

function encode(data: Uint8Array) {
  const chunks = [];
  for (let i=0; i<data.length; i+=24576)
    chunks.push(btoa(String.fromCharCode(...data.subarray(i,i+24576))));
  return chunks.join("");
}
function decode(s: string) {
  return Uint8Array.from(atob(s), c=>c.charCodeAt(0));
}
export function newCode() {
  return encode(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g,"-").replace(/\//g,"_").slice(0,43);
}
export async function importCode(input: string) {
  const code=input.trim();
  if (!/^[a-zA-Z0-9_-]{43}$/.test(code)) throw Error("请填写首台设备生成的 43 位同步恢复码。");
  const b64=code.replace(/-/g,"+").replace(/_/g,"/")+"=";
  const bytes=decode(b64);
  if (encode(bytes)!==b64) throw Error("恢复码格式不正确。");
  try {return await crypto.subtle.importKey("raw",bytes,"AES-GCM",false,["encrypt","decrypt"]);}
  finally {bytes.fill(0);}
}
const aad = (repoId: string) => utf8.encode("zhishi:library:v2:"+repoId);
export async function seal(data: unknown, repoId: string, key: CryptoKey, recovery?:string) {
  const plain=JSON.stringify(data);
  // Extra guard for credentials pasted in free text. Configuration is excluded by projection.
  const credential=/(?:\bgh[pousr]_[a-zA-Z0-9]{28,}|\bgithub_pat_[a-zA-Z0-9_]{30,}|\bsk-[\w-]{24,}|\bBearer +[\w.~+/-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/i;
  if((recovery&&plain.includes(recovery))||credential.test(plain))
    throw Error("资料中疑似包含恢复码、访问令牌或私钥。请移除敏感内容或把相关笔记设为仅本机。未上传。");
  const bytes=utf8.encode(plain);
  if (bytes.byteLength>maxPlain) throw Error(large);
  const gzip=await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad(repoId)},key,gzip);
  const raw=JSON.stringify({format:"zhishi-v2",iv:encode(iv),cipher:encode(new Uint8Array(cipher))});
  if (raw.length>maxWire) throw Error(large);
  return raw;
}
export async function unseal(raw: string,repoId: string,key: CryptoKey): Promise<unknown> {
  if (raw.length>maxWire) throw Error(large);
  try {
    const data=JSON.parse(raw);
    if(data.format!=="zhishi-v2" || typeof data.iv!=="string" || data.iv.length!==16 ||
      typeof data.cipher!=="string") throw Error();
    const iv=decode(data.iv);
    if(iv.length!==12) throw Error();
    const gzip=await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:aad(repoId)},key,decode(data.cipher));
    const reader=new Blob([gzip]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const decoder=new TextDecoder("utf-8",{fatal:true});
    const chunks:string[]=[];
    let size=0;
    for(;;){
      const part=await reader.read();
      if(part.done) break;
      if((size+=part.value.length)>maxPlain) {await reader.cancel();throw Error();}
      chunks.push(decoder.decode(part.value,{stream:true}));
    }
    return JSON.parse(chunks.join("")+decoder.decode());
  } catch {throw Error("无法解密，请核对恢复码、仓库及文件完整性。未用本机数据覆盖远端。");}
}
