import type {Entry} from "./model.ts";
import {batchesFor,parseBatch,scanNote} from "./cardScan.ts";

// Fictional notes used both for the guided example and the offline regression.
// The response is fixed so opening the example never invokes a provider.
function example(id:string,title:string,text:string):Entry{
  return {id,day:"2026-01-01",kind:"知识笔记",text,
    document:{version:1,title,section:"制卡示例",pages:[]}};
}
export const examples=[
  example("example-memory","分页寻址 · 为什么又算成了 2500？",[
    "## 课堂笔记",
    "页大小 1024 字节，逻辑地址 2500。用逻辑地址除以页大小，商是页号，余数是页内偏移。",
    "2500 ÷ 1024 得 2 余 452。查页表，逻辑页 2 映射到物理块 5。",
    "## 这次的错题",
    "我把逻辑页号 2 当成了物理块号，算错成了 2500。",
    "订正时先查页表，再用物理块号乘页大小，加页内偏移。正确的物理地址是 5 × 1024 + 452 = 5572。"
  ].join("\n\n")),
  example("example-camera","摄影笔记 · 光圈和景深",[
    "## 同一朵花，拍两张照片",
    "相机位置不动，保持相同的焦距和对焦距离，分别用 f/8 和 f/2.8 拍摄。",
    "焦距和对焦距离相同时，光圈越大，景深越浅。用 f/2.8 拍摄时，花朵后面的树叶更模糊。"
  ].join("\n\n")),
];
const answers=[
  {source:1,kind:"知识点",question:"怎样从逻辑地址求出页号和页内偏移？",
    answer:"用逻辑地址除以页大小，商是页号，余数是页内偏移。",
    why:"例如 2500 ÷ 1024 得 2 余 452。",quote:"商是页号，余数是页内偏移"},
  {source:1,kind:"错题",question:"页大小为 1024 字节，逻辑地址 2500 所在的页映射到物理块 5。物理地址是多少？",
    answer:"5572。",why:"上次直接用了逻辑页号 2。应先查页表得到物理块号 5，再算 5 × 1024 + 452。",
    mistake:"我把逻辑页号 2 当成了物理块号，算错成了 2500。",quote:"正确的物理地址是 5 × 1024 + 452 = 5572"},
  {source:2,kind:"知识点",question:"保持焦距和对焦距离不变，光圈从 f/8 开到 f/2.8，景深怎样变化？",
    answer:"景深变浅。",why:"光圈变大，清晰范围缩小，背景更模糊。",quote:"焦距和对焦距离相同时，光圈越大，景深越浅"}
];
export function exampleCards(){
  const batch=batchesFor(examples.map(n=>scanNote(n)!))[0];
  return parseBatch(batch,JSON.stringify({items:answers})).cards;
}
