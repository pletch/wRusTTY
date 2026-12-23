// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * Mouse reporting end to end: a DOM event on the canvas, through the real
 * core, to the bytes sent. `MouseEncoder.test.ts` covers encoding; this
 * covers the wiring (button translation, surface sizing, listener routing),
 * whose bugs leave that suite green. The renderer is stubbed; the core is
 * real, so tracking is turned on by writing the sequence.
 */

const here = dirname(fileURLToPath(import.meta.url))
const WASM = readFileSync(join(here, 'vendor/ghostty-vt.wasm'))

const CELL = { width: 10, height: 20 }
const COLS = 80
const ROWS = 24

async function mounted() {
  const { GhosttyEngine } = await import('./GhosttyEngine')
  const engine = new GhosttyEngine()
  const container = document.createElement('div')
  document.body.appendChild(container)
  engine.mount(container)

  const inner = engine as unknown as {
    renderer: unknown
    termPtr: number
    fatalError: string | null
  }
  for (let i = 0; i < 200 && inner.termPtr === 0; i++) await new Promise((r) => setTimeout(r, 5))
  if (inner.termPtr === 0) throw new Error('the core never came up')

  // Building the real renderer is what fails under jsdom — there is no canvas
  // context to take a font from — and the engine treats that as a fatal init
  // failure, after which every `write` is a deliberate no-op. So the core
  // would never see the sequence that turns tracking on and this whole file
  // would assert silence. The core itself came up fine; only the drawing did
  // not, and nothing below draws.
  inner.fatalError = null

  inner.renderer = {
    selection: null,
    getCellSize: () => CELL,
    resize: () => {},
    dispose: () => {},
  }
  // Forced, so it runs even though the grid is not changing: this is what
  // hands the encoder its geometry, and without a renderer there was nothing
  // to measure when the engine tried on its own.
  engine.resize(COLS, ROWS, true)

  const sent: string[] = []
  engine.onData((d) => sent.push(new TextDecoder().decode(d)))

  const canvas = container.querySelector('canvas')!
  const at = (x: number, y: number) => ({ clientX: x, clientY: y, bubbles: true, cancelable: true })
  const down = (x: number, y: number, button = 0, init: MouseEventInit = {}) =>
    canvas.dispatchEvent(new MouseEvent('mousedown', { ...at(x, y), button, detail: 1, ...init }))
  const move = (x: number, y: number) =>
    canvas.dispatchEvent(new MouseEvent('mousemove', at(x, y)))
  const up = (x: number, y: number, button = 0) =>
    window.dispatchEvent(new MouseEvent('mouseup', { ...at(x, y), button }))
  const wheel = (dy: number) =>
    canvas.dispatchEvent(new WheelEvent('wheel', { ...at(15, 25), deltaY: dy }))
  const wheelX = (dx: number) =>
    canvas.dispatchEvent(new WheelEvent('wheel', { ...at(15, 25), deltaX: dx }))

  return { engine, sent, down, move, up, wheel, wheelX, container }
}

