import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// 可选造型仅在本机存在，未安装造型包时仍可用内置伙伴。
export default defineConfig({
  worker: { format: "es" },
  // 小字体也随应用本地加载，避免内联字体被桌面端的内容安全策略拦截。
  build: {
    assetsInlineLimit: (file) =>
      /\.(woff2?|ttf)$/i.test(file) ? false : undefined,
  },
  resolve: {
    alias: {
      "@pet-pack": fileURLToPath(new URL("./src/pet-pack", import.meta.url)),
    },
  },
});
