import { useState, useRef, useEffect } from "react";
import { X, NotebookPen } from "lucide-react";
import { sampleSequence, StudyContent } from "./StudyContent";
import type { Entry } from "./model";

import { bubbleExample } from "./programSample";
import { pizzaExample } from "./pizzaSample";
import { teachingExamples } from "./teachingDemos.ts";
import { timingExample } from "./timingSample";
import { PageSession } from "./PageLab";
import { DemoLesson } from "./DemoSession";
import { captured } from "./demoProgress";
import { savePageViews, type PageViews } from "./pageAnswers";

const originalPages = { frames: 3, references: [1,2,3,1,4,2,5,1,4,5] };
const samples = [
  {
    name: "披萨挑战",
    section: "生活数学/圆的面积",
    title: "披萨挑战 · 一张 12 英寸和两张 8 英寸，哪份更多？",
    question: "同样厚的圆披萨，一张 12 英寸和两张 8 英寸，哪份面积更大？试着找到两边面积相等的组合。",
    spec: undefined,
    program: pizzaExample,
  },
  {
    name: "页面置换",
    section: "计算机/操作系统",
    title: "第 5 步，FIFO 和 LRU 各换出哪一页？",
    question: "3 个页框，依次访问 1、2、3、1、4、2、5、1、4、5。比较 FIFO 与 LRU，再改成 4 个页框试试。",
    spec: { kind: "page-replacement", ruleVersion: 1, ...originalPages, algorithms: ["FIFO","LRU"],
      view: { ...originalPages, step: 4 } },
  },
  {
    name: "同步与异步",
    section: "计算机/操作系统",
    title: "同步与异步 · 同一份工作要花多久？",
    question: "读文件、画表格和填入数据，哪些事可以同时做？",
    spec: undefined,
    program: timingExample,
  },
  {
    name: "烘焙配方",
    section: "生活/烘焙",
    title: "燕麦饼干用量",
    question: "做更多饼干时，哪些量需要一起调整？",
    spec: {
      kind: "scale",
      unit: "块",
      base: 8,
      items: [
        { name: "燕麦片", value: 80, unit: "克" },
        { name: "低筋面粉", value: 40, unit: "克" },
        { name: "黄油", value: 50, unit: "克" },
        { name: "细砂糖", value: 24, unit: "克" },
      ],
    },
  },
  {
    name: "视频制作",
    section: "创作",
    title: "从想法到成片",
    question: "粗剪阶段最值得先检查什么？",
    spec: {
      kind: "steps",
      steps: [
        {
          label: "明确观众",
          detail: "用一句话写下这条短片能帮谁解决什么问题。",
          cells: ["观众", "问题", "收获"],
        },
        {
          label: "拆解分镜",
          detail:
            "把开头的冲突、过程中的证据和结尾的结论各画成一帧，再列出需要补拍的画面。",
          cells: ["开头", "过程", "结尾"],
        },
        {
          label: "剪出节奏",
          detail:
            "先关掉配乐播放一遍粗剪，检查转场有没有打断叙事，再补音效与字幕。",
        },
        {
          label: "发布前复查",
          detail: "在手机上完整看一遍，核对字幕、声音和封面。",
        },
      ],
    },
  },
  {
    name: "出行对比",
    section: "生活/出行",
    title: "三条通勤路线用时",
    question: "哪条路线用时最短？",
    spec: {
      kind: "compare",
      unit: "分钟",
      labels: ["步行接驳地铁", "直达公交", "骑行"],
      values: [32, 45, 36],
    },
  },
  {
    name: "每日趋势",
    section: "生活/观察",
    title: "一周阳台气温",
    question: "哪一天的气温变化最明显？",
    spec: {
      kind: "trend",
      unit: "°C",
      labels: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
      values: [16, 18, 22, 19, 21, 25, 23],
    },
  },
  {
    name: "订单流程",
    section: "工作/流程",
    title: "订制订单如何确认",
    question: "为什么要先确认设计稿再生产？",
    spec: {
      kind: "steps",
      left: "顾客",
      right: "设计工作室",
      steps: [
        {
          label: "提交订制需求",
          from: "left",
          detail: "顾客说明用途、尺寸和数量。",
          states: ["等待方案", "核对资料"],
        },
        {
          label: "发送设计稿",
          from: "right",
          detail: "工作室提交可预览的排版方案，暂不生产。",
          states: ["核对样稿", "等待确认"],
        },
        {
          label: "确认打样",
          from: "left",
          detail: "顾客确认排版、材质与交期，工作室开始打样。",
          states: ["等待样品", "制作样品"],
        },
      ],
    },
  },
  {
    name: "冒泡实验",
    section: "算法/排序",
    title: "冒泡排序 · 追踪相等的两个数",
    question: "交换时，两个相同数字的相对顺序会发生变化吗？",
    spec: undefined,
  },
  {
    name: "三次握手",
    section: "计算机网络",
    title: "TCP 三次握手",
    question: "如果最后的确认报文丢失，哪一端仍在等待？",
    spec: { kind: "tcp" },
  },
  {
    name: "丢包重传",
    section: "计算机网络",
    title: "TCP · 丢包与快速重传",
    question: "TCP 为什么会触发快速重传？",
    spec: null,
  },
  ...teachingExamples.map(sample => ({...sample, program: undefined})),
];
export function Examples({
  close,
  save,
  today,
}: {
  close: () => void;
  save: (note: Entry) => void;
  today: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const [index, choose] = useState(0);
  const views = useRef<PageViews>(new Map()).current;
  const [owners] = useState(() => samples.map(() => ({})));
  const { section, title, question, spec } = samples[index];
  const text =
    spec === undefined
      ? samples[index].program ?? bubbleExample
      : spec
        ? [
            "~~~zhishi-ui",
            JSON.stringify({ zhishi: 1, title, ...spec }),
            "~~~",
          ].join("\n")
        : sampleSequence;
  return (
    <dialog
      ref={ref}
      className="si-examples"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label="智能 UI 示例"
    >
      <header>
        <strong>智能 UI 示例</strong>
        <button aria-label="关闭示例" onClick={close}>
          <X />
        </button>
      </header>
      <div className="si-samples" role="group" aria-label="选择示例">
        {samples.map(({ name }, i) => (
          <button
            key={name}
            aria-pressed={i === index}
            onClick={() => choose(i)}
          >
            {name}
          </button>
        ))}
      </div>
      <PageSession.Provider value={{ read: key => views.get(key), change: (key, view) => views.set(key, view) }}>
        <DemoLesson.Provider value={owners[index]}>
          <StudyContent key={index} text={text} />
        </DemoLesson.Provider>
      </PageSession.Provider>
      <footer>
        <small>{samples[index].program === timingExample ? "试试调到 7 秒，前进 3 步再存笔记" : "本机示例 · 无需联网或配置模型"}</small>
        <button
          className="primary"
          onClick={() => {
            close();
            save({
              id: "",
              day: today,
              kind: "知识笔记",
              text: savePageViews(text, views),
              question,
              document: { version: 1, title, section, pages: [], demoProgress: captured(owners[index]) },
            });
          }}
        >
          <NotebookPen />
          存为笔记
        </button>
      </footer>
    </dialog>
  );
}
