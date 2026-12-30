// Read only the conversation entries of a user-selected export. No filenames
// are ever materialized, and unrelated attachments are never decompressed.
const limit = 64 * 1024 * 1024;
const decode = (bytes:Uint8Array)=>new TextDecoder("utf-8",{fatal:true}).decode(bytes);
const crcTable = Uint32Array.from({length:256},(_,i)=>{
  for (let b=0;b<8;b++) i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
});
function crc32(bytes:Uint8Array) {
  let c=0xffffffff;
  for (const byte of bytes) c=crcTable[(c^byte)&255]^(c>>>8);
  return (~c)>>>0;
}
async function view(file:Blob, from:number, size:number) {
  if (from<0 || from+size>file.size) throw Error("导出包不完整。");
  return new DataView(await file.slice(from,from+size).arrayBuffer());
}
const unsupported = "请先解压，再选择 conversations*.json 或 Gemini 的 MyActivity.json / .html。";
export async function* readHistoryFiles(files:File[]) {
  for await (const entry of readHistoryEntries(files)) yield entry.text;
}
export async function* readHistoryEntries(files:File[]) {
  let left=limit, count=0;
  const reserve=(size:number)=>{
    if ((left-=size)<0 || ++count>64) throw Error("单次最多读取 64 MB、64 份记录。请解压后分批导入。");
  };
  for (const file of files) {
    if (!/\.zip$/i.test(file.name)) {
      reserve(file.size);
      yield {name:file.name,text:decode(new Uint8Array(await file.arrayBuffer()))};
      continue;
    }
    const length=Math.min(65557,file.size), tail=await view(file,file.size-length,length);
    let end=length-22;
    while (end>=0 && (tail.getUint32(end,true)!==0x06054b50 || end+22+tail.getUint16(end+20,true)!==length)) end--;
    if (end<0 || tail.getUint32(end+4,true)) throw Error(unsupported);
    const entries=tail.getUint16(end+10,true), size=tail.getUint32(end+12,true);
    if (size>16*1024*1024 || entries===65535) throw Error(unsupported);
    const dir=await view(file,tail.getUint32(end+16,true),size);
    let pos=0;
    for (let i=0;i<entries;i++) {
      const at=pos;
      if (at+46>size || dir.getUint32(at,true)!==0x02014b50) throw Error(unsupported);
      const len=dir.getUint16(at+28,true);
      pos+=46+len+dir.getUint16(at+30,true)+dir.getUint16(at+32,true);
      if (pos>size) throw Error(unsupported);
      const name=new TextDecoder().decode(new Uint8Array(dir.buffer,at+46,len));
      if (!/(^|\/)conversations(?:[-_]\d+)?\.json$/i.test(name) &&
          !/^(?:.*(?:gemini|bard)[^/]*\/)?(?:MyActivity|我的活动)\.(?:json|html)$/i.test(name)) continue;
      const offset=dir.getUint32(at+42,true), compressed=dir.getUint32(at+20,true), bytes=dir.getUint32(at+24,true);
      const method=dir.getUint16(at+10,true);
      if (dir.getUint16(at+8,true)&1 || ![0,8].includes(method) || compressed>limit) throw Error(unsupported);
      reserve(bytes);
      const header=await view(file,offset,30);
      const start=offset+30+header.getUint16(26,true)+header.getUint16(28,true);
      if (header.getUint32(0,true)!==0x04034b50 || start+compressed>file.size) throw Error(unsupported);
      const stream=file.slice(start,start+compressed).stream();
      const reader=(method===8 ? stream.pipeThrough(new DecompressionStream("deflate-raw")) : stream).getReader();
      const result=new Uint8Array(bytes);
      let cursor=0;
      while (true) {
        const {value,done}=await reader.read();
        if (done) break;
        if (cursor+value.length>bytes) {await reader.cancel();throw Error(unsupported);}
        result.set(value,cursor);
        cursor+=value.length;
      }
      if (cursor!==bytes || crc32(result)!==dir.getUint32(at+16,true)) throw Error("历史记录校验失败，请重新导出。");
      yield {name,text:decode(result)};
    }
  }
  if (!count) throw Error(unsupported);
}
