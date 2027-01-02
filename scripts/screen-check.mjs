#!/usr/bin/env node
// Tucano on screen, tried for real on the machine it runs on: the built app, a browser with a long page, and
// the system's own keyboard and mouse. Windows and Linux (X11); .github/workflows/screen.yml runs it on both.
//
//   npm run build && node scripts/screen-helper.mjs <os> <arch> && node scripts/screen-check.mjs [folder for the pictures]
//
// Linux needs xdotool and ImageMagick (`import`), a window manager and AT-SPI; with no compositor it tries the
// area drawn on the picture of the screen. It takes over the mouse.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'

const win = process.platform === 'win32'
const out = resolve(process.argv[2] ?? 'screen-check')
mkdirSync(out, { recursive: true })
const dir = mkdtempSync(join(tmpdir(), 'tucano-screen-check-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (what, f, ms = 15_000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await f()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out: ${what}`)
    await wait(50)
  }
}
const failed = []
const check = (what, ok, saw) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `\n     saw ${JSON.stringify(saw)?.slice(0, 600)}`}`)
  if (!ok) failed.push(what)
}

// ---------- the person's hands ----------
// One PowerShell for the whole run: starting one takes a second.
const ps = win && spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { stdio: ['pipe', 'pipe', 'inherit'] })
let psSeq = 0
const shell = (code) => new Promise((done) => {
  const mark = `done-${++psSeq}`
  let said = ''
  const on = (d) => (said += d).includes(mark) && (ps.stdout.off('data', on), done(said.split(mark)[0].trim()))
  ps.stdout.on('data', on)
  ps.stdin.write(`${code}; Write-Output '${mark}'\n`)
})
if (win) await shell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; Add-Type -Name H -Namespace T -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f,int x,int y,uint d,System.UIntPtr e); [DllImport("user32.dll")] public static extern void keybd_event(byte k,byte s,uint f,System.UIntPtr e); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n);'; [T.H]::SetProcessDPIAware() | Out-Null`)
const x = (...a) => execFileSync('xdotool', a.map(String))
const move = async (px, py) => (win ? shell(`[T.H]::SetCursorPos(${Math.round(px)},${Math.round(py)}) | Out-Null; [T.H]::mouse_event(1,1,0,0,[UIntPtr]::Zero); [T.H]::mouse_event(1,-1,0,0,[UIntPtr]::Zero)`) : x('mousemove', Math.round(px), Math.round(py)))
const button = async (down) => (win ? shell(`[T.H]::mouse_event(${down ? 2 : 4},0,0,0,[UIntPtr]::Zero)`) : x(down ? 'mousedown' : 'mouseup', 1))
const glide = async (a, b) => {
  for (let i = 1; i <= 12; i++) {
    await move(a.x + ((b.x - a.x) * i) / 12, a.y + ((b.y - a.y) * i) / 12)
    await wait(25)
  }
}
const click = async (p) => (await glide({ x: p.x - 40, y: p.y - 30 }, p), await wait(250), await button(true), await wait(40), button(false))
const VK = { ctrl: 0x11, shift: 0x10, space: 0x20, esc: 0x1b }
const press = async (...keys) =>
  win
    ? shell([...keys.map((k) => `[T.H]::keybd_event(${VK[k]},0,0,[UIntPtr]::Zero)`), ...keys.toReversed().map((k) => `[T.H]::keybd_event(${VK[k]},0,2,[UIntPtr]::Zero)`)].join('; '))
    : x('key', keys.map((k) => (k === 'esc' ? 'Escape' : k)).join('+'))
const front = async () => (win ? shell(`$s=New-Object System.Text.StringBuilder 200; [T.H]::GetWindowText([T.H]::GetForegroundWindow(), $s, 200) | Out-Null; Write-Output $s.ToString()`) : '')
const photo = async (name) => {
  const file = join(out, `${process.platform}-${name}.png`)
  if (win) await shell(`$b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Left,$b.Top,0,0,$i.Size); $i.Save('${file}'); $g.Dispose(); $i.Dispose()`)
  else execFileSync('import', ['-window', 'root', file])
}

