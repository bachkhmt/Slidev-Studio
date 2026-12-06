import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/main.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'electron/preload.ts'),
          webview: resolve(__dirname, 'electron/webview-preload.ts')
        },
        // Webview renderers are sandboxed by default. Electron cannot run an
        // ESM preload in a sandboxed renderer, so keep these bundles CommonJS.
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs'
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname),
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'index.html')
        }
      }
    },
    resolve: {
      alias: {
        '@': resolve('src')
      }
    },
    plugins: [
      react(),
      {
        name: 'development-csp',
        transformIndexHtml(html, context) {
          return context.server
            ? html
                .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
                .replace(
                  "connect-src 'self'",
                  "connect-src 'self' ws://localhost:* ws://127.0.0.1:* http://localhost:* http://127.0.0.1:*"
                )
            : html
        }
      }
    ]
  }
})
