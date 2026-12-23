// Gerçek sürümü (web + API) Vercel'in beklediği klasör düzeninde hazırlar: .vercel/output
//   npm run build:vercel -w @diyetgo/server
// Demo sürümü bunu kullanmaz; o, kökteki vercel.json ile yalnızca web'i derler.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const server = fileURLToPath(new URL('..', import.meta.url))
const root = fileURLToPath(new URL('../../..', import.meta.url))
const output = `${server}.vercel/output`
const func = `${output}/functions/api.func`
const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2))

rmSync(output, { recursive: true, force: true })
mkdirSync(func, { recursive: true })

execFileSync('npm', ['run', 'build', '-w', '@diyetgo/web'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, VITE_DATA_MODE: 'api' },
})
cpSync(`${root}packages/web/dist`, `${output}/static`, { recursive: true })

/** Yaklaşan randevu hatırlatması. `schedule/v1beta` tetikleyicisi işlevi dışarıya kapatır. */
const reminders = `${output}/functions/reminders.func`
mkdirSync(reminders, { recursive: true })
await build({
  entryPoints: [`${server}src/reminders.ts`],
  outfile: `${reminders}/index.js`,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['pg-native', 'cloudflare:sockets'],
  logLevel: 'info',
})
json(`${reminders}/package.json`, { type: 'commonjs' })
json(`${reminders}/.vc-config.json`, {
  runtime: 'nodejs22.x',
  handler: 'index.js',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  regions: ['fra1'],
  maxDuration: 60,
  experimentalTriggers: [{ type: 'schedule/v1beta' }],
})

await build({
  entryPoints: [`${server}src/vercel.ts`],
  outfile: `${func}/index.js`,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['pg-native', 'cloudflare:sockets'],
  logLevel: 'info',
})
json(`${func}/package.json`, { type: 'commonjs' })
json(`${func}/.vc-config.json`, {
  runtime: 'nodejs22.x',
  handler: 'index.js',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  regions: ['fra1'],
  maxDuration: 120,
})
json(`${output}/config.json`, {
  version: 3,
  schedules: { 'randevu-hatirlatma': { schedule: '*/15 * * * *', function: 'reminders' } },
  routes: [
    {
      src: '/(.*)',
      headers: {
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      },
      continue: true,
    },
    { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/api(/.*)?', dest: '/api' },
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' },
  ],
})

// Şema yalnızca production yayınında güncellenir. Veritabanı henüz bağlı değilse API 503 döner.
if (process.env.VERCEL_ENV === 'production' && process.env.DATABASE_URL) {
  execFileSync('npm', ['run', 'db:migrate'], {
    cwd: server,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL },
  })
}
