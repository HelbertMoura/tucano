#!/usr/bin/env node
// Brings meowcaller (WhatsApp calls for whatsmeow, MIT) into native/whatsapp/meowcaller, at one pinned commit.
//
//   node scripts/meowcaller.mjs            the commit in native/whatsapp/meowcaller/UPSTREAM
//   node scripts/meowcaller.mjs <commit>   another one, which becomes the pinned one
//
// It is a copy, not a Go dependency: since September 2026 meowcaller imports a fork of whatsmeow
// (polymorfa/hypermeow), whose types are not whatsmeow's, and Go refuses to replace one module by another
// with a different name (github.com/purpshell/meowcaller/issues/55). Only the import paths change here, by this
// script: never edit the copy by hand. Its tests need 7 MB of recorded audio, so they run here, before the copy
// is made, against the whatsmeow of native/whatsapp/go.mod; they are not copied.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

const REPO = 'https://github.com/purpshell/meowcaller'
const MODULE = 'github.com/eduwxyz/tucano/native/whatsapp'
const DROP = ['.git', '.github', 'audio', 'docs', 'datasheets', 'e2e', 'examples', 'scripts', join('diag', 'extension'), join('diag', 'extension-server')]

const app = join(import.meta.dirname, '..', 'native', 'whatsapp')
const out = join(app, 'meowcaller')
const pin = join(out, 'UPSTREAM')
const commit = process.argv[2] ?? (existsSync(pin) ? readFileSync(pin, 'utf8').match(/[0-9a-f]{40}/)?.[0] : undefined)
if (!/^[0-9a-f]{40}$/.test(commit ?? '')) {
  console.error('usage: node scripts/meowcaller.mjs <the full commit hash>')
  process.exit(2)
}

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
const tmp = mkdtempSync(join(tmpdir(), 'meowcaller-'))
try {
  const git = (...args) => execFileSync('git', args, { cwd: tmp, stdio: ['ignore', 'ignore', 'inherit'] })
  git('init', '-q')
  git('fetch', '-q', '--depth', '1', REPO, commit)
  git('checkout', '-q', 'FETCH_HEAD')
  for (const d of DROP) rmSync(join(tmp, d), { recursive: true, force: true })
  for (const f of walk(tmp).filter((f) => f.endsWith('.go'))) {
    const text = readFileSync(f, 'utf8')
    const mine = text
      .replaceAll('github.com/polymorfa/hypermeow', 'go.mau.fi/whatsmeow')
      .replaceAll('github.com/polymorfa/libsignal-protocol-go', 'go.mau.fi/libsignal')
      .replace(/^(\s*(?:\w+\s+|_\s+)?)"github\.com\/purpshell\/meowcaller(\/[^"]*)?"/gm, (_, lead, path) => `${lead}"${MODULE}/meowcaller${path ?? ''}"`)
      .replace(/^import "github\.com\/purpshell\/meowcaller(\/[^"]*)?"/gm, (_, path) => `import "${MODULE}/meowcaller${path ?? ''}"`)
    if (mine !== text) writeFileSync(f, mine)
  }
  for (const f of ['go.mod', 'go.sum']) rmSync(join(tmp, f))
  rmSync(out, { recursive: true, force: true })
  cpSync(tmp, out, { recursive: true, filter: (f) => !f.endsWith('.DS_Store') })
  console.log('running its tests against this whatsmeow…')
  execFileSync('go', ['test', './meowcaller/...'], { cwd: app, stdio: 'inherit' })
  for (const f of walk(out)) {
    const rel = relative(out, f)
    if (rel.endsWith('_test.go') || rel.includes('testdata') || !/\.(go|bin)$|^LICENSE$/.test(rel)) rmSync(f)
  }
  const empty = (dir) => readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    if (!e.isDirectory()) return
    empty(join(dir, e.name))
    if (!readdirSync(join(dir, e.name)).length) rmSync(join(dir, e.name), { recursive: true })
  })
  empty(out)
  writeFileSync(pin, `meowcaller, ${REPO}\ncommit ${commit}\nCopied by scripts/meowcaller.mjs, which only changes the import paths. Don't edit it here.\n`)
  execFileSync('gofmt', ['-w', out], { stdio: 'inherit' })
  execFileSync('go', ['build', './...'], { cwd: app, stdio: 'inherit' })
  console.log(`meowcaller ${commit.slice(0, 7)} is in ${relative(process.cwd(), out)}`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
