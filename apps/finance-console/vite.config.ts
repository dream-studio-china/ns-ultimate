import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5190,
    strictPort: true,
    proxy: {
      '/api': {
        target: loadEnv(mode, process.cwd(), 'FINANCE_CONSOLE_').FINANCE_CONSOLE_API_TARGET || 'http://127.0.0.1:8000',
        changeOrigin: true,
        // The configured backend certificate can differ from the proxy host.
        secure: false,
      },
    },
  },
  preview: { host: '127.0.0.1', port: 4190, strictPort: true },
}))
