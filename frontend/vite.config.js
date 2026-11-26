import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In dev, /api and /config.js are proxied to the local backend (npm run start:all in backend/).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8080",
      "/config.js": "http://localhost:8080",
    },
  },
  build: {
    chunkSizeWarningLimit: 1500,
  },
});
