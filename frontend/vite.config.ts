import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Local development: /api → backend (npm run dev:backend, port 3000)
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    proxy: { "/api": "http://127.0.0.1:3000" },
  },
});
