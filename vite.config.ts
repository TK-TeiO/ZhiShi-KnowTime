import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// 在扫描前切换目录，避免无桌宠版生成未引用的本地图片。
export default defineConfig(({ mode }) => ({
  resolve: {
    alias: {
      "@pet-pack": fileURLToPath(
        new URL(
          mode === "lite" ? "./src/empty-pack" : "./src/pet-pack",
          import.meta.url,
        ),
      ),
    },
  },
}));
