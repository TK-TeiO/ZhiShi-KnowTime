import type { Diagram } from "./diagramSpec.ts";
import type { StudyDocument } from "./studyPages.ts";
import { revisionOf } from "./noteLayout.ts";
import { readNativeSnapshot, type NativeSnapshot } from "./nativeDemoState.ts";
import { readProgramSnapshot, type ProgramSnapshot } from "./programReplay.ts";

// Progress belongs to a particular occurrence, not a title or a code sample.
// Keep it separate from Markdown and from the conversation sent to a model.
export type DemoPoint = { slot: number; source: string; value: NativeSnapshot | ProgramSnapshot };
export type DemoProgress = DemoPoint[];
export type DemoCapture = Map<number, DemoPoint>;
const captures = new WeakMap<object, DemoCapture>();
const maxPerPage = 32;

export function captureFor(owner: object): DemoCapture {
  let views = captures.get(owner);
  if (!views) captures.set(owner, views = new Map());
  return views;
}

// Only for a copy of the very same answer (e.g. editing its tags).
export function shareCapture(from: object, to: object) {
  const current = captures.get(from);
  if (current) captures.set(to, current);
}

export function captured(owner: object): DemoProgress | undefined {
  const current = captures.get(owner);
  if (!current?.size) return;
  return [...current.values()].sort((a, b) => a.slot - b.slot);
}

export function demoSource(spec: Diagram) {
  return spec.kind + "-" + revisionOf(spec.kind === "program" ? spec.html : JSON.stringify(spec));
}

// Desktop JSON may return object keys in sorted order, unlike browser
// storage. All nested replay data is made of ordered tuples, not objects.
export function progressToken(value: DemoPoint["value"]) {
  return JSON.stringify(value, Object.keys(value).sort());
}

export function recordDemo(views: DemoCapture, source: string, slot: number, value: DemoPoint["value"] | undefined) {
  if (!value) views.delete(slot);
  else if (views.has(slot) || views.size < maxPerPage) views.set(slot, {source, slot, value});
}

// Rebuild from an allowlist on both input and output. A stale or malformed
// bookmark can be discarded without losing the lesson itself.
export function validatedProgress(raw: unknown, clips: readonly {spec: Diagram}[]): DemoProgress | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > maxPerPage) return;
  const result: DemoProgress = [];
  const seen = new Set<number>();
  for (const p of raw) {
    if (!p || !Number.isSafeInteger(p.slot) || p.slot < 0 || seen.has(p.slot)) continue;
    const spec = clips[p.slot]?.spec;
    if (!spec || spec.kind === "page-replacement" || p.source !== demoSource(spec)) continue;
    const value = spec.kind === "program" ? readProgramSnapshot(p.value) : readNativeSnapshot(p.value, spec);
    if (value) {
      result.push({slot: p.slot, source: p.source, value});
      seen.add(p.slot);
    }
  }
  return result.length ? result.sort((a, b) => a.slot - b.slot) : undefined;
}

export function savedPoint(progress: DemoProgress | undefined, slot: number, source: string) {
  if (Array.isArray(progress)) return progress.find(p => p?.slot === slot && p.source === source);
}

// 拼接正文时按已有演示数平移新增保存点。容量用完也不挤掉旧进度。
export function appendProgress(prior: DemoProgress | undefined, extra: DemoProgress, offset: number) {
  const room = maxPerPage - (prior?.length ?? 0);
  if (!extra.length || room <= 0) return prior;
  return [...(prior ?? []), ...extra.slice(0, room).map(p => ({ ...p, slot: p.slot + offset }))];
}

export function rememberDemo(doc: StudyDocument, page: number, point: DemoPoint, mirror = false): StudyDocument {
  const {slot} = point;
  const update = (progress?: DemoProgress) => {
    const rest = (progress ?? []).filter(p => p.slot !== slot);
    return [...rest.slice(0, maxPerPage - 1), point].sort((a,b) => a.slot - b.slot);
  };
  // A single-round note shows the same lesson in the main text and its
  // original answer. Keep these two views in sync, never unrelated rounds.
  const paired = mirror && doc.pages.length === 1;
  return {
    ...doc,
    ...(page === -1 || paired ? {demoProgress: update(doc.demoProgress)} : {}),
    ...(page >= 0 || paired ? {pages: doc.pages.map((p,i) => i === page || paired
      ? {...p, demoProgress: update(p.demoProgress)} : p)} : {}),
  };
}
