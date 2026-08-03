import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: "/MiaoMiao-IELTS-Reader/",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon-192.png", "icon-512.png"],
      manifest: {
        name: "MiaoMiao IELTS Reader",
        short_name: "妙妙雅思",
        description: "设备本地保存的雅思单词筛选、听读与复习工具",
        theme_color: "#2388d8",
        background_color: "#f6fbff",
        display: "standalone",
        start_url: "/MiaoMiao-IELTS-Reader/",
        scope: "/MiaoMiao-IELTS-Reader/",
        lang: "zh-CN",
        icons: [
          { "src": "icon-192.png", "sizes": "192x192", "type": "image/png" },
          { "src": "icon-512.png", "sizes": "512x512", "type": "image/png" }
        ]
      },
      workbox: {
        navigateFallback: "index.html",
        globPatterns: ["**/*.{js,css,html,png,json,webmanifest}"]
      }
    })
  ],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: true,
    globals: true
  }
});
