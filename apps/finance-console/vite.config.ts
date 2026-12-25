import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import {
  OPEN_CODE_GO_PROXY_PREFIX,
  OPEN_CODE_GO_PROXY_TARGET,
  rewriteOpenCodeGoProxyPath,
} from './src/domain/ai-proxy'

export default defineConfig(({ mode }) => {
  const aiProxy = {
    [OPEN_CODE_GO_PROXY_PREFIX]: {
      target: OPEN_CODE_GO_PROXY_TARGET,
      changeOrigin: true,
      rewrite: rewriteOpenCodeGoProxyPath,
    },
  }

  return {
    base: './',
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: 5190,
      strictPort: true,
      proxy: {
        ...aiProxy,
        '/api': {
          target: loadEnv(mode, process.cwd(), 'FINANCE_CONSOLE_').FINANCE_CONSOLE_API_TARGET || 'http://127.0.0.1:8000',
          changeOrigin: true,
          // The configured backend certificate can differ from the proxy host.
          secure: false,
        },
      },
    },
    preview: { host: '127.0.0.1', port: 4190, strictPort: true, proxy: aiProxy },
  }
})
