import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const page = (name) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  server: {
    port: 5173,
    // En desarrollo, /api va al back local. En Vercel lo hará un rewrite hacia el VPS.
    proxy: { '/api': 'http://127.0.0.1:3001' }
  },
  build: {
    rollupOptions: { input: { app: page('index.html'), secuencia: page('secuencia.html') } }
  }
});