// ---------- a browser, with a page longer than the screen ----------
const page = `<!doctype html><meta charset="utf-8"><title>Conversation</title><style>body{margin:0;height:100vh;display:flex;flex-direction:column;font:18px sans-serif}main{flex:1;overflow:auto}p{margin:14px 40px;width:560px}textarea{margin:16px 40px;height:80px;width:560px;font:inherit}</style>
<main>${Array.from({ length: 400 }, (_, i) => `<p id="m${i + 1}">Message ${i + 1}: the order ${1000 + i} is late</p>`).join('')}</main><textarea aria-label="Reply">thanks for writting</textarea>
<script>document.getElementById('m200').scrollIntoView({block:'center'})
const where=(e)=>{const r=e.getBoundingClientRect(),k=devicePixelRatio,bx=(outerWidth-innerWidth)/2;return{x:(screenX+bx+r.x)*k,y:(screenY+outerHeight-innerHeight-bx+r.y)*k,w:r.width*k,h:r.height*k}}
setInterval(()=>fetch('/at',{method:'POST',body:JSON.stringify({a:where(m200),b:where(m202),field:where(document.querySelector('textarea')),value:document.querySelector('textarea').value,clicks:window.clicks||0})}),150)
addEventListener('mousedown',()=>{window.clicks=(window.clicks||0)+1},true)</script>`
let at
const server = createServer((req, res) => {
  if (req.method !== 'POST') return res.setHeader('content-type', 'text/html').end(page)
  let body = ''
  req.on('data', (d) => (body += d)).on('end', () => ((at = JSON.parse(body)), res.end()))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`
const browser = win
  ? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((f) => existsSync(f))
  : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((f) => existsSync(f))
let chrome
const openPage = () => (chrome = spawn(browser, [`--user-data-dir=${join(dir, 'chrome')}`, '--no-first-run', '--no-default-browser-check', ...(win ? [] : ['--no-sandbox']), '--window-position=40,20', '--window-size=900,660', `--app=${url}`], { stdio: 'ignore' }))

// ---------- Tucano ----------
const app = await _electron.launch({ ...(process.env.ELECTRON_PATH ? { executablePath: process.env.ELECTRON_PATH } : {}), args: [resolve('.'), ...(win ? [] : ['--no-sandbox'])], env: { ...process.env, TUCANO_DATA: join(dir, 'data'), TUCANO_SCREEN_TEST: '1' }, timeout: 60_000 })
const proc = app.process()
proc.stderr?.on('data', (d) => /screen/.test(String(d)) && process.stderr.write(d))
proc.stdout?.on('data', (d) => /screen/.test(String(d)) && process.stdout.write(d))
const main = (f, arg) => app.evaluate(f, arg)
try {
  const state = await until('the shortcut is on', () => main(() => { const s = globalThis.tucanoScreenAsk?.state(); return s?.running ? s : undefined }), 60_000)
  check('starts on, with Ctrl+Shift+Space', state.on && state.hotkey === 'ctrl+shift+space' && !state.error, state)
  check('found the program that reads the screen', state.platform === (win ? 'windows' : 'x11'), state)
  await main(() => {
    const s = globalThis.tucanoScreenAsk
    const send = s.ensureBar().webContents
    const real = send.send.bind(send)
    send.send = (ch, p) => {
      if (ch === 'ask:picked') globalThis.pickedAt = Date.now()
      if (ch === 'ask:show') globalThis.seen = { ...p, image: p.image && { width: p.image.width, height: p.image.height }, icon: !!p.icon }
      return real(ch, p)
    }
  })
  const seen = () => main(() => globalThis.seen)
  const fresh = async (act, ok) => {
    await main(() => { globalThis.seen = undefined })
    await act()
    return until('what was read', async () => { const s = await seen(); return s && !s.pending && ok(s) ? s : undefined }, 8000).catch(seen)
  }
  const opening = () => main(() => new Promise((r) => globalThis.tucanoScreenAsk.ensureBar().once('show', () => r(Date.now()))))
  const visible = () => main(() => globalThis.tucanoScreenAsk.barVisible())
  // The pictures are for people: the light leaves them only in the one that goes to the agent.
  const showLight = () => main(() => { for (const w of globalThis.tucanoScreenAsk.overlays.values()) w.setContentProtection(false) })
  // Linux: the session's accessibility is off on most of them, and the balloon asks for it.
  if (!state.accessibility) {
    const asks = await fresh(() => press('ctrl', 'shift', 'space'), (s) => s.needs)
    check('and the balloon asks for it', asks?.needs === 'reading', asks)
    await photo('0-asks')
    await main(() => globalThis.tucanoScreenAsk.answerNeed(true))
    check('a yes turns it on', await main(() => globalThis.tucanoScreenAsk.state().accessibility), 'still off')
    await press('esc')
  }
  // Tucano's own window comes first, and the page over it.
  await until('the app', () => main(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible() && w.isFocusable() && w !== globalThis.tucanoScreenAsk.bar)), 30_000)
  await wait(1000)
  openPage()
  await until('the page is shown', () => at, 60_000)
  await wait(2500)
  const middle = (b) => ({ x: b.x + Math.min(b.w / 2, 120), y: b.y + b.h / 2 })

  // 1. The shortcut.
  await glide({ x: 300, y: 300 }, { x: 320, y: 320 })
  const shown = opening()
  const pressedAt = Date.now()
  const opened = await fresh(() => press('ctrl', 'shift', 'space'), (s) => s.image && s.screen.text)
  check('the shortcut opens the balloon', await until('the balloon', visible, 3000).catch(() => false), opened)
  console.log(`     in ${(await shown) - pressedAt} ms`)
  check('about the window in front, with its picture', /chrome|edge/i.test(opened?.screen?.app ?? '') && opened.image?.width > 300, opened)
  check('with the text on screen, not the top of the page', /Message 200:/.test(opened?.screen?.text ?? '') && !/Message 1:/.test(opened?.screen?.text ?? ''), opened?.screen?.text)
  console.log(`     in front: ${JSON.stringify(await front())}`)
  await photo('1-open')

  // With no compositor: nothing see-through, so an area is drawn on the picture of the screen.
  if (process.env.NO_COMPOSITOR) {
    check('offers an area, not clicks', opened?.canArea && !opened.canPick, opened)
    await main(() => globalThis.tucanoScreenAsk.openPicture())
    await wait(1200)
    await photo('2-picture')
    const p = { x: at.a.x - 12, y: at.a.y - 8 }
    const q = { x: at.b.x + at.b.w + 12, y: at.b.y + at.b.h + 8 }
    const cut = await fresh(async () => {
      await glide({ x: p.x - 20, y: p.y }, p)
      await button(true)
      await glide(p, q)
      await photo('3-drawing')
      await button(false)
    }, (s) => s.screen?.area)
    check('the area is cut from it', Math.abs((cut?.image?.width ?? 0) - (q.x - p.x)) < 10 && Math.abs((cut?.image?.height ?? 0) - (q.y - p.y)) < 10, cut?.image)
    await wait(600)
    check('and the balloon is back', await visible(), 'gone')
    await photo('4-area')
    throw 'done'
  }

  // 2. A click.
  const before = at.clicks
  let clickedAt
  const picked = await fresh(async () => (await click(middle(at.a)), (clickedAt = Date.now())), (s) => s.screen?.element)
  check('a click points at what was clicked', /Message 200:/.test(picked?.screen?.element?.name ?? ''), picked?.screen?.element)
  await wait(400)
  console.log(`     the balloon goes there ${(await main(() => globalThis.pickedAt)) - clickedAt} ms after the click`)
  check('and never reaches the page', at.clicks === before, { before, now: at.clicks })
  check('the balloon goes beside it, and takes the keys', await main(() => { const s = globalThis.tucanoScreenAsk; return s.barVisible() && s.bar.isFocused() }), 'not visible or not focused')
  await showLight()
  await photo('2-click')

  const face = await main(async () => {
    const s = globalThis.tucanoScreenAsk
    const r = await s.bar.webContents.executeJavaScript(`(() => { const r = document.querySelector('.ask-face').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const b = s.bar.getBounds()
    return s.toNative({ x: b.x + r.x, y: b.y + r.y })
  })
  const open = () => main(() => globalThis.tucanoScreenAsk.bar.webContents.executeJavaScript(`!!document.querySelector('.ask-agents')`))
  await click(face)
  check('the balloon takes the clicks on it', await until('the agents', open, 3000).catch(() => false), face)
  await click(face)
  await until('the question again', async () => !(await open()), 3000).catch(() => {})

  // 3. An area.
  const a = { x: at.a.x - 12, y: at.a.y - 8 }
  const b = { x: at.b.x + at.b.w + 12, y: at.b.y + at.b.h + 8 }
  const drawn = await fresh(async () => {
    await glide({ x: a.x - 20, y: a.y }, a)
    await wait(150)
    await button(true)
    await glide(a, b)
    await photo('3-drawing')
    await button(false)
  }, (s) => s.screen?.area)
  const inside = drawn?.screen?.area?.text ?? ''
  check('an area reads what is inside it', /Message 200:/.test(inside) && /Message 202:/.test(inside) && !/Message 19[0-8]:|Message 20[4-9]:/.test(inside), drawn?.screen)
  check('with the rest of the window apart', /Message 19\d:/.test(drawn?.screen?.text ?? ''), drawn?.screen?.text)
  check('and pictures only the area', Math.abs((drawn?.image?.width ?? 0) - (b.x - a.x)) < 8 && Math.abs((drawn?.image?.height ?? 0) - (b.y - a.y)) < 8, drawn?.image)
  await wait(500)
  await photo('4-area')

  // 4. A field.
  const field = await fresh(() => click({ x: at.field.x + at.field.w - 30, y: at.field.y + at.field.h - 16 }), (s) => s.screen?.element?.editable)
  check('knows a field it may write in', field?.screen?.element?.editable && /writting/.test(field.screen.element.value ?? ''), { ...field, screen: { ...field?.screen, text: undefined } })
  const put = await main(() => globalThis.tucanoScreenAsk.write('Thank you for writing.'))
  if (win) {
    check('writes in it', put, 'write said no')
    await until('the text in the page', () => at.value === 'Thank you for writing.', 3000).catch(() => {})
    check('and the page has it', at.value === 'Thank you for writing.', at.value)
    check('puts back what was there', (await main(() => globalThis.tucanoScreenAsk.write())) && (await until('undo', () => at.value === 'thanks for writting', 3000).catch(() => false)), at.value)
  } else check('a browser on Linux takes no text from outside, and the balloon is told', put === false && at.value === 'thanks for writting', { put, value: at.value })
  console.log(`     in front after it: ${JSON.stringify(await front())}`)
  check('the balloon is still there, for its undo', await main(() => { const s = globalThis.tucanoScreenAsk; return s.barVisible() && s.bar.isFocused() }), 'gone, or without the keys')
  await photo('5-field')

  // Again and again, one and the other: a reading that depends on luck shows here.
  const wrong = []
  const times = []
  for (let i = 0; i < 12; i++) {
    const field = i % 2 === 1
    const t = Date.now()
    const s = await fresh(() => click(field ? { x: at.field.x + at.field.w - 30, y: at.field.y + at.field.h - 16 } : middle(at.a)), (s) => s.screen?.element || s.screen?.point)
    times.push(Date.now() - t)
    if (field ? !s?.screen?.element?.editable : !/Message 200:/.test(s?.screen?.element?.name ?? '')) wrong.push({ i, element: s?.screen?.element })
  }
  check('twelve clicks in a row, all right', !wrong.length, wrong)
  console.log(`     ${times.join(' ')} ms each, the pointer's way there included`)

  const lost = []
  for (let i = 0; i < 8; i++) {
    const s = await fresh(async () => { await glide({ x: a.x - 20, y: a.y }, a); await button(true); await glide(a, b); await button(false) }, (s) => s.screen?.area)
    if (!/Message 201:/.test(s?.screen?.area?.text ?? '') || !s.screen.text) lost.push({ i, screen: { ...s?.screen, text: s?.screen?.text?.slice(0, 80) } })
    await click({ x: at.field.x + at.field.w - 30, y: at.field.y + at.field.h - 16 })
    await wait(700)
  }
  check('eight areas in a row, all right', !lost.length, lost)

  // 5. Closing.
  console.log(`     in front before Esc: ${JSON.stringify(await front())}`)
  await press('esc')
  await wait(400)
  check('Esc closes it', !(await visible()), 'still there')
  const c = at.clicks
  await click(middle(at.a))
  await wait(500)
  check('and clicks are the page\'s again', at.clicks === c + 1, { before: c, now: at.clicks })
  await photo('6-closed')
} catch (e) {
  if (e !== 'done') {
    failed.push(e.message)
    console.error(e)
    await photo('failed').catch(() => {})
  }
} finally {
  await Promise.race([app.close().catch(() => {}), wait(5000)])
  proc.kill('SIGKILL')
  chrome?.kill()
  if (ps) ps.kill()
  server.close()
  try { rmSync(dir, { recursive: true, force: true }) } catch {} // Windows: still open
}
console.log(failed.length ? `\n${failed.length} failed` : '\nall passed')
process.exit(failed.length ? 1 : 0)
