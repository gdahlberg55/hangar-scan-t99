import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', emptyOutDir: false },
  server: { host: '127.0.0.1', fs: { strict: true } },
  preview: { host: '127.0.0.1' }
})
