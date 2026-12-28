import type { Entry } from "./model";
import type { SavedNote } from "./noteLinks";

export function newKnowledgeNote(day: string, section: string | null): SavedNote {
  return {
    id: "",
    kind: "知识笔记",
    day,
    text: "",
    document: {
      version: 1,
      title: "",
      section: section === null ? "学习笔记" : sectionPath(section),
      pages: [],
    },
  };
}

// 旧手记不带文档。只为编辑器提供标题，用户保存时才写回原记录。
export function readableNote(note: Entry): SavedNote {
  if (note.document) return { ...note, document: note.document };
  const title = (note.question?.trim() || note.text.trim()).split("\n")[0];
  return {
    ...note,
    document: {
      version: 1,
      title: title.trim().slice(0, 60) || "未命名笔记",
      section: "",
      pages: [],
    },
  };
}

export type NoteBranch = {
  path: string;
  name: string;
  count: number;
  children: NoteBranch[];
};

export function sectionPath(section?: string | null) {
  return (section ?? "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/");
}

// null 表示全部，空路径表示未分类。按完整层级匹配，避免「网络」命中「网络安全」。
export function inSection(path: string, scope: string | null) {
  return (
    scope === null ||
    path === scope ||
    (scope !== "" && path.startsWith(scope + "/"))
  );
}

const order = new Intl.Collator("zh-CN", { numeric: true });

export function buildNoteTree(notes: Entry[]) {
  const roots: NoteBranch[] = [];
  const byPath = new Map<string, NoteBranch>();
  let total = 0;
  for (const note of notes) {
    if (note.kind !== "知识笔记") continue;
    total++;
    let siblings = roots;
    let path = "";
    for (const name of sectionPath(note.document?.section).split("/")) {
      path = path ? path + "/" + name : name;
      let node = byPath.get(path);
      if (!node) {
        node = { path, name: name || "未分类", count: 0, children: [] };
        byPath.set(path, node);
        siblings.push(node);
      }
      node.count++;
      siblings = node.children;
    }
  }
  // 保存会将笔记提到列表首位，目录仍按名称排序，未分类放在末尾。
  const compare = (a: NoteBranch, b: NoteBranch) =>
    Number(!a.path) - Number(!b.path) || order.compare(a.name, b.name);
  roots.sort(compare);
  for (const node of byPath.values()) node.children.sort(compare);
  return { roots, byPath, total };
}
