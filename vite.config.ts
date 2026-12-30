import { defineConfig } from "vite";
import { cpSync } from "node:fs";

export default defineConfig({
  plugins: [{
    name: "offline-pdf-resources",
    apply: "build",
    writeBundle() {
      for (const dir of ["cmaps","standard_fonts","wasm","iccs","LICENSE"])
        cpSync("node_modules/pdfjs-dist/"+dir,"dist/pdf/"+dir,{recursive:true});
    },
  }],
  worker: { format: "es" },
  // 小字体也随应用本地加载，避免内联字体被桌面端的内容安全策略拦截。
  build: {
    assetsInlineLimit: (file) =>
      /\.(woff2?|ttf)$/i.test(file) ? false : undefined,
  },
});
