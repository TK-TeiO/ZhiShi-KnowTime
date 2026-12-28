import { defineConfig } from "vite";

export default defineConfig({
  worker: { format: "es" },
  // 小字体也随应用本地加载，避免内联字体被桌面端的内容安全策略拦截。
  build: {
    assetsInlineLimit: (file) =>
      /\.(woff2?|ttf)$/i.test(file) ? false : undefined,
  },
});
