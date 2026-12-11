import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { instantiateMainGhosttyWasm } from './shim'
import { allocBuffer, createTerminal, freeBuffer, parseCell, writeString, CELL_BYTES } from '../wasmBindings'

/**
 * The core changes the `d515910e` re-pin (libghostty-vt v1.1.0) was taken for.
 * Each case fails on the previous binary (`9fd1ebf2`), so the suite would
 * notice a rebuild that lost them.
 *
 * Against the shipped binary, so it runs on CI. `GHOSTTY_VT_WASM` points it at
 * another build.
 */

const here = dirname(fileURLToPath(import.meta.url))
const WASM = process.env.GHOSTTY_VT_WASM ?? join(here, '../vendor/ghostty-vt.wasm')
const CONFIG = { scrollbackLimit: 1 << 20, fgColor: 0xffffff, bgColor: 0, cursorColor: 0 }

async function pane(cols: number, rows: number) {
  const wasm = await instantiateMainGhosttyWasm(readFileSync(WASM).buffer as ArrayBuffer)
  const ex = wasm.exports
  const term = createTerminal(wasm, cols, rows, CONFIG)
  return {
    write: (s: string) => writeString(wasm, term, s),
    resize: (c: number, r: number) => ex.ghostty_terminal_resize(term, c, r),
    scrollback: () => ex.ghostty_terminal_get_scrollback_length(term),
    /** The viewport's text, rows joined by newlines, blank rows dropped. */
    text: (): string => {
      ex.ghostty_render_state_update(term)
      const c = ex.ghostty_render_state_get_cols(term)
      const r = ex.ghostty_render_state_get_rows(term)
      const size = c * r * CELL_BYTES
      const buf = allocBuffer(wasm, size)
      try {
        ex.ghostty_render_state_get_viewport(term, buf, c * r)
        const view = new DataView(ex.memory.buffer, buf, size)
        return Array.from({ length: r }, (_row, y) =>
          Array.from({ length: c }, (_cell, x) => {
            const cp = parseCell(view, (y * c + x) * CELL_BYTES).codepoint
            return cp ? String.fromCodePoint(cp) : ' '
          })
            .join('')
            .trimEnd(),
        )
          .filter((l) => l !== '')
          .join('\n')
      } finally {
        freeBuffer(wasm, buf, size)
      }
    },
    free: () => ex.ghostty_terminal_free(term),
  }
}

describe('bash redrawing a wrapped command after a resize', () => {
  // Upstream `ee9525019`. Our bash snippet sends `redraw=last`: on a width
  // change the terminal clears the prompt's last line for readline to draw
  // again. Readline finds that line's first row by moving up the rows it took
  // at the old width. Only the cursor's row was cleared, so when the command
  // had wrapped, the rows above it reflowed on their own, the line no longer
  // took that many rows, and the redraw landed on top of them. Narrowing by
  // one column left a stale copy of the command, one more per step.
  //
  // The bytes are what bash 5.2 wrote, recorded on a pty with the snippet
  // installed and replayed here.
  const command = 'echo ' + 'abcdefghijklmnopqrstuvwxyz'.repeat(8).slice(0, 190)
  const prompt = '[user@host] $ '
  // CR, erase, then up and erase once per row the line took at 80 columns.
  const redraw = '\r\x1b[K\r\x1b[A\x1b[K\r\x1b[A\x1b[K\r' + prompt + '\x1b]133;B\x07' + command

  it('leaves one copy of the command at each narrower width', async () => {
    const p = await pane(80, 24)
    p.write('\x1b]133;A;redraw=last\x07' + prompt + '\x1b]133;B\x07echo hello\r\n')
    p.write('\x1b]133;C\x07hello\r\n\x1b]133;D;0\x07')
    p.write('\x1b]133;A;redraw=last\x07' + prompt + '\x1b]133;B\x07' + command)
    for (const cols of [79, 78, 77]) {
      p.resize(cols, 24)
      p.write(redraw)
      const text = p.text()
      expect(text.split(prompt + 'echo a').length - 1, `at ${cols} columns`).toBe(1)
      // The output above the prompt survives the redraw.
      expect(text.split('\n').slice(0, 2), `at ${cols} columns`).toEqual([prompt + 'echo hello', 'hello'])
      expect(p.scrollback(), `at ${cols} columns`).toBe(0)
    }
    p.free()
  })
})

describe('clear while a command runs', () => {
  // Upstream `b3210e27a`. Since #14668, ED 2 scrolls the screen into
  // scrollback when the last non-blank row is a prompt, which keeps Ctrl-L at
  // a prompt from losing output. It also caught clears that erase the
  // scrollback first and then the screen, like macOS `clear`: the prompt
  // `clear` was typed at is the last non-blank row, so the screen went into
  // the scrollback just erased. ED 2 now scrolls only at a prompt, not while a
  // command runs (after OSC 133;C).
  it('erases rather than scrolls, as macOS `clear` expects', async () => {
    const p = await pane(10, 15)
    p.write('x\r\n'.repeat(10))
    p.write('\x1b]133;A\x07$ \x1b]133;B\x07clear\r\n\x1b]133;C\x07')
    // What macOS `clear` sends: erase the scrollback, home, erase the screen.
    p.write('\x1b[3J\x1b[H\x1b[2J')
    expect(p.scrollback()).toBe(0)
    expect(p.text()).toBe('')
    p.free()
  })

  it('still keeps the output when Ctrl-L clears at a prompt', async () => {
    const p = await pane(10, 15)
    p.write('x\r\n'.repeat(10))
    p.write('\x1b]133;A\x07$ \x1b]133;B\x07')
    // What readline sends for Ctrl-L.
    p.write('\x1b[H\x1b[2J')
    expect(p.scrollback()).toBeGreaterThan(0)
    p.free()
  })
})
