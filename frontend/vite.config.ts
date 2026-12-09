import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { build, type Plugin, type ResolvedConfig } from 'vite'

/** Node global; avoids pulling in @types/node for one variable. */
declare const process: { env: Record<string, string | undefined> }

/**
 * Builds `src/lib/pwa/sw.ts` into one classic script, `<outDir>/sw.js`, after the main build finishes.
 * It calls Vite's own `build()` with `configFile: false`, so the nested build never loads this plugin;
 * the `building` flag guards against re-entry anyway. Each build gets a fresh cache version.
 */
function bloomlyServiceWorker(): Plugin {
  let resolved: ResolvedConfig | undefined
  let building = false
  return {
    name: 'bloomly-sw',
    apply: 'build',
    configResolved(config) {
      resolved = config
    },
    async closeBundle() {
      if (building || !resolved) return
      building = true
      try {
        const root = resolved.root
        await build({
          configFile: false,
          root,
          mode: resolved.mode,
          logLevel: 'warn',
          publicDir: false,
          define: { __SW_CACHE_VERSION__: JSON.stringify(Date.now().toString(36)) },
          build: {
            outDir: resolved.build.outDir,
            emptyOutDir: false,
            copyPublicDir: false,
            minify: true,
            sourcemap: false,
            lib: {
              entry: `${root}/src/lib/pwa/sw.ts`,
              name: 'BloomlySw',
              formats: ['iife'],
              fileName: () => 'sw.js',
            },
          },
        })
      } finally {
        building = false
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), bloomlyServiceWorker()],
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.BLOOMLY_API ?? 'http://localhost:8090', changeOrigin: true } },
    // Under Vitest only: the project root plus the backend folder holding BunnyItems.java, which the catalog sync
    // test reads (test/bunny-catalog.test.ts). A directory is needed because Vite also checks the `?raw` id against
    // the list. The dev server keeps Vite's default allow list.
    fs: { allow: process.env.VITEST ? ['.', '../backend/src/main/java/com/bloomly/web'] : undefined },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // The full suite runs about 2,500 tests with lazy-loaded pages; on a busy machine single tests can pass 5 s.
    testTimeout: 20_000,
    // Only bunny.css is processed: `false` blanks `bunny.css?raw`, which the static motion check in
    // test/bunny-character.test.tsx reads (Requirements 3.8, 3.9). Other stylesheets stay skipped.
    css: { include: [/bunny\.css/] },
  },
})
