import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: { include: ["vexflow/bravura"] },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith("/fonts/bravura_glyphs.js")) return "staff-glyphs";
        },
      },
    },
  },
  server: {
    port: 8282,
    proxy: {
      "/api": "http://127.0.0.1:8000",
    },
  },
});
