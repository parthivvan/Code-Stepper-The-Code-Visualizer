import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const releasePolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

export default defineConfig({
  base: './',
  plugins: [react(), {
    name: 'release-content-policy',
    apply: 'build',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: releasePolicy }, injectTo: 'head-prepend' }]
    },
  }],
  worker: { format: 'es' },
})
