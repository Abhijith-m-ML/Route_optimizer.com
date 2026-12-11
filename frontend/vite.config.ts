import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

function resolveBuildMetadata() {
  const envSha =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    process.env.RENDER_GIT_COMMIT ||
    ''
  let shortCommit = envSha ? envSha.slice(0, 7) : ''
  if (!shortCommit) {
    try {
      shortCommit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim()
    } catch {
      shortCommit = 'local'
    }
  }
  const builtAt = new Date().toISOString()
  const stamp = builtAt.replace(/[-:TZ.]/g, '').slice(0, 14)
  const appVersion = `${shortCommit}-${stamp}`
  return { appVersion, shortCommit, builtAt }
}

function vazhikattiPwaVersioningPlugin(meta: { appVersion: string; shortCommit: string; builtAt: string }): Plugin {
  return {
    name: 'vazhikatti-pwa-versioning',
    apply: 'build',
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(__dirname, 'dist')
      const swPath = path.join(outDir, 'sw.js')
      if (fs.existsSync(swPath)) {
        let swContent = fs.readFileSync(swPath, 'utf-8')
        swContent = swContent.replace(
          /const CACHE_VERSION = ['"][^'"]+['"];/,
          `const CACHE_VERSION = 'vazhikatti-${meta.appVersion}';\nconst APP_VERSION = '${meta.appVersion}';`
        )
        fs.writeFileSync(swPath, swContent, 'utf-8')
      }
      const versionPath = path.join(outDir, 'version.json')
      fs.writeFileSync(
        versionPath,
        JSON.stringify(
          {
            version: meta.appVersion,
            commit: meta.shortCommit,
            builtAt: meta.builtAt,
          },
          null,
          2
        ),
        'utf-8'
      )
    },
  }
}

const buildMeta = resolveBuildMetadata()

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  base: mode === 'android' ? '/' : './',
  envPrefix: mode === 'android' ? [] : 'VITE_',
  build: {
    outDir: mode === 'android' ? 'dist-android' : 'dist',
  },
  define: {
    __APP_VERSION__: JSON.stringify(buildMeta.appVersion),
    __APP_COMMIT__: JSON.stringify(buildMeta.shortCommit),
    __APP_BUILD_TIME__: JSON.stringify(buildMeta.builtAt),
  },
  plugins: [
    tailwindcss(),
    react(),
    ...(mode === 'android' ? [] : [vazhikattiPwaVersioningPlugin(buildMeta)]),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
}))