beforeEach(() => {
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => WASM.buffer.slice(WASM.byteOffset, WASM.byteOffset + WASM.byteLength),
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('mouse reporting, from the canvas to the wire', () => {
  it('says nothing while no program has asked', async () => {
    const { engine, sent, down, move, up } = await mounted()
    down(15, 25)
    move(35, 25)
    up(15, 25)
    // The default, and the reason the pointer is free to select text.
    expect(sent).toEqual([])
    engine.unmount()
  })

  it('reports a press once a program turns tracking on', async () => {
    const { engine, sent, down } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    down(15, 25)
    expect(sent).toEqual(['\x1b[<0;2;2M'])
    engine.unmount()
  })

  it('translates the DOM button numbering', async () => {
    const { engine, sent, down } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    // DOM 1 is the middle button; the protocol's 1 is the left one. Passing
    // `MouseEvent.button` through untranslated reports this as a right click,
    // and nothing else in the suite would notice.
    down(15, 25, 1)
    expect(sent).toEqual(['\x1b[<1;2;2M'])
    engine.unmount()
  })

  it('reports the release of the button that was held', async () => {
    const { engine, sent, down, up } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    down(15, 25, 2)
    sent.length = 0
    up(15, 25, 2)
    expect(sent).toEqual(['\x1b[<2;2;2m'])
    engine.unmount()
  })

  it('reports the wheel as a button, which is how a pager scrolls', async () => {
    const { engine, sent, wheel } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    // A Windows notch each way.
    wheel(-100)
    wheel(100)
    expect(sent).toEqual(['\x1b[<64;2;2M', '\x1b[<65;2;2M'])
    engine.unmount()
  })

  it('reports a horizontal wheel on its own buttons', async () => {
    const { engine, sent, wheelX } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    wheelX(-100)
    wheelX(100)
    // 66 and 67. A trackpad sends both axes; the dominant one is reported.
    expect(sent).toEqual(['\x1b[<66;2;2M', '\x1b[<67;2;2M'])
    engine.unmount()
  })

  it('reports every notch of a spin the webview merged into one event', async () => {
    const { engine, sent, wheel } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    // A busy page gets a quick spin as fewer, larger events. Counting events
    // sent one report for these three notches. All three must reach the wire:
    // identical reports at one spot are not motion to deduplicate.
    wheel(-300)
    expect(sent).toEqual(Array(3).fill('\x1b[<64;2;2M'))
    engine.unmount()
  })

  it('carries a touchpad swipe into reports instead of one per step', async () => {
    const { engine, sent, wheel } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    // Fifty 4px steps are 200px, two notches; a report per step would be fifty.
    for (let i = 0; i < 50; i++) wheel(4)
    expect(sent).toEqual(Array(2).fill('\x1b[<65;2;2M'))
    engine.unmount()
  })

  it('reports a drag at most once per cell', async () => {
    const { engine, sent, down, move } = await mounted()
    engine.write('\x1b[?1002h\x1b[?1006h')
    down(15, 25)
    sent.length = 0
    move(35, 25)
    // Same cell: pixel motion inside one cell says nothing new, and reporting
    // it would put a burst of identical sequences on the wire.
    move(36, 25)
    move(39, 25)
    move(45, 25)
    expect(sent).toEqual(['\x1b[<32;4;2M', '\x1b[<32;5;2M'])
    engine.unmount()
  })

  it('reports a click with no hover before it as a press and a release', async () => {
    // A tap on a touch screen, or the first click after switching windows,
    // arrives with no motion before it. A jiggle inside the pressed cell is
    // not motion; reporting it turns a click into press, motion, release,
    // which programs that read a click as a back-to-back press and release
    // (Codex, upstream #15317) don't take as a click.
    const { engine, sent, down, move, up } = await mounted()
    engine.write('\x1b[?1002h\x1b[?1006h')
    down(15, 25)
    move(17, 26)
    up(17, 26)
    expect(sent).toEqual(['\x1b[<0;2;2M', '\x1b[<0;2;2m'])
    engine.unmount()
  })

  it('reports motion into the next cell after a change of geometry', async () => {
    const { engine, sent, down, move } = await mounted()
    engine.write('\x1b[?1002h\x1b[?1006h')
    down(15, 25)
    move(25, 25)
    sent.length = 0
    // A resize moves every cell boundary. The first move after it is
    // reported even if it lands in the cell the last report named.
    engine.resize(COLS - 1, ROWS, true)
    move(26, 25)
    expect(sent).toEqual(['\x1b[<32;3;2M'])
    engine.unmount()
  })

  it('reports every pixel of a drag once the program asks in pixels', async () => {
    const { engine, sent, down, move } = await mounted()
    engine.write('\x1b[?1002h\x1b[?1016h')
    down(15, 25)
    sent.length = 0
    move(35, 25)
    // Same cell as the last move, and it still reports: under 1016 that is
    // the entire point, and the per-cell check above would throw it away.
    move(36, 25)
    expect(sent).toEqual(['\x1b[<32;35;25M', '\x1b[<32;36;25M'])
    engine.unmount()
  })

  it('keeps reporting a drag that has left the pane, against the edge', async () => {
    const { engine, sent, down, move } = await mounted()
    engine.write('\x1b[?1002h\x1b[?1006h')
    down(15, 25)
    sent.length = 0
    // Far outside the surface. Unclamped this encodes to nothing at all and
    // the drag simply goes quiet, which is not what any terminal does.
    move(5000, 25)
    expect(sent).toEqual(['\x1b[<32;80;2M'])
    engine.unmount()
  })

  it('gets a legacy report past column 95 onto the wire intact', async () => {
    const { engine, down } = await mounted()
    // Wide enough that a column exceeds 95, which any full-screen pane is.
    engine.resize(200, 24, true)
    const raw: Uint8Array[] = []
    engine.onData((d) => raw.push(d))
    // The legacy one-byte format: 1000 without 1006. Still the default for
    // programs that never learned SGR.
    engine.write('\x1b[?1000h')
    down(1000, 25)

    // Column 101, row 2, each biased by 32 — so the column byte is 0x85, and
    // 0x85 is not valid UTF-8 on its own. Carried as a string it became
    // U+FFFD and reached the wire as ef bf bd: the column destroyed, and one
    // byte turned into three, which desynchronizes the far end for the rest
    // of the report. This is the reason the data channel carries bytes.
    expect([...raw[0]]).toEqual([0x1b, 0x5b, 0x4d, 0x20, 0x20 + 101, 0x20 + 2])
    engine.unmount()
  })

  it('does not let the ^H setting rewrite a click on column 95', async () => {
    const { engine, down } = await mounted()
    engine.resize(200, 24, true)
    // The session says its host wants ^H for Backspace.
    engine.setBackspaceSendsCtrlH(true)
    const raw: Uint8Array[] = []
    engine.onData((d) => raw.push(d))
    engine.write('\x1b[?1000h')
    // Column 95 encodes as 0x7f (DEL). DEL-to-BS translation belongs on
    // keystrokes only, or this click would report as column 8.
    down(945, 25)
    expect([...raw[0]]).toEqual([0x1b, 0x5b, 0x4d, 0x20, 0x7f, 0x20 + 2])
    engine.unmount()
  })

  it('leaves the mouse to the terminal while shift is held', async () => {
    const { engine, sent, down } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    // Shift is the long-standing way to reach the terminal's own selection
    // while a full-screen program is grabbing the mouse.
    down(15, 25, 0, { shiftKey: true })
    expect(sent).toEqual([])
    engine.unmount()
  })

  it('stops reporting when the program turns tracking back off', async () => {
    const { engine, sent, down } = await mounted()
    engine.write('\x1b[?1000h\x1b[?1006h')
    down(15, 25)
    expect(sent).toHaveLength(1)
    engine.write('\x1b[?1000l')
    sent.length = 0
    down(15, 25)
    expect(sent).toEqual([])
    engine.unmount()
  })
})

describe('the wheel over scrollback', () => {
  async function scrolledBack() {
    const m = await mounted()
    m.engine.write(Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\r\n'))
    return { ...m, bottom: m.engine.viewportY }
  }

  it('carries a touchpad swipe of small steps instead of a line per step', async () => {
    const { engine, wheel, bottom } = await scrolledBack()
    // Ten 4px steps are 40px, two lines. A line per step would be ten.
    for (let i = 0; i < 10; i++) wheel(-4)
    expect(bottom - engine.viewportY).toBe(2)
    engine.unmount()
  })

  it('still scrolls a mouse notch five lines', async () => {
    const { engine, wheel, bottom } = await scrolledBack()
    wheel(-100)
    expect(bottom - engine.viewportY).toBe(5)
    engine.unmount()
  })

  it('scrolls on Shift+wheel, which Windows delivers sideways', async () => {
    const { engine, container, bottom } = await scrolledBack()
    engine.write('\x1b[?1000h\x1b[?1006h')
    const canvas = container.querySelector('canvas')!
    // Shift is the way past a program grabbing the mouse, and WebView2 hands
    // over the notch as deltaX with deltaY zero.
    canvas.dispatchEvent(
      new WheelEvent('wheel', { clientX: 15, clientY: 25, deltaX: -100, shiftKey: true, bubbles: true, cancelable: true }),
    )
    expect(bottom - engine.viewportY).toBe(5)
    engine.unmount()
  })

  it('answers a reversal at once rather than paying off the leftover', async () => {
    const { engine, wheel, bottom } = await scrolledBack()
    wheel(-100)
    // 19px up leaves almost a line owed; coming back down must not spend it.
    wheel(-19)
    wheel(20)
    expect(bottom - engine.viewportY).toBe(4)
    engine.unmount()
  })
})
