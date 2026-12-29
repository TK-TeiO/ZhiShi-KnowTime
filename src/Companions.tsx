import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  Hand,
  PawPrint,
  X,
} from "lucide-react";
import type { Data } from "./model";
import { companionRoster } from "./companionOrder";
import catalog from "./mascots.json";
import { Deepseek, type Pose } from "./Deepseek";
import { fitting, type Outfit } from "./petOutfit";
import { Mortarboard, Rosette } from "./PetAttire";

const poses = { idle: "待机", study: "学习", think: "思考", nap: "小睡" };
export function timerPose(active: Data["active"]): Pose {
  if (!active) return "idle";
  if (active.phase === "rest") return "nap";
  return active.since ? "study" : "think";
}

type Look = {
  id: string;
  name: string;
  kind: "q" | "original";
  variant: string;
  idle: string;
  happy: string;
  study?: string;
  think?: string;
  nap?: string;
};
export type Companion =
  | Look
  | { id: "classic"; name: string; kind: "classic"; variant: string };
const classic: Companion = {
  id: "classic",
  name: "deepseek1号机",
  kind: "classic",
  variant: "经典",
};
// 所有构建共用这一份已审核的造型。缺图时停止加载，不静默退回单角色版。
const images = import.meta.glob<string>("./mascots/*.png", {
  eager: true,
  import: "default",
  query: "?url",
});
function loadLook({ id, name, kind, variant }: (typeof catalog)[number]): Look {
  if (kind !== "q" && kind !== "original") throw Error("伙伴分类无效");
  const image = (pose: Pose | "happy") => {
    const src = images["./mascots/" + id + "-" + pose + ".png"];
    if (!src) throw Error("缺少伙伴造型 " + id + " · " + pose);
    return src;
  };
  return {
    id, name, kind, variant,
    idle: image("idle"),
    happy: image("happy"),
    study: image("study"),
    think: image("think"),
    nap: image("nap"),
  };
}
export const { companions, companionFor, adjacent } =
  companionRoster<Companion>(classic, catalog.map(loadLook));
export function Portrait({
  look,
  happy = false,
  pose = "idle",
  outfit,
}: {
  look: Companion;
  happy?: boolean;
  pose?: Pose;
  outfit?: Outfit;
}) {
  const action = happy ? "happy" : look.kind==="classic"||look[pose] ? pose : "idle";
  const fit = outfit && (outfit.cap||outfit.badge) ? fitting(look.id,action) : undefined;
  const hat = fit && outfit?.cap && <g transform={fit.cap}>
    <Mortarboard fabric={outfit.fabric} brooch={outfit.onCap?outfit.badge:undefined}/>
  </g>;
  const portrait = look.kind==="classic"
    ? <Deepseek happy={happy} pose={happy ? "idle" : pose} headwear={hat}/>
    : (
    <img
      className={"companion-art" + (happy ? " delighted" : "")}
      data-look={look.id}
      alt={
        look.name +
        " · " +
        look.variant +
        " · " +
        (happy ? "招呼" : poses[look[pose] ? pose : "idle"])
      }
      src={happy ? look.happy : (look[pose] ?? look.idle)}
      draggable={false}
    />
  );
  if (!fit || !outfit) return portrait;
  // Scale the whole assembly about its feet. Leave room for the top corner of
  // the mortarboard even when the original portrait fills its square.
  const shrink = outfit.cap ? 100*fit.rise/(200+fit.rise) : 0;
  const label = [outfit.cap && "学士帽", outfit.badge].filter(Boolean).join("、");
  return <span className="dressed" data-action={action} title={label}>
    <span className="dressed-body" style={{inset:shrink+"% "+shrink/2+"% 0"}}>
      {portrait}
      <svg className="attire" viewBox="0 0 200 200" role="img" aria-label={label}>
        {look.kind!=="classic" && hat}
        {outfit.badge && !(outfit.cap && outfit.onCap) &&
          <g transform={fit.badge}><Rosette kind={outfit.badge}/></g>}
      </svg>
    </span>
  </span>;
}

type Prefs = {
  d: Data;
  patch: (data: Partial<Data>) => void;
  awake: boolean;
  resetPosition?: () => void;
  wake: () => void;
  choose: () => void;
};
export function CompanionSettings({
  d,
  patch,
  awake,
  wake,
  choose,
  resetPosition,
}: Prefs) {
  const look = companionFor(d.petId);
  return (
    <section className="companion-settings">
      <header>
        <h2>
          <PawPrint />
          桌面伙伴
        </h2>
        <label className="autoPet">
          <input
            role="switch"
            type="checkbox"
            checked={d.autoPet !== false}
            onChange={(e) => patch({ autoPet: e.currentTarget.checked })}
          />
          开始计时时自动唤醒桌宠
        </label>
      </header>
      <div className="companion-prefs">
        <div className="companion-current">
          <div className="companion-thumb">
            <Portrait look={look} />
          </div>
          <div>
            <strong>{look.name}</strong>
            <small>{look.variant}</small>
          </div>
        </div>
        <div className="companion-options">
          <div className="pet-sizes" role="group" aria-label="桌宠大小">
            {typeof d.petSize==="number"&&<small>自定 {d.petSize} px</small>}
            {(["small", "medium", "large"] as const).map((size, i) => (
              <button
                key={size}
                aria-pressed={(d.petSize ?? "medium") === size}
                onClick={() => patch({ petSize: size })}
              >
                {["小", "中", "大"][i]}
              </button>
            ))}
          </div>
          <small>拖动桌宠四角可自由缩放</small>
          <label>
            <input
              type="checkbox"
              checked={d.petMotion !== false}
              onChange={(e) => patch({ petMotion: e.target.checked })}
            />
            轻轻浮动
          </label>
        </div>
        <div className="companion-actions">
          {companions.length > 1 && (
            <button onClick={choose}>
              <Grid2X2 />
              更换默认伙伴
            </button>
          )}
          {awake && resetPosition && (
            <button onClick={resetPosition} title="移回主屏幕右下角">
              位置复位
            </button>
          )}
          <button className="primary" onClick={wake}>
            {awake ? "收起桌宠" : "唤醒桌宠"}
          </button>
        </div>
      </div>
      <p>
        轻点打招呼，按住拖动可移位，按 Esc
        收起。可在气泡里开始、暂停或结束专注。支持学习动作的伙伴会在专注时写字、暂停时思考、番茄钟休息时小睡。
        {companions.length > 1 && "右键可以更换伙伴。"}唤醒不会截图或调用
        AI，造型不影响问答服务。
      </p>
    </section>
  );
}

