import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// base 用相對路徑，GitHub Pages 的子目錄才能正常載入。
export default defineConfig({ base: "./", plugins: [react()], worker: { format: "es" } });
