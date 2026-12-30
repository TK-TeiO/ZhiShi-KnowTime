import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  Maximize2,
  ImageOff,
  MoveHorizontal,
  Crop,
  X,
} from "lucide-react";
import type { Photo } from "./richBlocks";
import { PhotoCrop, PhotoView } from "./PhotoCrop";

// 只解码本机位图，统一重新编码 PNG。原路径、相机信息与远程地址都不进入笔记。
export async function localImage(file: File) {
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type))
    throw Error("请选择 PNG、JPEG 或 WebP 格式的图片。");
  if (file.size > 20 * 1024 * 1024) throw Error("单张原图不能超过 20 MB。");
  const bitmap = await createImageBitmap(file);
  try {
    if (
      !bitmap.width ||
      !bitmap.height ||
      bitmap.width * bitmap.height > 40000000
    )
      throw Error("图片像素过多，请缩小后再插入。");
    const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("暂时无法处理这张图片。");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/png");
    if (
      !data.startsWith("data:image/png;base64,") ||
      data.length > 16 * 1024 * 1024
    )
      throw Error("图片处理后仍过大，请缩小后再插入。");
    return data;
  } finally {
    bitmap.close();
  }
}

type Props = {
  photo: Photo;
  src?: string;
  change?: (p: Photo, continuous?: boolean) => void;
  blur?: () => void;
};
export function NoteImage({ photo, src, change, blur }: Props) {
  const frame = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const [wide, zoom] = useState(false);
  const [cropping, crop] = useState(false);
  useLayoutEffect(() => {
    if (wide) dialog.current?.showModal();
  }, [wide]);
  const [failed, fail] = useState(false);
  const drag = useRef<
    | { x: number; initial: Photo; mode: "move" | "size"; width: number }
    | undefined
  >(undefined);
  const { alt, width, caption, position } = photo;
  const missing = !src || failed || !src.startsWith("data:image/png;base64,");
  function start(e: PointerEvent<HTMLButtonElement>, mode: "move" | "size") {
    if (!change || !frame.current || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      x: e.clientX,
      initial: photo,
      mode,
      width: frame.current.clientWidth,
    };
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || !change || !e.currentTarget.hasPointerCapture(e.pointerId))
      return;
    const dx = ((e.clientX - d.x) * 100) / d.width;
    const p = d.initial;
    const limit = (v: number, min = 0) =>
      Math.max(min, Math.min(100, Math.round(v)));
    if (d.mode === "move")
      change(
        {
          ...p,
          position: limit(p.position + (100 * dx) / Math.max(1, 100 - p.width)),
        },
        true,
      );
    else {
      const k = p.position / 100;
      const adjusted = limit(p.width + (k > 0.5 ? -dx / k : dx / (1 - k)), 15);
      change({ ...p, width: adjusted }, true);
    }
  }
  function end() {
    drag.current = undefined;
    blur?.();
  }
  const alignment = [
    ["图片左对齐", 0, AlignLeft],
    ["图片居中", 50, AlignCenter],
    ["图片右对齐", 100, AlignRight],
  ] as const;
  const handle = (mode: "size" | "move") => (
    <button
      type="button"
      className={mode === "move" ? "ni-move" : "ni-resize"}
      data-side={position > 50 ? "left" : "right"}
      title={mode === "move" ? "左右拖动图片" : "拖动调整图片宽度"}
      disabled={mode === "move" && width === 100}
      onPointerDown={(e) => start(e, mode)}
      onPointerMove={move}
      onLostPointerCapture={end}
      onKeyDown={(e) => {
        if (!change || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        const delta = e.key === "ArrowLeft" ? -5 : 5;
        if (mode === "move")
          change({
            ...photo,
            position: Math.max(0, Math.min(100, position + delta)),
          });
        else
          change({
            ...photo,
            width: Math.max(
              15,
              Math.min(100, width + (position > 50 ? -delta : delta)),
            ),
          });
      }}
    >
      {mode === "move" ? <MoveHorizontal /> : <span />}
    </button>
  );
  return (
    <figure className="ni-photo" data-note-photo={photo.id}>
      {change && (
        <div className="nr-actions">
          {alignment.map(([name, pos, Icon]) => (
            <button
              key={name}
              title={name}
              aria-label={name}
              aria-pressed={position === pos}
              onClick={() => change({ ...photo, position: pos })}
            >
              <Icon />
            </button>
          ))}
          <i />
          <label>
            宽度
            <input
              aria-label="图片宽度"
              type="range"
              min={15}
              max={100}
              value={width}
              onChange={(e) =>
                change({ ...photo, width: +e.target.value }, true)
              }
              onPointerUp={blur}
              onBlur={blur}
            />
            <output>{width}%</output>
          </label>
          <span className="spacer" />
          <button disabled={missing} onClick={()=>crop(true)} title="调整显示范围，保留完整原图">
            <Crop/>{photo.crop?"重新裁剪":"裁剪"}
          </button>
          <button
            onClick={() => change({ ...photo, position: 50, width: 100 })}
          >
            铺满
          </button>
        </div>
      )}
      <div ref={frame} className="ni-frame">
        {missing ? (
          <span className="ni-missing">
            <ImageOff />
            图片不可用{alt && " · " + alt}
          </span>
        ) : (
          <div
            className="ni-inner"
            style={{
              width: width + "%",
              marginLeft: ((100 - width) * position) / 100 + "%",
            }}
          >
            <button
              type="button"
              className="ni-open"
              title="放大图片"
              onClick={() => zoom(true)}
            >
              <PhotoView src={src} crop={photo.crop} alt={alt || caption || "笔记图片"} onError={()=>fail(true)}/>
              <Maximize2 />
            </button>
            {change && (
              <>
                {handle("move")}
                {handle("size")}
              </>
            )}
          </div>
        )}
      </div>
      {change ? (
        <div className="ni-fields">
          <input
            aria-label="图片说明"
            placeholder="添加图注"
            maxLength={360}
            value={caption}
            onChange={(e) =>
              change({ ...photo, caption: e.target.value }, true)
            }
            onBlur={blur}
          />
          <input
            aria-label="图片替代文字"
            placeholder="替代文字"
            maxLength={240}
            value={alt}
            onChange={(e) => change({ ...photo, alt: e.target.value }, true)}
            onBlur={blur}
          />
        </div>
      ) : (
        caption && <figcaption>{caption}</figcaption>
      )}
      {!missing && change && cropping && <PhotoCrop src={src} initial={photo.crop}
        close={()=>crop(false)} apply={region=>{crop(false);change({...photo,crop:region})}}/>}
      {!missing && wide && (
        <dialog
          onClose={() => zoom(false)}
          ref={dialog}
          className="ni-zoom"
          aria-label="查看笔记图片"
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            if (e.currentTarget === e.target) dialog.current?.close();
          }}
        >
          <button
            title="关闭图片"
            aria-label="关闭图片"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
          <PhotoView src={src} crop={photo.crop} alt={alt || caption || "笔记图片"} large/>
          {caption && <p>{caption}</p>}
        </dialog>
      )}
    </figure>
  );
}