export function CompanionPicker({
  current,
  close,
  apply,
}: {
  current: Companion;
  close: () => void;
  apply: (id: string) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [filter, filterBy] = useState("all");
  const [preview, select] = useState(current);
  const [pose, setPose] = useState<Pose>("idle");
  const [greeting, greet] = useState(false);
  const [hover, setHover] = useState("");
  const timer = useRef<number | undefined>(undefined);
  const shown = companions.filter((p) => filter === "all" || p.kind === filter);
  function pick(p: Companion, wave = false) {
    select(p);
    if (p.kind !== "classic" && !p[pose]) setPose("idle");
    window.clearTimeout(timer.current);
    greet(wave || pose === "idle");
    if (!wave && pose !== "idle") return;
    timer.current = window.setTimeout(() => greet(false), 1450);
  }
  function cycle(delta: number) {
    const i = shown.indexOf(preview);
    pick(shown[(i + delta + shown.length) % shown.length]);
  }
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      window.clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    modal.current
      ?.querySelector(".look-list [aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [preview, filter]);
  return (
    <dialog
      className="companion-picker"
      ref={modal}
      aria-label="选择桌面伙伴"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.stopPropagation();
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          cycle(e.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div className="look-shell">
        <header>
          <h2>
            <PawPrint />
            选择桌面伙伴
          </h2>
          <button aria-label="关闭伙伴选择" onClick={close}>
            <X />
          </button>
        </header>
        <div className="look-body">
          <div className="look-stage">
            <div className="look-scenery">
              <button
                className="look-preview"
                onClick={() => pick(preview, true)}
                title="点击打招呼"
              >
                <Portrait look={preview} happy={greeting} pose={pose} />
              </button>
            </div>
            <div className="look-pager">
              <button title="上一款" onClick={() => cycle(-1)}>
                <ChevronLeft />
              </button>
              <div aria-live="polite">
                <b>{preview.name}</b>
                <small>{preview.variant}</small>
              </div>
              <button title="下一款" onClick={() => cycle(1)}>
                <ChevronRight />
              </button>
            </div>
            <div className="look-poses" role="group" aria-label="动作预览">
              {(Object.keys(poses) as Pose[]).map((key) => (
                <button
                  key={key}
                  aria-pressed={pose === key}
                  disabled={preview.kind !== "classic" && !preview[key]}
                  onClick={() => {
                    window.clearTimeout(timer.current);
                    greet(false);
                    setPose(key);
                  }}
                >
                  {poses[key]}
                </button>
              ))}
            </div>
            <button className="look-greet" onClick={() => pick(preview, true)}>
              <Hand />
              打个招呼
            </button>
          </div>
          <div className="look-gallery">
            <div className="look-tabs" role="group" aria-label="造型分类">
              {(
                [
                  ["all", "全部"],
                  ["q", "Q 版"],
                  ["original", "原比例"],
                ] as const
              )
                .filter(
                  ([kind]) =>
                    kind === "all" || companions.some((p) => p.kind === kind),
                )
                .map(([kind, title]) => (
                  <button
                    key={kind}
                    aria-pressed={filter === kind}
                    onClick={() => {
                      filterBy(kind);
                      if (kind !== "all" && preview.kind !== kind)
                        pick(companions.find((p) => p.kind === kind)!);
                    }}
                  >
                    {title}
                  </button>
                ))}
              <span className="spacer" />
              <small>{shown.length} 款造型</small>
            </div>
            <div className="look-list" key={filter}>
              {shown.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-id={p.id}
                  aria-label={p.name + " · " + p.variant}
                  aria-pressed={p.id === preview.id}
                  title={p.name + " · " + p.variant}
                  onMouseEnter={() => setHover(p.id)}
                  onMouseLeave={() => setHover("")}
                  onClick={() => pick(p)}
                >
                  <Portrait look={p} happy={hover === p.id} />
                  <span>{p.kind === "classic" ? "1 号机" : p.name}</span>
                  <small>{p.variant}</small>
                  {p.id === preview.id && (
                    <i>
                      <Check />
                    </i>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
        <footer>
          <small>
            当前伙伴　{current.name} · {current.variant}
          </small>
          <span className="spacer" />
          <button onClick={close}>取消</button>
          <button className="primary" onClick={() => apply(preview.id)}>
            选用伙伴
          </button>
        </footer>
      </div>
    </dialog>
  );
}
