import { memo, useEffect, useMemo } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { iconLayers, iconPalette } from "./brand";

type Palette = ReturnType<typeof iconPalette>;

function raster(palette: Palette, size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(size / 256, size / 256);
  for (const { d, fill } of iconLayers(palette, size)) {
    ctx.fillStyle = fill;
    ctx.fill(new Path2D(d));
  }
  return ctx;
}

async function applyIcon(palette: Palette) {
  const small = raster(palette, 32);
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    ?? document.head.appendChild(document.createElement("link"));
  link.rel = "icon";
  link.href = small.canvas.toDataURL();
  if (!isTauri()) return;

  const large = raster(palette, 64);
  const rgba = new Uint8Array((32 * 32 + 64 * 64) * 4);
  rgba.set(small.getImageData(0, 0, 32, 32).data);
  rgba.set(large.getImageData(0, 0, 64, 64).data, 32 * 32 * 4);
  await invoke("set_brand_icon", rgba);
}

export const BrandIcon = memo(function BrandIcon({ theme }: { theme?: string }) {
  const palette = useMemo(() => iconPalette(theme), [theme]);
  useEffect(() => {
    // 拖动取色器时，导航栏即时预览，窗口只接收停留后的颜色。
    const id = window.setTimeout(() => {
      void applyIcon(palette).catch(() => console.warn("窗口图标更新失败"));
    }, 80);
    return () => window.clearTimeout(id);
  }, [palette]);
  return (
    <svg viewBox="0 0 256 256" aria-hidden="true">
      {iconLayers(palette, 36).map((layer, i) => <path key={i} {...layer} />)}
    </svg>
  );
});
