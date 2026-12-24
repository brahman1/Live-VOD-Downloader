import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The packaged window only runs its own script and never talks to the network itself:
// thumbnails are the one thing it loads from outside. Not applied to the dev server,
// which needs inline scripts and a websocket for hot reload.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https: http:",
  "font-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const contentSecurityPolicy = (): Plugin => ({
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: html => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

// Rules shared with the main process, which loads its files with require().
const sharedRules = (): Plugin => ({
  name: 'shared-rules',
  transform: (code, id) => (/\/electron\/watched-channels\.js(\?|$)/.test(id) ? { code: code.replace(/module\.exports = (\{[^}]*\});/, 'export $1;'), map: null } : undefined),
});

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), contentSecurityPolicy(), sharedRules()],
  base: './', // important for electron to use relative paths
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: './index.html'
    }
  }
});
