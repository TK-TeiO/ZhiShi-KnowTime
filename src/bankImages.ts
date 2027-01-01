import {figures,type Bank} from "./questionBank.ts";

const prefix="data:image/png;base64,";
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let bit=0;bit<8;bit++)i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
});

export function pngCrc(bytes:Uint8Array,start:number,end:number){
  let crc=0xffffffff;
  for(let i=start;i<end;i++)crc=(crc>>>8)^crcTable[(crc^bytes[i])&255];
  return (~crc)>>>0;
}

// Browsers can display a partially downloaded PNG. Require every chunk to be
// intact, including IEND, before asking the same decoder used by the editor.
export async function decodePicture(picture:string){
  if(!picture.startsWith(prefix)||picture.length>2_800_000)throw Error();
  const raw=atob(picture.slice(prefix.length));
  const bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const view=new DataView(bytes.buffer);
  if(view.getUint32(0)!==0x89504e47||view.getUint32(4)!==0x0d0a1a0a)throw Error();
  const width=view.getUint32(16),height=view.getUint32(20);
  if(!width||!height||width>3200||height>3200)throw Error();
  let data=false;
  for(let pos=8;pos+12<=bytes.length;){
    const length=view.getUint32(pos),end=pos+8+length;
    if(end+4>bytes.length)throw Error();
    const kind=raw.slice(pos+4,pos+8);
    if(pos===8?kind!=="IHDR"||length!==13:kind==="IHDR")throw Error();
    if(kind==="acTL"||kind==="fcTL"||kind==="fdAT")throw Error();
    // A shared image must not carry private text or camera metadata.
    if(["eXIf","iTXt","tEXt","zTXt"].includes(kind))throw Error("metadata");
    if(pngCrc(bytes,pos+4,end)!==view.getUint32(end))throw Error();
    pos=end+4;
    if(kind==="IDAT"&&length)data=true;
    if(kind==="IEND"){
      if(!data||length||pos!==bytes.length)throw Error();
      const bitmap=await createImageBitmap(new Blob([bytes],{type:"image/png"}));
      try{
        if(bitmap.width!==width||bitmap.height!==height)throw Error();
      }finally{bitmap.close()}
      return;
    }
  }
  throw Error();
}

export async function verifyBankImages(bank:Bank):Promise<void>{
  const seen=new Set<string>();
  for(const [index,q] of bank.questions.entries())for(const picture of figures(q)){
    if(seen.has(picture))continue;
    try{
      await decodePicture(picture);
      seen.add(picture);
    }catch(error){
      if(error instanceof Error&&error.message==="metadata")
        throw Error("第 "+(index+1)+" 题含图片附加信息，请整理者在知时重新选择该图片后再分享。");
      throw Error("题库第 "+(index+1)+" 题的题图损坏、不完整或格式不支持。请重新获取题库，或将该题图片换成静态 PNG。");
    }
  }
}
