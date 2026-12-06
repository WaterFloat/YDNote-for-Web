import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// 基于配置文件位置解析 root，避免 cwd 不同导致找不到 index.html。
const appDir = dirname(fileURLToPath(import.meta.url));

// Tauri 开发时 Vite 固定端口，与 tauri.conf.json 的 devUrl 一致。
export default defineConfig({
  root: appDir,
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    outDir: resolve(appDir, '../dist'),
    emptyOutDir: true,
  },
});
