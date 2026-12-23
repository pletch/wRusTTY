import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { instantiateMainGhosttyWasm } from './shim'
import { allocBuffer, createTerminal, freeBuffer, parseCell, writeString, CELL_BYTES, type WasmCellData } from '../wasmBindings'

/**
 * The core changes the `3b9972e4` re-pin was taken for. Each case fails on
 * the previous binary (`58deb5fb`, libghostty-vt 1.1.0), so the suite would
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
  const update = () => ex.ghostty_render_state_update(term)
  return {
    write: (s: string) => writeString(wasm, term, s),
    cols: () => {
      update()
      return ex.ghostty_render_state_get_cols(term)
    },
    cursor: () => {
      update()
      return { x: ex.ghostty_render_state_get_cursor_x(term), y: ex.ghostty_render_state_get_cursor_y(term) }
    },
    /** The cell at `x`, `y` of the viewport, as the renderer reads it. */
    cell: (x: number, y: number): WasmCellData => {
      update()
      const c = ex.ghostty_render_state_get_cols(term)
      const size = c * (y + 1) * CELL_BYTES
      const buf = allocBuffer(wasm, size)
      try {
        ex.ghostty_render_state_get_viewport(term, buf, c * (y + 1))
        return parseCell(new DataView(ex.memory.buffer, buf, size), (y * c + x) * CELL_BYTES)
      } finally {
        freeBuffer(wasm, buf, size)
      }
    },
    free: () => ex.ghostty_terminal_free(term),
  }
}

const bg = (c: WasmCellData) => [c.bgR, c.bgG, c.bgB]

describe('DECCOLM', () => {
  // Upstream `567eb0601` and `7a40eebdb`. With mode 40 on, DECCOLM resized the
  // grid to 80 or 132 columns directly, while our canvas and the remote PTY
  // kept the pane's width, so the two disagreed until the next resize. It is
  // now a window resize request, like CSI 8 t, which we don't take, so the grid
  // keeps the pane's width. Older software sends it: network gear menus,
  // vttest, some serial console tools.
  it('leaves the grid at the pane width', async () => {
    const p = await pane(100, 30)
    p.write('\x1b[?40h\x1b[?3h')
    expect(p.cols()).toBe(100)
    p.write('\x1b[?3l')
    expect(p.cols()).toBe(100)
    p.free()
  })

  it('still clears the screen and homes the cursor, as xterm does', async () => {
    const p = await pane(100, 30)
    p.write('text\r\n\x1b[5;10H\x1b[?40h\x1b[?3h')
    expect(String.fromCodePoint(p.cell(0, 0).codepoint || 0x20)).toBe(' ')
    expect(p.cursor()).toEqual({ x: 0, y: 0 })
    p.free()
  })
})

describe('entering the alternate screen', () => {
  // Upstream `d198135a3`. Mode 1049 erased the alternate screen with that
  // screen's own pen, which still held the colors the previous full-screen
  // program left set when it exited. The next program, a vim or less, then
  // started on someone else's background. The erase uses the primary screen's
  // pen now, as xterm does.
  it("erases with the shell's colors, not the last program's", async () => {
    const p = await pane(20, 5)
    const plain = bg(p.cell(5, 2))
    // One program sets a red background and exits without resetting it.
    p.write('\x1b[?1049h\x1b[41m\x1b[?1049l')
    // The shell resets its own pen; the next program starts.
    p.write('\x1b[0m\x1b[?1049h')
    expect(bg(p.cell(5, 2))).toEqual(plain)
    p.free()
  })
})
