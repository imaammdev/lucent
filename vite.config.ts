import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const r = (p: string) => resolve(import.meta.dirname, p);
const port = Number(process.env.PORT) || 2222;
// Public hostname served through the tunnel (vite blocks unknown Host headers).
const allowedHosts = ['lucent.youget.ai'];
const pages = {
  main: r('site/index.html'),
  docs: r('site/docs/index.html'),
  examples: r('site/examples/index.html'),
  view: r('site/examples/view.html'),
};

export default defineConfig({
  root: r('site'),
  publicDir: r('site/public'),
  resolve: {
    alias: [
      { find: /^lucent3d\/shader$/, replacement: r('src/shader/index.ts') },
      { find: /^lucent3d\/kit$/, replacement: r('src/kit/index.ts') },
      { find: /^lucent3d$/, replacement: r('src/index.ts') },
    ],
  },
  server: { port, strictPort: true, host: true, allowedHosts },
  preview: { port, strictPort: true, host: true, allowedHosts },
  build: {
    outDir: r('dist-site'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: { input: pages },
  },
});
