import { EditableSpan, SegmentChange, TextChange, writableRuns } from "./LiveText";
import { replaceRun } from "./replaceRun";
import { createContext, useContext, memo, useState, type ReactNode } from "react";
import { Copy, Check } from "lucide-react";
import { noteStyles, webAddress } from "./noteProse";
import { markCitations, markExcerpts } from "./knowledgeBase";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import { mathText, photoData, type Assets } from "./richBlocks";
import { Equation } from "./Equation";
import { NoteImage } from "./NoteImage";
import { SmartUI } from "./SmartUI";
import { DemoBoundary } from "./DemoSession";
import { readDiagram, type Diagram } from "./diagramSpec";
import { StudyCode } from "./StudyCode";
import "./knowledge.css";

export const sampleSequence = [
  "时间向下，每段数据 100 字节。观察 ACK 何时开始前进。",
  "~~~zhishi-steps",
  JSON.stringify({
    title: "缺失的 100 字节",
    left: "客户端 A",
    right: "服务器 B",
    steps: [
      [
        "right",
        "ACK = 201",
        "服务器已按序收到前 200 字节，下一个期望字节是 201。",
      ],
      ["left", "SEQ = 201 · 100 字节", "第 201 至 300 字节在途中丢失。", true],
      [
        "left",
        "SEQ = 301 · 100 字节",
        "服务器暂存 301 至 400，但中间仍有缺口。",
      ],
      ["right", "ACK = 201 · 第 1 次重复", "累计确认还停在 201。"],
      ["left", "SEQ = 401 · 100 字节", "服务器继续缓存到 500。"],
      ["right", "ACK = 201 · 第 2 次重复", "前面的空缺仍然存在。"],
      ["left", "SEQ = 501 · 100 字节", "服务器又收到了 501 至 600。"],
      [
        "right",
        "ACK = 201 · 第 3 次重复",
        "在这个例子中，发送方触发快速重传。",
      ],
      [
        "left",
        "重传 SEQ = 201",
        "缺失的 201 至 300 已收到，原先缓存的后续数据也连起来了。",
      ],
      [
        "right",
        "ACK = 601",
        "确认号从 201 跳到 601，因为前 600 字节都已连续到达。",
      ],
    ].map(([from, label, detail, lost], i) => ({
      from,
      label,
      detail,
      lost,
      status: "下一个期望字节 " + (i < 8 ? 201 : 601),
      cells: ["101–200", "201–300", "301–400", "401–500", "501–600"].map(
        (name, n) =>
          name +
          "\n" +
          (n === 0 || i >= 8
            ? "连续"
            : n === 1
              ? i
                ? "缺失"
                : "未到"
              : i >= 2 * n - 2
                ? "暂存"
                : "未到"),
      ),
    })),
  }),
  "~~~",
  "**想一想**　如果 401 至 500 也丢了，补发第一段之后，累计确认号是多少？",
].join("\n");

// 仅将通过结构校验的数据交给本机组件，其他代码块保持原文。
const ReadTable=({children}:{children?:ReactNode})=><div className="nr-table"><table>{children}</table></div>;
function ReadLink({href,children}:{href?:string;children?:ReactNode}){
  const editing=useContext(TextChange);
  const [state,set]=useState("");
  if(!editing || !href || !webAddress(href))return <span>{children}</span>;
  return <span className="np-link" data-address={href} title={href}>{children}
    <button type="button" aria-label="复制链接地址" title={state||"复制链接地址 · "+href}
      onClick={()=>navigator.clipboard.writeText(href).then(()=>set("已复制")).catch(()=>set("请在链接工具中手动复制"))}
      onBlur={()=>set("")}>{state==="已复制"?<Check/>:<Copy/>}</button>
    {state && <small role="status">{state}</small>}
  </span>;
}
const Pictures=createContext<Assets|undefined>(undefined);
const placements = new WeakMap<import("hast").Element, {spec: Diagram; slot: number}>();
function StablePre({node,children}:import("react-markdown").ExtraProps & {children?:ReactNode}){
  const assets=useContext(Pictures);
  const code = node?.children[0];
  if (code?.type !== "element" || code.tagName !== "code")
    return <pre>{children}</pre>;
  const raw = code.children[0];
  if (raw?.type !== "text") return <pre>{children}</pre>;
  const classes = code.properties.className;
  const language = Array.isArray(classes)
    ? classes.find((name) => String(name).startsWith("language-"))
    : undefined;
  if (language === "language-math")
    return <Equation block tex={raw.value.trim()} />;
  if (language === "language-zhishi-image" && assets) {
    const photo = photoData(raw.value);
    if (photo)
      return (
        <NoteImage
          key={photo.id}
          photo={photo}
          src={assets[photo.id]}
        />
      );
  }
  const placement = node && placements.get(node);
  if (placement) return <DemoBoundary key={raw.value} {...placement}><SmartUI spec={placement.spec} /></DemoBoundary>;
  // mdast-util-to-hast 为非空代码补了一个换行，只去掉这一个。
  return (
    <StudyCode
      language={String(language ?? "").slice("language-".length)}
      source={raw.value.replace(/\n$/, "")}
    />
  );
}

function paragraphOffsets(){
  return (tree:import("hast").Root)=>{
    // Count actual diagrams in Markdown source order, including lists and
    // quotations. React may render the same component more than once.
    let slot = 0;
    function visit(parent: import("hast").Root | import("hast").Element) {
      for (const node of parent.children) {
        if (node.type !== "element") continue;
        if (node.tagName !== "pre") { visit(node); continue; }
        const code = node.children[0];
        if (code?.type !== "element" || code.tagName !== "code" || code.children[0]?.type !== "text") continue;
        const classes = code.properties.className;
        const lang = Array.isArray(classes) ? classes.find(s => String(s).startsWith("language-")) : undefined;
        const spec = readDiagram(String(lang ?? "").slice(9), code.children[0].value);
        if (spec) placements.set(node, {spec, slot: slot++});
      }
    }
    visit(tree);
    for(const node of tree.children){
      if(node.type!=="element"||node.position?.start.offset===undefined)continue;
      if(/^(p|h[1-6]|blockquote|ul|ol)$/.test(node.tagName))
        node.properties.dataNoteOffset=node.position.start.offset;
    }
  };
}
export const StudyContent = memo(function StudyContent({
  text,
  assets,
  cite,
  excerpt,
}: {
  excerpt?: (n: number) => ReactNode;
  cite?: (n: number) => ReactNode;
  text: string;
  assets?: Assets;
}) {
  const save=useContext(TextChange), rendered=mathText(text);
  return (
    <Pictures.Provider value={assets}><SegmentChange.Provider value={save?(run,next)=>save(replaceRun(text,rendered,run,next)):undefined}>
    <Markdown
      rehypePlugins={save?[paragraphOffsets,writableRuns]:[paragraphOffsets]}
      remarkPlugins={excerpt ? [gfm, math, markExcerpts, noteStyles] : cite ? [gfm, math, markCitations] : [gfm, math, noteStyles]}
      components={{
        span: EditableSpan,
        img: () => null,
        sup: ({ children }) =>
          excerpt ? excerpt(Number(children)) : cite ? cite(Number(children)) : <sup>{children}</sup>,
        table: ReadTable,
        code: ({ className, children }) =>
          className?.split(" ").includes("math-inline") ? (
            <Equation tex={String(children)} />
          ) : (
            <code className={className}>{children}</code>
          ),
        a: ReadLink,
        pre: StablePre,
      }}
    >
      {rendered}
    </Markdown></SegmentChange.Provider></Pictures.Provider>
  );
});
