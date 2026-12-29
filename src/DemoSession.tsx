import {
  createContext, useCallback, useContext, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import { BookmarkPlus } from "lucide-react";
import type { Diagram } from "./diagramSpec";
import type { StudyDocument } from "./studyPages";
import {
  captureFor, demoSource, progressToken, recordDemo, savedPoint,
  type DemoPoint, type DemoProgress,
} from "./demoProgress";
import "./demoSession.css";

export const DemoLesson = createContext<object | null>(null);
type Remember = (page: number, point: DemoPoint) => void;
export const DemoNotebook = createContext<{doc: StudyDocument; remember?: Remember} | null>(null);
export const DemoPage = createContext<{page?: number; offset?: number; progress?: DemoProgress}>({});
type Session = {saved?: unknown; inNote: boolean; onSnapshot?: (value: DemoPoint["value"] | undefined) => void};
const ActiveDemo = createContext<Session>({inNote: false});

export function useDemoState<T>() {
  return useContext(ActiveDemo) as {
    saved?: T; inNote: boolean; onSnapshot?: (value: T | undefined) => void;
  };
}

// Chat previews keep their live values out of React's render cycle. In a note
// only an explicit bookmark action updates the normal editable document.
export function DemoBoundary({spec, slot: local, children}: {
  spec: Diagram; slot: number; children: ReactNode;
}) {
  const owner = useContext(DemoLesson);
  const book = useContext(DemoNotebook);
  const {page, offset = 0, progress} = useContext(DemoPage);
  const slot = offset + local;
  const source = useMemo(() => demoSource(spec), [spec]);
  const stored = progress ?? (page === -1 ? book?.doc : page !== undefined ? book?.doc.pages[page] : undefined)?.demoProgress;
  const point = savedPoint(stored, slot, source);
  const remember = page !== undefined && !progress ? book?.remember : undefined;
  const version = useMemo(() => point ? progressToken(point.value) : "", [point]);
  if (spec.kind === "page-replacement" || !(owner || point || (book && page !== undefined))) return <>{children}</>;
  return <DemoInstance key={[page, slot, source, version].join("/")}
    owner={owner} page={page} source={source} slot={slot} point={point} remember={remember}>{children}</DemoInstance>;
}

function DemoInstance({owner, source, slot, point, page, remember, children}: {
  owner: object | null; source: string; slot: number; point?: DemoPoint; page?: number;
  remember?: Remember; children: ReactNode;
}) {
  const views = owner ? captureFor(owner) : undefined;
  const [initial] = useState(() => {
    const fromChat = views?.get(slot);
    return point?.value ?? (fromChat?.source === source ? fromChat.value : undefined);
  });
  const pending = useRef<DemoPoint["value"] | undefined>(undefined);
  const [changed, dirty] = useState(false);
  const onSnapshot = useCallback((value: DemoPoint["value"] | undefined) => {
    if (views) recordDemo(views, source, slot, value);
    else {
      // Restoring the original view cancels a pending edit. Avoid serializing
      // each timer tick when the recorded playback has already advanced.
      if (initial && value && (!("ticks" in value && "ticks" in initial) ||
          value.ticks.length === initial.ticks.length) &&
          progressToken(value) === progressToken(initial)) value = undefined;
      if (!!pending.current !== !!value) dirty(!!value);
      pending.current = value;
    }
  }, [views, slot, source, initial]);
  const context = useMemo(() => ({
    saved: initial, inNote: !owner, onSnapshot: views || remember ? onSnapshot : undefined,
  }), [initial, owner, views, remember, onSnapshot]);
  return <ActiveDemo.Provider value={context}>
    {children}
    {remember && page !== undefined && changed && (
      <div className="demo-bookmark" data-search-ignore>
        <button type="button" onClick={() => {
          if (!pending.current) return;
          remember(page, {source, slot, value: pending.current});
          pending.current = undefined;
          dirty(false);
        }}><BookmarkPlus size={15}/>记住当前进度</button>
        <small>下次打开从这里继续</small>
      </div>
    )}
  </ActiveDemo.Provider>;
}
