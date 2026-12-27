import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// API 端口默认 3000，可用 CSEP_API_PORT 覆盖（本地多项目共存时避免端口冲突）
const apiPort = process.env.CSEP_API_PORT ?? "3000";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // forward /api and /health to the NestJS dev server
      "/api": { target: `http://localhost:${apiPort}`, changeOrigin: true },
      "/health": { target: `http://localhost:${apiPort}`, changeOrigin: true },
    },
  },
});
