import {staticText,pieceFor} from "./excerpts.ts";
import {timeLabel,type Clip} from "./liveMemory.ts";
import {checkSecrets} from "./quickIntake.ts";
import type {Intake} from "./noteIntake.ts";

export const scenes={
  自由提问:{question:"刚才发生了什么？",rule:""},
  网课整理:{
    question:"这段课讲了什么？有哪些易错点？",
    rule:"只根据这段课的可见板书、字幕和所附转写，提炼要点、推导步骤和一个自测问题。公式看不清就标明待核对，不补写未展示的步骤。"
  },
  视频陪看:{
    question:"帮我理清刚才发生的事，别剧透。",
    rule:"只根据本次所选的已播放片段，按顺序解释人物、对白和动作。不要利用作品背景补全剧情、透露后续或猜测结局，无法确定就说明。"
  },
  游戏复盘:{
    question:"刚才的关键决策是什么？下一局可以怎么调整？",
    rule:"只分析正常可见的界面、操作结果和所附转写。区分可见事实和推测，给一条可练习的改进建议。不推断隐藏位置或提供自动操作。"
  }
};
export type Scene=keyof typeof scenes;
export type SegmentAnswer={text:string;range:string;scene:Scene};
export function segmentRange(started:number,at:number,seconds:number,clip?:Pick<Clip,"start"|"end">){
  return timeLabel((clip?.start??at-seconds*1000)-started)+"–"+timeLabel((clip?.end??at)-started);
}
export function sceneQuestion(scene:Scene,question:string){
  return scene==="自由提问"?question:scene+" · "+scenes[scene].rule+"\n只用纯文字简短回答。材料不足时请指出缺少的信息。\n"+question.trim();
}
export function addSegment(text:string,result:SegmentAnswer){
  const block="【共享 "+result.range+"】\n"+staticText(result.text);
  if(text.includes(block))throw Error("这段回答已在草稿中。");
  const next=[text.trim(),block].filter(Boolean).join("\n\n");
  if(next.length>20000)throw Error("草稿超过两万字，请先保存已有内容。");
  return next;
}
export function sceneNote(scene:Scene,title:string,text:string):Intake{
  const name=staticText(title).replace(/\s+/g," ");
  const piece=pieceFor(text,"内置问答");
  if(!name||name.length>100||!piece.answer||text.length>20000)throw Error("请检查标题和正文长度。");
  checkSecrets(name);checkSecrets(text);
  return {title:name,category:"实时陪伴",tags:[scene],pieces:[piece]};
}
