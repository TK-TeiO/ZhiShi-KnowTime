import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// 可选造型仅在本机存在，未安装造型包时仍可用内置伙伴。
export default defineConfig({
  resolve: {
    alias: {
      "@pet-pack": fileURLToPath(new URL("./src/pet-pack", import.meta.url)),
    },
  },
});
