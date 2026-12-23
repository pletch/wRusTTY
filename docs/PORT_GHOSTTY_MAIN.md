# Porting the engine to ghostty `main`

Working notes for the move off the vendored v1.3.1 build and onto `main`'s
render/terminal C API. Written to be picked up cold — the decision behind it,
the pin, what each of our exports becomes, and what is actually done so far.

## Why this is happening now

Three measurements, all in `tools/parse-probes/`, and one source check:

- **Render path** (`iter.mjs`). `ROW_CELLS_DATA_RAW` returns the whole cell as
  one u64, so the frame reads at **0.9x-1.3x** the batched `get_viewport` for
  cells alone and **1.4x-2.5x** with resolved colors. Skipping clean rows —
  which the batched read cannot do at all — is **0.05x-0.14x**.
- **Search path** (`search.mjs`). **0.8x-0.9x**, and it holds at depth (0.65x at
  40k rows, 0.86x at 100k). This was the last plausible objection and it went
  the other way.
- **Absolute numbers.** The worst full redraw is 0.21 ms against an 8.3 ms
  frame. None of the above was ever the bottleneck; this is not a perf project.
- **Patch burden.** Of the three carried `ghostty-web` fixes, #142 is already on
  `main` and #177 is moot, leaving **#176 (`ESC k`), ~25 lines**, against 1,648
  lines across 11 files today. That is the real argument.

## The pin

```
ghostty-org/ghostty @ 3b9972e41e7644502d808d324c3ba61697d490cd
```

Chosen deliberately, not merely "what was current":

- It is the commit every ABI fact below was verified against.
- It is the commit we hold a **built binary** for. Rebuilding needs Zig 0.17.1
  on Linux/WSL, so re-pinning is a deliberate act rather than a routine bump.

`main`'s surface keeps moving — 187 exports when first measured, 202, then 201,
180, 181, 189, 189, 190, 190, 190, 190, 196, 196, 214, 214, 214, 214, 216, **216 here** — so re-pin only with a reason and re-run
the checks when you do. From this pin on, upstream holds the C API to additions
only (see below), so a re-pin should no longer move a number we already use. The long run of it going *down* was consolidation rather
than a broken build (see the ABI breaks below); the steps back up were the
search API at `492300ca`, `ghostty_osc_set` at `f9e82709`, and Kitty graphics
image iteration at `8ef0ec12`.

### Moving from `58deb5fb` (2026-12-10) to this pin

45 merges past the libghostty-vt 1.1.0 release, on `main` again, which now
reports `1.1.1-dev`. No ABI change: `terminal.h` only documents that the
window-resize callback now also receives DECCOLM, and the exports are the same
219. Built with Zig 0.17.1. It was a fresh build: the sources differ from any
cached build, and the binary reports `1.1.1-dev+3b9972e41`. The ESC k patch
applied cleanly, and the suite passed against the new binary before anything
here was touched, except the two integrity checks that are meant to fail.

Taken for:

- **DECCOLM no longer resizes the grid (`567eb0601`, `7a40eebdb`).** With mode
  40 on, `CSI ? 3 h` and `l` set the grid to 132 and 80 columns directly. We
  never resize on DECCOLM, so the grid disagreed with our canvas and with the
  remote PTY until the pane next changed size. DECCOLM is now a window resize
  request on `GHOSTTY_TERMINAL_OPT_RESIZE_WINDOW`, the same path as CSI 8 t,
  and we don't install that callback, so the grid keeps the pane's width.
  With mode 40 on, it still clears the screen, resets the margins and homes
  the cursor, as xterm does. It's sent mostly by older software: network gear
  menus, vttest and some serial console tools. This is upstream's answer to
  DECCOLM discussion #14540.
- **Entering the alternate screen with the primary pen (`d198135a3`).** Mode
  1049 erased the alt screen with that screen's own cursor, which still held
  the colors the previous full-screen program left set. The next program
  started on that background. The erase copies the primary cursor first now,
  as xterm does. The same range erases protected cells on a screen switch
  (`176823e54`) and falls back to the default style when copying the cursor
  runs out of memory. Before, it went back to a style that had already been
  released.
- **A reflow crash at a full capacity (`078c188f0`, #15464).** Growing a
  hyperlink set, style set or map to its maximum could add no room, since the
  layout rounds to a power of two, and the retried write then hit
  `unreachable` in `writeCell`. It now reports OutOfSpace, and the row moves
  to a new page.

`deccolmAndAltScreen.test.ts` covers DECCOLM and the alt screen colors, and
both fail on the previous binary. A third case checks that DECCOLM still
clears and homes, which passes on both.

Probably inert: about eight Kitty image fixes. They free anonymous images
when they leave history, are orphaned or lose their last placement; free
unplaced images on ED 3; and check the storage limit before decoding. The
engine stores Kitty images it is sent even though we don't draw them, so
these bound memory for a program that sends them. Inert here: the blocking
queue and `std.Io` condition changes (threaded search only), 32-bit Linux
`llseek`, color schemes and CI.

The stripped binary grew **820 bytes** (1,393,880 -> 1,394,700).

### Moving from `9fd1ebf2` (2026-11-25) to `58deb5fb`

122 merges over two weeks, ending at the **libghostty-vt 1.1.0 release**:
the `vt-1.1.0` tag, commit `58deb5fb`, which is `d515910ee` ("libghostty-vt
v1.1.0") plus a typo fix in the release notes. The C API grew and nothing
moved. Two exports were added (`ghostty_key_event_set_win32` and `_get_win32`,
219 now), and `terminal.h` gained data keys and an encoder option we don't
use yet. Built with Zig 0.17.1. The ESC k patch applied cleanly, and the suite
passed against the new binary before anything here was touched, except the
two integrity checks that are meant to fail. The binary reports `1.1.0`.

**A Zig cache trap, found here.** The first build was of `d515910ee`, and the
tag commit differs from it only in a file the build doesn't read. So building
the tag served the cached artifact, byte-identical, still reporting
`1.1.0-dev+d515910ee`. Even deleting `zig-out` and `.zig-cache` didn't help.
It took clearing `~/.cache/zig/{o,h,z}` as well (not `p`, which holds the
fetched packages) to get a real build of the tag. That build is 48 bytes
smaller and reports `1.1.0`. When re-pinning to a commit whose sources match
one already built, clear the global cache.

Taken for:

- **bash's redraw of a wrapped command (`ee9525019`).** Our bash snippet
  sends `redraw=last`, so on a width change the terminal clears the prompt's
  last line for readline to draw again. Readline finds that line's first row
  by moving up the rows it took at the old width. Only the cursor's row was
  cleared, so the rows above it reflowed on their own, the line no longer
  took that many rows, and the redraw landed on top of them. Recording real
  bash 5.2 with the snippet on a pty and replaying it into both binaries: on
  the previous one, each one-column narrowing from 80 to 70 left another copy
  of a 190-character command, which overwrote the output above it and spilled
  into scrollback. Widening added more. On this one, every width showed one
  prompt and one command. The snippet has sent `redraw=last` since 0.6.3, so
  this was live. The redraw opt-in was tested with jumps of 20 columns or
  more and a two-row command, which hid it.
- **Clear while a command runs (`b3210e27a`).** ED 2 used to scroll the
  screen into scrollback whenever the last non-blank row was a prompt. That
  caught macOS `clear`, which erases the scrollback first, so the screen went
  into the scrollback just erased. ED 2 now scrolls only at a prompt, not
  after OSC 133;C. Ctrl-L at a prompt still keeps the output.
- **Crashes and a hang with a full page.** These hit when a page's memory for
  graphemes, hyperlinks or styles is full, and in our fast build each is a
  trap that takes the pane's engine down, or worse:
  - `983d59618` (#15463 family): many hyperlinks, then IL, DL or scrolling.
  - `6127d17b6`: widening without reflow (the alternate screen) looped
    forever, eating memory, when a row failed to copy.
  - `cc975a401`, `83a98fa82`, `80d7a77c4` (#15441) and `55d44cc15` (#15443):
    resize, clone and reflow failures.
  - `966318548`: an out-of-bounds read in allocations over 64 chunks, which
    upstream notes a crafted snapshot can reach. We restore snapshots on
    reconnect.

  None of these reproduced from VT input here. A brute-force run of IL, DL
  and region scrolls over pages filled with distinct OSC 8 links was clean on
  both binaries, because reaching a full hyperlink set that can't grow needs
  page internals. Upstream's tests cover them.
- **A restored snapshot keeps long graphemes (`da95e03be`),** such as a family
  emoji, on a full page.

`promptRedrawAndClear.test.ts` replays bash's recorded redraw bytes and the
macOS `clear` sequence, and both fail on the previous binary. A third case
checks that Ctrl-L at a prompt still keeps the output, which passes on both.

Available but off unless we use it:

- **win32-input-mode (mode 9001, `b295cbfc5`, `eab9d18bc`, `ba53121d5`).** The
  key encoder can produce ConPTY's win32 key records, but only when
  `GHOSTTY_KEY_ENCODER_OPT_WIN32_INPUT` is set, never automatically. ConPTY
  sets 9001 unconditionally, while a program can ask the console for raw VT
  input, which the terminal can't see. Our local panes are unchanged. Using
  it is a project of its own.
- **XTQMODKEYS replies (`5b21dd02e`), the remaining DECDSR status replies
  (`9702d0f8b`),** and new terminal data for modifyOtherKeys state 2 and
  XTSHIFTESCAPE (`45b9942a4`, `ed86457ec`).

Inert here: triple-click line selection and click-to-move at a prompt (our
selection is our own), Kitty images and drag and drop, the GTK
accessibility work, MSVC linking, build and CI.

The stripped binary grew **70,055 bytes** (1,323,825 -> 1,393,880), most of it
the win32 key encoder and its layout tables.

### Moving from `9ad3c422` (2026-11-20) to `9fd1ebf2`

38 merges over five days. No ABI change: the header changes are
documentation (the mouse encoder's last-cell behavior, the skin tone width
rule) and `version.h`, now `1.0.3-dev`. The exports are the same 217. Upstream
lowered `minimum_zig_version` back to 0.17.0 (#15339); this was built with
0.17.1. The whole suite passed against the new binary before anything here
was touched, except the two integrity checks that are meant to fail, and the
ESC k patch applied cleanly.

Taken for:

- **Soft wraps through IL and DL (`4917fd8a1`, #15309).** Insert and delete
  line in a full-width scroll region, which is how vim, less and tmux scroll
  part of the screen, cleared the wrap of every row they moved. Link
  detection joins a URL across a soft wrap, and copy joins wrapped rows
  without a line break, so both went wrong after such a scroll until the
  program redrew. Rows that move together keep their wrap now.
- **The mouse encoder's last cell (`74d1983f2`, #15317).**
  `set_from_terminal` cleared the remembered cell on every call, so syncing
  before each event, which we do, made `TRACK_LAST_CELL` do nothing. It now
  forgets the cell only when the tracking mode, format or size actually
  changes. That lets `MouseReporter` hand motion deduplication to the
  encoder, which also counts presses (see the commit after this one).
- **Skin tone width (`77c2f8b9f`, #15337).** Under grapheme clustering (mode
  2027), a skin tone after an emoji drawn as text by default (U+261D and eight
  others) left the cluster one cell wide, where VS16 made it two.

`wrapAndSkinTone.test.ts` covers the wraps and the width, and each case fails
on the previous binary.

Also in range:

- **Styled rows moved with one copy (`3e9b1cca3`, #15313).** Insert and delete
  line within left and right margins, which is how tmux scrolls a pane with
  another beside it. Upstream's own stream (a 60-column pane at 120x40, colored
  lines) ran 1.55x and 2.08x faster in two runs here; plain scrolling and
  colored text were even.
- **A restored snapshot keeps a pending wrap at any column (`f61fe7b5d`,
  #15328),** which matters with side margins set. Reconnect replay restores
  snapshots.
- **Prompt marks survive IL and DL within side margins (`e50c17800`,
  #15327).**

Inert here: the HTML formatter's OSC 8 scheme allowlist (#15347; we don't
call the formatter), Kitty placeholders and drag and drop, font shaping, GTK
and CI.

The stripped binary grew **7,475 bytes** (1,316,350 -> 1,323,825).

### Moving from `cf3a8a65` (2026-11-12) to `9ad3c422`

24 merges over eight days, and the first pin that needs **Zig 0.17.1**
(`minimum_zig_version` moved in `2521ab9f6`). It is installed in WSL at
`~/zig-x86_64-linux-0.17.1`, beside 0.17.0, its SHA-256 checked against
ziglang.org's index. No ABI change: the headers are untouched, the exports are
the same 217, and the binary still reports `1.0.2-dev`. The whole suite passed
against the new binary before anything here was touched, except the two
integrity checks that are meant to fail. The ESC k patch applied cleanly.

Taken for speed, not for a fix. Measured against the previous binary at
200x60, 8 MB per workload in 16 KB writes, best of five, run twice:

| Workload | Before | After | |
|---|---|---|---|
| `ls -l --hyperlink` style output (OSC 8 per line) | 97-99 MB/s | 116-119 MB/s | 1.19x |
| A TUI redrawing rows (CUP, EL, ED, colors) | 58 MB/s | 82 MB/s | 1.42x |
| Plain scrolling text | 273-278 MB/s | 274-275 MB/s | even |
| Colored words (control) | 91 MB/s | 89-90 MB/s | even |

- **Hyperlink hashing (`2f5c8b17f`, #15285).** IDs and URIs were hashed a
  byte at a time; now each string is hashed in one update.
- **One `clearCells` (`8046a2360`, #15224).** The screen's copy, which skips
  rows that are already blank and releases styles a run at a time, now serves
  both. Upstream measured 3-5% natively; in wasm the erase workload gains 42%.
- **Carriage return without a pin lookup (`9fff23493`, #15221).** 2-6%
  natively; not visible in the scrolling workload here.

None of it is the compiler. The previous pin built with 0.17.1 is within 3
bytes of its 0.17.0 build (1,333,596 against 1,333,593) and benchmarks the same
as it, so both the speedups and the size change below come from the source.

Inert here: a write past the end of a row when `PageList.clone` pads a short
region (`a5cd02e8a`, #15222), since nothing in the library calls `clone`
outside tests (Ghostty's app does); and a Debug-only integrity panic when
growing rows while scrolled up (`7fa26e8b6`, #15237), whose check is compiled
out of a fast build.

The stripped binary shrank **17,243 bytes** (1,333,593 -> 1,316,350), most of
it the duplicate `clearCells` going away.

### Moving from `27ffca0d` (2026-11-07) to `cf3a8a65`

37 merges over five days. No ABI change: the headers differ only in
`version.h`, the exports are the same 217, and the symbol map lost only an
empty `GHOSTTY_VT_1.1` section. Upstream moved `main` onto the 1.0.x line, so
the binary now reports `1.0.2-dev+cf3a8a659` where the last one said
`1.1.0-dev`; the C API is still the stable `vt-1.0.0` one. The whole suite
passed against the new binary before anything here was touched, except the
two integrity checks that are meant to fail. Still Zig 0.17.0, and the ESC k
patch applied cleanly.

Taken for two resize fixes:

- **Growing rows and shrinking columns in one resize (`e0e57281d`, #15141).**
  The row growth pulled lines down from scrollback, then the column change
  pushed them straight back, unlike the same two resizes one after the other.
  We turn on `RESIZE_PULL_SCROLLBACK`, and dragging a window corner or
  changing a split layout does both at once.
- **Prompt marks through reflow (`e6076b3a6`, #15199).** Reflow copied a
  row's prompt-start mark onto every row it split the row into, and a joined
  row took the mark of the last row in it. The visible failure was in
  clearing the prompt on a width change for the shell to redraw: narrowing
  left the top of the prompt behind, once per resize, and widening could clear
  the previous prompt too.

  **That clearing is off for us by default.** libghostty-vt's
  `ghostty_terminal_new` sets `shell_redraws_prompt = .false`, since an
  embedder can't assume Ghostty's shell integration, and only `OSC 133;A`
  with `redraw=1` (or `last`) turns it on. Our snippets don't send it, so a
  pane running them never cleared a prompt on resize, before or after.
  Probing four split and join cases, then ED 2 at the prompt, gave the same
  results on both binaries. It applies to hosts with Ghostty's own shell
  integration installed, which does opt in.

`resizePromptAndPull.test.ts` covers both. Its prompts opt in with
`redraw=1`, and every case fails on the previous binary.

Also in range, smaller:

- **A failed render update (`59044f5c5`, #15127)** left the rows it hadn't
  rebuilt marked clean, so the next update used incomplete data, which could
  crash. They now stay dirty.
- **A restored snapshot (`a622196c9`, #15195)** gives its last page full
  capacity, so the first write after a reconnect replay doesn't allocate
  again.
- **Parse and render speedups:** CSI parameter digits (#15161), style runs in
  `endUpdate` (#15163), and stream-handler errors logged out of line (#15160),
  which shrinks the hot print path's stack frame.

Inert here: the line-limit pruning change (#15173; we limit by bytes), Kitty
image replacement (#15184), the SIMD UTF-8 decoder (#15162; not built for
wasm), and the CI, build and Windows packaging work.

The stripped binary grew **2,366 bytes** (1,331,227 -> 1,333,593).

### Moving from `ae0dc1b7` (2026-10-31) to `27ffca0d`

207 commits over a week. On 2026-11-06 upstream tagged **`vt-1.0.0`**, the first
release of libghostty-vt, and in preparing it broke the C API on purpose, once,
to make it stable. CI now fails any change to it that isn't an addition
(`fdedebade`, `ea675302b`), checked against a committed baseline and a
per-target layout file (`src/terminal/c/abi/wasm32-freestanding.json`). This
pin is three VT commits past the tag, with the same API: it reports
`1.1.0-dev+27ffca0`. Still Zig 0.17.0, and the ESC k patch applied cleanly.

**What the break changed for us:**

- **Every option enum was renumbered.** Each enum used as a `get`/`set` key now
  starts with `INVALID = 0`, shifting the rest up by one (`657e82d1a`). That
  moved 58 of our constants: all of `T_OPT_*`, the search, snapshot, render
  state, key and mouse encoder options. Data keys (`T_DATA_*`, `RS_DATA_*`)
  already started at 1 and didn't move. A missed one is silent: the core
  sets a different option. `abi.manifest.test.ts` now checks every enum
  constant we transcribe against the binary's own manifest, which carries
  enum values since this pin, so this can't drift again unnoticed.
- **`GhosttyStyle` is a frozen 16-byte struct** (`a447ff7d8`): three 4-byte
  colors (a one-byte tag, then a palette index or RGB), then a `uint16_t` of
  flags with the underline style in bits 8-10. It was 72 bytes with a size
  field and a byte per attribute. `ViewportReader`, `ScrollbackReader` and the
  bench read it through `abi.STYLE_FLAG_*` and `abi.styleUnderline`.
- **`GhosttyGridRef` and `GhosttySelection` lost their size field**
  (`9e0d83cee`): 8 and 20 bytes, zeroed rather than sized.
- **Renames and new shapes.** `key_encoder_setopt`/`mouse_encoder_setopt` (and
  `_from_terminal`) are `*_set`. `key_event_set_utf8` takes a `GhosttyString`,
  by pointer on wasm32. Search selection is `ghostty_search_select_next` and
  `_prev` instead of two options. `T_DATA_CURSOR_STYLE` is
  `CURSOR_SGR_STYLE`. Setters that returned `void` return a result, and an
  unknown key returns the new `GHOSTTY_UNSUPPORTED` (-8). The formatter takes
  its options by key (`ghostty_formatter_set`), which only the snapshot test
  uses.

**Fixes we can reach:**

- **Resize no longer leaves pins on a freed page** (`1b8b3f55b`, after the
  tag). Growing the columns without reflow (the alternate screen, or
  wraparound off) copies rows back into the previous page, and stops early
  when one doesn't fit, for example a row heavy with graphemes. The rows
  copied before it kept tracked pins, the viewport's included, pointing at
  the page that was then destroyed. A phone rotating with a full-screen app
  open is that resize.
- **Print respects the right margin after wrapping** (`faa346b06`). With left
  and right margins set, a wide character after a wrap could leave the cursor
  outside them.
- **The continuation size query succeeds when nothing is pending**
  (`6dc6cd927`). It returned `OUT_OF_SPACE` with a size of zero, which our
  snapshot code already allowed for.

**Speed.** Styles are packed into 128 bits and applied in one pass
(`687f37acd`, `54d162da5`), the print fast path handles mixed widths and
open hyperlinks (`68750a1be`, `4c92f8095`), ASCII prints from the input bytes
(`c12d42eaf`), and blank rows are no longer cleared or scanned again
(`881fc6890`, `8484146c7`). Headless `vt_write` at 200x60 in Node 24, best of
five, two runs each:

| payload | `ae0dc1b7` | this pin | |
|---|---|---|---|
| ASCII text | 684-696 MB/s | 674-689 MB/s | same |
| SGR-heavy | 84-85 MB/s | 156-157 MB/s | **1.85x** |
| mixed plain/SGR | 303-320 MB/s | 362-378 MB/s | 1.2x |
| grapheme-heavy (ZWJ, flags, modifiers) | 77-78 MB/s | 232 MB/s | **3.0x** |
| inline redraw, 30 rows x 2000 frames | 257-272 MB/s | 365-371 MB/s | 1.4x |

The last row is shaped like an inline program such as Claude Code: synchronized
updates, cursor up, erase, and the block drawn again. `/#bench` in the app
hasn't been re-run.

**Memory.** Scrollback costs about 8.7 bytes a cell, against 9.2, so each
budget holds about 5% more rows. The heap no longer grows in doubling steps:
it sits about 1 MB above the budget, in a straight line (2.5 MB of budget is a
3.4 MB heap, 26 MB is 27 MB). The tier budgets in `GhosttyEngine.ts` were
picked against the old staircase and are unchanged, so every tier now uses
well under its label. Raising them is left as its own decision.

Inert here: Kitty graphics (placeholder targeting, eviction by transmission
order, the garbage cursor pin after a resize, which only Kitty placement
reads), triple-click selection (we select in JS), the removed selection
formatter, the docs rewrite, and packaging.

The stripped binary grew **54,179 bytes** (1,277,048 -> 1,331,227).

### Moving from `8ef0ec12` (2026-10-24) to `ae0dc1b7`

60 merges over a week, which include Ghostty 1.4.0 (tagged 2026-10-27). A plain
`git log 8ef0ec12..` counts about 18,000 commits because the release branch was
merged back; `--first-parent` shows the real range. No ABI change: the public
headers didn't change, the exports are the same 196, and the whole suite passed
against the new binary before anything here was touched, except the two
integrity checks that are meant to fail. Still Zig 0.17.0, and the ESC k patch
applied cleanly.

Taken for one fix that ordinary use can reach:

- **Clearing into a full scrollback (`1c2ea7222`, #14857).** ED 2 at a prompt
  (our Ctrl-L at a shell with OSC 133) and ED 22 scroll the screen into
  scrollback with `Screen.scrollClear`. When scrollback is at its limit, the
  scroll can delete the page the cursor is on. The cursor pin moves, but its
  style and hyperlink IDs still referred to the freed page, so the next text
  came out in the wrong style, and in a ReleaseFast build that's an unchecked
  read of freed memory. `scrollClearAndColumns.test.ts` reproduces it from VT
  input. That needs pages of only a few rows, which a 2000-column pane gives
  (27 rows a page). It loses the bold after 41 lines on the old binary.

Also reachable, and smaller:

- **Erased history drops its pins (`9438bd3e5`, #14838).** After `CSI 3 J`,
  pins in the erased rows, including the core's search results, were moved to
  the top-left of what remained instead of being reported gone.
- **Row capacity is capped (`0af5c9e55`, #14856).** Narrowing a very wide page
  could compute more rows than a page's 16-bit count holds.
- **DECIC, DECDC, DECBI and DECFI (`44a4911e9`, #14884).** VT420 column
  insert and delete in the scrolling region, and back and forward index that
  scroll it sideways at the margins. They were ignored before. Covered in the
  same test file.
- **Zero-capacity circular buffers (`f040f0ab0`).** Clearing one no longer
  leaves it able to panic on the next append.

Inert here: Kitty placements in erased history (we don't draw Kitty images),
the formatter's right-margin wrap fix (we don't call the formatter), tmux
control mode, and the termio, config, GTK, macOS, snap and nix changes.

The stripped binary grew **3,319 bytes** (1,273,729 -> 1,277,048), about what
the four new sequences account for.

### Moving from `b3dc3d79` (2026-10-16) to `8ef0ec12`

148 commits over eight days. Most are upstream's port to **Zig 0.17**, which
is now `minimum_zig_version`, plus Kitty graphics in the render state and
snapshot work. 0.17.0 is a proper release (2026-10-01) and is installed in WSL
at `~/zig-x86_64-linux-0.17.0`, beside 0.16.0. Zig 0.17 renamed the optimize
modes, so the recorded flag is now `-Doptimize=fast`; `ReleaseFast` still
works as an alias and built a byte-identical binary.

**One ABI break, and it doesn't touch us.** `ghostty_terminal_vt_write_until_ground`
is gone, replaced by `ghostty_terminal_vt_write_until` (PR #14802). We never
called the old one. Everything else is additive: Kitty graphics animation and
render-state image iteration, six new exports in all (190 -> 196). The whole
suite passed against the new binary before anything here was touched, bar the
two integrity checks that are meant to fail.

**`vt_write_until` is the reason this pin matters.** It writes like
`vt_write` but stops right after the first byte that reaches a requested
boundary (ground, or the start or end of an APC, DCS or OSC string) and
reports how much it consumed. Upstream built it for "a high-performance proxy
that sits between the pty and the terminal emulator in order to implement
custom handlers", which is what discussion #14645 asked for.

**`oscScanner.ts` is retired on it.** `oscStream.ts` feeds each chunk through
`vt_write_until(OSC_START | OSC_END)`, takes each OSC's content between the
two stops (carrying it across chunks when it spans them), and hands it to the
engine's OSC handlers after the core has parsed it and before anything after
it. That keeps the contract the scanner gave, so `Terminal.tsx` and shell
integration are unchanged, and it keeps the one thing a callback can't do: the
leftover-mode reset at OSC 133 still writes `? 1049 l` back at the marker.

It doesn't use the semantic-prompt or unknown-sequence callbacks. Reading the
content at the stop covers every OSC the app handles, 633 included, and keeps
the handlers working on raw payloads as before. Bells and resets, which have
no boundary, come from the core's `BELL` and `RESET` callbacks. The shim
counts them, and the engine hands them on before the next OSC's handler, so
stream order is kept.

Two details mattered:

- **`ESC \`.** The call stops after the ESC, before the `\`. Writing anything
  there would be parsed as part of the escape, so the stream completes the
  terminator first, holding the OSC over to the next chunk when the `\` lands
  there. An ESC followed by anything else ended the OSC without terminating
  it, and the OSC is dropped, as the scanner did.
- **Bytes before the core loads.** The scanner dispatched those on arrival,
  before there was a grid. They're now buffered and dispatched when they replay
  at load, with a grid for handlers like prompt-input tracking to read.

The core's parser now does what the scanner reimplemented: CAN and SUB, 8-bit
introducers, and terminators split anywhere. `oscStream.test.ts` holds it to
the scanner's promises through a real engine: ordering against the grid and
the screen buffer, bells and resets in stream order, splits after ESC, inside
ST and three ways, and a handler writing back with both terminators.

Measured against the old path (the scanner, then `vt_write` per segment) on
the same binary, 4 MB per shape in 16 KB chunks: plain text 1.22x, TUI redraws
1.17x, bracket-dense JSON 1.18x, SGR-dense about even, and 64 KB OSC 52
payloads **7.5x**, since the scanner rescanned its carried-over buffer on every
chunk. The one shape that's slower is four OSC 133 markers on every line,
0.9x (33 against 36 MB/s): each OSC costs two core calls, about 160 ns each.
Real shells send those markers per command, not per line.

Also in, small: in origin mode, CHA, VPA, HPR and VPR applied the scroll
margin twice (`82df0be2c`); backspace and CUB could move past a DECSLRM left
margin with reverse wrap off (`53fb05c6e`). Both are mostly esctest cases.
`originModeAndLeftMargin.test.ts` pins both against the shipped binary; on the
previous one CHA moved the cursor from row 3 to row 5, and CUB went to column 0.

Inert here: Kitty graphics (render-state images, animation tick, shm names,
chunked transmissions), snapshots, APC cancel/abort (`75a7606c3`, APC is
Kitty's), continuation export after C1 introducers (`e07a6f0eb`, we don't
export continuations), OSC 7501 id validation, and formatter fixes.

**Size and speed, with a new compiler.** The stripped binary grew **81,880
bytes** (1,191,849 -> 1,273,729), nearly all code. `vt_write_until` itself is
about 19 kB, a second parser loop specialized for boundary stops. The rest is
spread across the stream handler and can't be split cleanly between new
source and Zig 0.17's codegen, since this source only builds with 0.17.
Parse speed didn't regress, measured against the previous binary at 200x60:
plain text and TUI redraws within a few percent, SGR on every word 13-19%
faster, wide characters unchanged. The search probe improved (`native` 3.0x
and 2.2x, from 4.1x and 3.1x); the iterator probe sits inside its range.

### Moving from `b1d9492c` (2026-10-11) to `b3dc3d79`

112 commits over four days, a clean fast-forward and **no ABI break**. No export
was added or removed. One OSC enum value was renamed and kept its number
(`CONTEXT_SIGNAL` is now `HIERARCHICAL_CONTEXT`, 25); we don't use the OSC
parser API. The paste header changed only in its documentation.

Taken for one fix above all:

- **`5c9a3d8a9`** — paste protection treats a carriage return like a
  newline. `ghostty_paste_is_safe` refused only `\n` when unbracketed, so a
  lone CR passed. A CR is what the Enter key sends: confirmed on the previous
  binary, `cd /tmp\rrm -rf build\rls` came back safe, and `Terminal.tsx`
  pastes safe text without asking, so on a shell without bracketed paste that
  ran both commands. Found by a reporter upstream. `pasteEncode.test.ts`
  had pinned the old answer on purpose, as a tripwire for exactly this change,
  and now pins the new one.

  The engine's verdict is no longer the only check. `src/lib/pasteGuard.ts`
  also requires the paste to be a single line by our own count (CR, LF and
  CRLF each end one), so a regression in the core's rule can't reopen it.

Also in, both reachable:

- **`ff779564c`** — `Ctrl-L` (ED 2) at a prompt scrolls the screen into
  scrollback rather than erasing it, keeping the earlier output. That already
  happened with the prompt on the last row; the search for it stopped at the
  first blank row below, so a prompt higher up erased the output. It relies on
  the OSC 133 marks the shell sends.
- **`d0c0d4008`** — a bare `CSI g` clears the tab stop at the cursor. Its
  parameter defaults to 0, but with none at all it was dropped as invalid.

`clearAtPromptAndTabStop.test.ts` pins all three against the shipped binary;
each fails on the previous one (safe=true, 0 scrollback rows, cursor at 8).

Smaller: printing with DECAWM off clears a pending wrap (`42a65647b`), DECSTR
turns off ISO character protection (`0df8c4868`), `CSI ? 6 n` (DECXCPR) is
answered (`fbda61b87`), and DECRQM reports unsupported ANSI modes as
permanently reset, as xterm does (`d432b01a3`).

Inert here: **`65ff54c67`**, a use-after-free when scrollback pruning frees
the cursor's page, needs a one-row screen *and* a scrollback line limit, and we
only ever set the byte budget. Also the formatter, selection and copy fixes
(ours are JS), tmux, kitty image handling and snapshots.

The binary grew **10,411 bytes** (1,181,438 -> 1,191,849). Both parse probes
sit inside the ranges quoted above.

### Moving from `f523504e` (2026-10-02) to `b1d9492c`

89 commits over nine days, a clean fast-forward and **no ABI break**: the
headers only add (program status, CSI 8 t window-resize reports, the
DECRQCRA checksum switches, `SIZE_REPORT_CSI_19_T`), no enum value moved,
and no export was added or removed, so the count holds at 190. The
allocator header's alignment change is documentation (it was always a bit
count) and we pass the default allocator everywhere.

Taken for three core changes, all reachable from ordinary remote output:

- **`e6db5b633`** — narrowing without reflow cleared only the columns past
  the new edge, so a cut two-column character left its first half in the
  new last column with nothing after it. Confirmed on the previous binary on
  the alternate screen (which never reflows) and with wraparound off. Upstream
  reports that erases and inserts on that row then reach past its end, a panic
  in a debug build; ours is ReleaseFast, so that is an unchecked read and
  write instead. A full-screen program showing CJK or emoji while a split is
  narrowed is all it takes.
- **`f473f3109`** — DECSTR (`CSI ! p`, soft reset) was ignored, and
  xterm-256color's `is2` and `rs2` both open with it, so `tput init` and
  `tset` left the pen, margins and modes behind. It resets what xterm's soft
  reset does, which includes the cursor style: back to the *configured*
  default, as for RIS. `newExports.test.ts` had a case asserting DECSTR left
  the cursor alone, written while the core ignored it and never checked
  against an implementation; it now asserts the xterm behavior.
- **`6220a3617`** — with a set like DEC line drawing designated, anything
  above 0xFF printed as a space, and with the emoji's width kept the rest of
  the row shifted a column.

`softResetAndWideCut.test.ts` pins all three against the shipped binary;
all five of its cases fail on the previous one with the answers above.

Also in, smaller: Ctrl+Alt+Shift+Backspace in the legacy key encoding sent a
bare DEL (`e55c687a4`); buttons 8 and 9 in 1005 mouse reports were invalid
UTF-8 (`157c44f64`); a single shift followed by a combining mark stayed
armed (`c706451fe`); clusters widening at the right edge under mode 2027 lost
their codepoints on wrap (`b10ba7ea2`, `6dae79db9`); and `CSI 19 t` is
answered (`6104c78f1`).

**Never to be enabled:** `T_OPT_XT_CHECKSUM_REPORT`. DECRQCRA checksums a
screen rectangle, so a program can read the screen back a cell at a time.
Upstream defaults it off; `abi.ts` documents it beside `T_OPT_TITLE_REPORT`
and `effects.test.ts` asserts the query goes unanswered, with a query shape
confirmed to produce a checksum when the option is on.

Inert here: the selection, copy and formatter fixes (`8d8b1ce00`,
`13b5ab204`, `23c7a3e5a` — selection and copy are our own JS), prompt-based
viewport scrolling (`9fa2e3aaf` — we keep our own viewport), CSI 8 t window
resize (opt-in, and it should stay off), tmux, and kitty PNG decoding.

Worth having later, not taken: OSC 7501, the program status protocol
(`bae2c3cdb`, `b7207b2ef`): idle, working, done, blocked (on a permission,
question or authentication) or error, per id. A natural fit for tab badges;
the spec is new and its adoption unknown. It is also the bulk of the size
growth below, compiled in whether we use it or not, as the clipboard
protocol was.

The binary grew **34,610 bytes** (1,146,828 -> 1,181,438), against 8-9 kB
for the last two. Net code grew 27 kB; the OSC 7501 parser and its
trampoline are about 11 kB of that, and the rest is spread across the
stream handler's instantiations. `scrollbackLimit.test.ts` passes unchanged
and both parse probes sit inside the ranges quoted above.

### Moving from `f9e82709` (2026-09-29) to `f523504e`

51 commits over six days, a clean fast-forward and **no ABI break**. Two
dozen are macOS, GTK and vouch-list traffic. The headers only add: semantic
prompt and reset effects (`GHOSTTY_TERMINAL_OPT_SEMANTIC_PROMPT`/`_RESET`), a
memory usage query, and snapshot history compression. The one removed header
line is a doc comment. All of it is option and data keys, so the export count
holds at 190. The whole suite passed against the new binary before anything
here was touched, bar the two integrity checks that are meant to fail.

Taken for two core changes, both reachable from ordinary remote output:

- **`bb20f8e45`** — RIS resets the palette. Measured on the previous binary: a
  remote OSC 4 recolored entry 1 and `ESC c` left it recolored, so a program
  that changed the palette kept it changed through `reset`. It goes back to the
  palette's *default*, which is the theme, because the shim sets the theme with
  `T_OPT_COLOR_PALETTE` and that is `changeDefault`, not a write to the current
  table. `sessionModes.ts` now sends OSC 104 for the same reason, since a
  dropped session cannot use RIS.
- **`f9ab34f10`** — a cursor waiting to wrap at the right edge stays armed
  after a resize moves the edge away from it, so the next character started a
  new row though the widened line had room for it. Panes resize all the time
  here: splits, the window, a font change.

`repinFixes.test.ts` pins both against the shipped binary. Both fail on the
previous one.

Also in, smaller: `afded91df` (a saved cursor drifted back a cell when the pane
was widened twice) and `36953bca8` (OSC 105 is parsed now, but the core still
stores no special colors, so nothing changes).

**One behavior change to watch:** `9a4787d90` makes a same-size
`ghostty_terminal_resize` stop being a no-op. The grid is left alone, but
synchronized output is ended and a size report goes out. `GhosttyEngine.resize`
only reaches the core at the same size when forced, which is a font change, and
both of those are right then: the pixel size moved. Nothing else calls it at the
same size.

Inert here: OSC 22's empty-name pointer reset (`b1bfd1d9c`, we read no pointer
shape), relative prompt-click coordinates (`5170b06f6`, we use no prompt click),
the paste *reader* failing after a refused write (`2b0ceff7d`, we encode
pastes with `ghostty_paste_encode`), and `51d3ca168` (NULL OSC command data, a
C API we do not call).

Worth having later, not taken: the semantic prompt effect (`7bb45ba34`) reports
OSC 133 prompt, input, output and command-end from the core, with exit code,
which is part of what `oscScanner.ts` does by hand. It does not cover OSC 633,
so the scanner stays for now. The reset effect from the same commit would let
the pane drop its own per-command state on RIS.

The binary grew **8,492 bytes** (1,138,336 -> 1,146,828). `scrollbackLimit.test.ts`
passes unchanged. The search probe sits inside the range quoted above (0.9x and
0.8x). `iter.mjs`'s steady-state row at 80x24 read 0.12x-0.26x across runs on
this binary and 0.12x-0.14x on the previous one: timer noise at 2-4µs a frame,
not a regression. 200x60 read 0.04x on both.

### Moving from `622b4eec` (2026-09-23) to `f9e82709`

88 commits over six days, a clean fast-forward and **no ABI break**: the
headers only add (mouse shapes, overscan, the OSC unknown-sequence tag), no
enum value moved, and the one new export is `ghostty_osc_set`, which the shim
does not use. The whole suite passed against the new binary before anything
here was touched.

Taken for four core changes, all reachable from ordinary remote output:

- **`a4f0d9f4a`** — DEC Special Graphics and the British set now go through
  the batched cell write instead of one `print()` per byte. That is the
  `ESC ( 0` line drawing `dialog`, ncurses under a non-UTF-8 locale and a lot
  of network-gear menus use. Measured here on a 200x60 box redrawn in it:
  **5.2x-5.4x** (126 -> 660-686 MB/s); the same box in ASCII is unchanged.
- **`520d8f55a`** — CAN and SUB cancel an OSC in progress. The core ran the
  command anyway, so `ESC ] 2 ; title CAN` set the title. `oscCancel.test.ts`
  pins it against the shipped binary, and fails on the previous one with the
  canceled title winning. `oscScanner.ts` had the same hole on our side and
  is fixed separately.
- **`d4f45bee3`** — reverse wraparound could move a restored cursor down to
  the top margin when clearing pending wrap used up the last step left.
- **`73768913b`** — OSC numbers stop accepting Zig digit separators
  (`9;4;1;4_2` set progress to 42) and leading signs.

Inert here: word selection across wide characters and hard line breaks
(`a3e80a685`, `c4f15c884` — our double-click selection is our own JS), the
kitty placeholder flag and wuffs zlib (no kitty graphics reaches us), tmux
control mode, CSI 8 t window resize (off unless opted into, and it should stay
off: a remote host would be resizing the window), and `b1c264163`, a search
tick after its terminal is freed, which `NativeSearchController` cannot reach
because the search is freed first and every tick follows a feed that already
refused a freed terminal.

Worth having later, not taken: OSC 22 pointer shapes (`TERMINAL_DATA_MOUSE_SHAPE`),
render-state overscan with stable row ids for fractional scrolling
(`ca4f719f7`, `2ea1eeae2`), and OSC through the unknown-sequence callback
(`7b11f3dca`), which is most of what `oscScanner.ts` would need to go.

The wuffs change puts C into the wasm build for the first time since the port
and it built without trouble. The binary grew **7,854 bytes** (1,130,482 ->
1,138,336). `scrollbackLimit.test.ts` passes unchanged and both parse probes sit
inside the ranges quoted above.

### Moving from `492300ca` (2026-09-04) to `622b4eec`

190 commits over nineteen days, a clean fast-forward and **no ABI break**: every
exported name is unchanged (189, 187 of them functions), and the two new
terminal options were appended to the enum as `OPT_RESIZE_PULL_SCROLLBACK = 40`
and `OPT_RENDER_HOLD = 41`, so no existing key moved. The headers otherwise
changed only in comments. `abi.manifest.test.ts`, `abi.parity.test.ts` and the
whole suite passed against the new binary before anything here was touched.

Taken for three things, all reachable:

- **`9dc0d974e` + `3beb6d717`** (#14236, #14237) — ANSI DECRQM. Only the DEC
  private form (`CSI ? Ps $ p`) reached the mode-query handler; `CSI Ps $ p`
  was dropped without a reply, so a program asking about IRM or LNM waited out
  its timeout. Separately, the query identifier was truncated to 15 bits, so
  `CSI ? 32885 $ p` was answered as DEC 117. Both are pinned in
  `effects.test.ts`, and both new assertions were run against the previous
  binary and watched to fail with exactly those answers.
- **`c55f213aa`** (#14294) — `OPT_RESIZE_PULL_SCROLLBACK`. Growing the rows
  pulls lines back out of scrollback, which a ConPTY cannot follow: it keeps
  its own buffer with no scrollback. Upstream reports output landing on the
  wrong rows. What a real one did here was different and quieter: captured
  through `portable-pty` across a 10 -> 20 row grow and replayed through this
  binary, it repainted its buffer from the top, so the screen came out right
  — and lines 22-31 of 40, pulled back by the resize, were painted over and
  gone from scrollback. With the pull off nothing was lost. `Terminal.tsx` turns it
  off for local and elevated panes through a shim-only
  `ghostty_terminal_set_resize_pull_scrollback`; `shim.test.ts` pins both
  behaviors against the shipped binary, so it runs on CI.
- **`e50779498`** (#14317) — `OPT_RENDER_HOLD`, a callback at the exact byte
  where synchronized output (mode 2026) begins and ends. Before it the core
  only set the mode bit, and we did not read that either, so a redraw split
  across two chunks was drawn half-finished. The shim takes the render
  snapshot inside the callback and leaves it alone until the hold ends;
  `renderFrame` skips a frame while `ghostty_render_state_is_held` says the
  captured one is already up, and a hold ends after one second whatever the
  program does. The snapshot's own scrollback depth is recorded with it
  (`ghostty_render_state_get_scrollback_length`), because during a hold the
  live count runs past the frame being shown and copy maps rows through it.
  `renderHold.test.ts` pins it against the shipped binary; six of its eight
  cases fail with the callback left uninstalled. The capture costs 0.7 µs per
  synchronized frame at 80x24 and 5.4 µs at 200x60.

  **Checked in a browser against the real renderer**, which found a bug the
  shim tests could not: the frame that draws a hold's capture cleared the
  pending redraw, so `is_held` was never asked again and the timeout never
  fired — a program that set 2026 and died froze the pane until other output
  arrived. The frame now stays pending while a hold is up, and
  `renderHoldLive.test.ts` drives `renderFrame` itself to pin it; it fails
  with the fix reverted.

Also taken: **`079502e23`**, a sorted-set mode lookup (a mode get 10.5 ns ->
3.2 ns upstream), and **`12542b392`**, Unicode 18 through `uucode`. The latter
changes widths only for the new codepoints, which nothing in
`gridSnapshot.test.ts` uses.

Inert here: Windows page reclaim (`95cfbbb05`, gated on `.windows`), the Windows
`TinyIo` (`f6cb8312b`), kitty's Windows path blocklist (`0b5446364`),
NULL-for-empty from the `*_alloc` formatters (`dd2edd760` — we call none of
them), and `compressPage`'s smaller memset (we never call `compress`).

One build-side change to know about before the next rebuild: `translate_c` is
now a path dependency (`pkg/translate-c`) whose own dependency is fetched from
**codeberg.org**, eagerly, because `build.zig` imports it at top level. The
first build at this pin failed on a codeberg outage with `unable to connect to
server: Timeout`, and there is no mirror on `deps.files.ghostty.org` or GitHub.
Waiting it out worked; `zig fetch <url>` run from the checkout pre-seeds the
cache (hash `translate_c-0.0.0-Q_BUWhVNBwDOEcIqub4VFPJPB6D9dgwzUMHTX5KWr8Xr`).

The binary grew **2,526 bytes** (1,127,956 -> 1,130,482). `scrollbackLimit.test.ts`
passes unchanged, so `SCROLLBACK_BYTES_PER_CELL` and the tier table stand, and
both parse probes land inside the ranges quoted above (search 0.8x-0.9x, raw
cells 0.9x-1.2x).

### Moving from `4540d499` (2026-08-28) to `492300ca`

148 commits over seven days, 27 of them in the vt library, a clean fast-forward
and **no ABI break**: no header changed at all, so the shim needed nothing. The
export count went 181 -> 189, all eight of them the new search API
(`ghostty_search_{new,free,tick,feed,run,set,get,get_multi}`), plus
`ghostty_terminal_point_from_grid_ref` which is not new but is now reachable
work for us. None are wired up; see `NATIVE_SEARCH_PLAN.md`.

Taken for the **key encoder**, which we drive live from `KeyEncoder.ts` on every
keystroke. Upstream built a harness comparing every US-layout combination
against xterm patch 411 and fixed what it found:

- **`4406cea3`** (#14144) — Ctrl-modified characters were encoded as C0 bytes
  under xterm's `modifyOtherKeys` 2. They are not: MOK2 wants the `CSI 27;...~`
  form. Ctrl+A went from the byte 0x01 to `CSI 27;5;97~` here. Any program that
  turns the mode on and leaves it on — emacs is the usual one — was
  reading the wrong thing from us for every Ctrl+key.
- **`e7bdda99`, `cc3fd8a7`, `37e3cdd2`, `636a2f35`** (#14145) — F13 through F25
  gained xterm's editing-key codes (F13 `CSI 25~`, F25 `CSI 46~`), Help and
  Context Menu became 28 and 29, Alt+Escape gained `CSI 27;3;27~` under MOK2,
  and the numeric keypad stopped falling through to a generic MOK2 encoding in
  normal mode. Context Menu is a physical key on most Windows keyboards, and
  before this it encoded to nothing at all.
- **`587e08f3`** (#14146) — legacy Alt-as-Escape prefixed only the first byte of
  a non-ASCII character. Alt+é sent `ESC` plus half of a two-byte sequence; it
  now sends the whole of it.

All of that is pinned in `KeyEncoder.test.ts`, including a `modifyOtherKeys`
case that did not exist before, and each new assertion was run against the
previous binary and watched to fail — Alt+é, F13 and MOK2 Ctrl+A are the three
that do.

Also taken, and worth nothing to us on its own: **`c2906398`** (#14081), the
`RefCountedSet.addWithId` over-count that over-provisions style memory.

Inert here: **#14137**, the big "treat zero as empty so fresh mmap pages are
never touched" work (48 KB -> 16 KB dirty per empty terminal upstream), reaches
nothing on wasm — `PageList.zig` `@memset`s the page anyway on freestanding
because "the WasmAllocator reuses freed slots without zeroing". **#14138** does
apply, being plain heap: the 1 KiB kitty temp-dir buffer is allocated only when
set (we never set it), `DynamicPalette` stops carrying a second 1 KiB copy of
the default palette, and the pin pool preheats two pins instead of eight.

The binary grew **7,883 bytes** (1,120,073 -> 1,127,956) — the search API is
45,478 bytes of that, measured by building the same commit with
`-Dvt-features=-search` (1,082,478 bytes), so everything else is a net saving.

`SCROLLBACK_BYTES_PER_CELL` was re-measured across all four tiers at 80 and 200
columns, old binary against new: 8.56-10.50 bytes per cell on both, differing by
at most 0.08, with the heap landing on the same step every time. `d2ff6d77`
cache-line-aligns the cell array and it costs nothing measurable. 9.2 and the
tier table stand.

### Moving from `5851d986` (2026-08-22) to `4540d499`

131 commits over six days, a clean fast-forward, and **no ABI break**: nothing
was removed and one export was added, `ghostty_terminal_paste` (`60a1ae2d`),
which the shim ignores. `abi.manifest.test.ts` re-verified every struct layout
against the new binary.

Unlike the previous bump, this one was taken for **six** terminal-core fixes,
all of them reachable from ordinary remote output:

- **`eb722cb2`** — erasing a wrapped wide character at the start of a row (ECH
  or DCH) also clears the spacer head at the end of the *previous* row, but only
  the cursor row was marked dirty. With both rows visible an incremental render
  kept the stale spacer head on screen. This is the one that matters most here,
  because the renderer is driven off exactly those per-row dirty flags.
- **`0f35043c`** — the ground-state UTF-8 fast paths classified only 0x00-0x0F
  and ESC as C0, so 0x10-0x1A and 0x1C-0x1F were decoded as ordinary codepoints
  and printed. Wrong grid, and bizarre font fallback with it (U+0014 finding CJK
  fonts). Upstream #14021.
- **`40a40f84`** — the same fast paths printed UTF-8-*decoded* C1 controls.
  Now dropped, matching xterm; libvte executes them and there appears to be no
  standard either way.
- **`4e817e79`** — `dcs_passthrough` forwarded only 0x00-0x7E, so any DCS
  payload carrying UTF-8 was corrupted: in "Ü" (0xC3 0x9C) the 0x9C acted as
  8-bit ST and ended the string mid-character, and a payload byte of 0x9B moved
  the parser to `csi_entry`, executing the remainder of the payload as control
  sequences. Fixed in the parse table only, deliberately diverging from
  vt100.net exactly as `osc_string` already does.
- **`b31fbc84`** — scroll, line-insert and erase cleared cells but left row
  metadata (wrap flags, semantic prompt state) behind, which the fast paths in
  `grow` and resize then adopted. Upstream #13940; benchmarked as free.
- **`9313d580`** — clearing the screen into scrollback across a page boundary
  left the cursor holding style and hyperlink IDs belonging to its old page. A
  debug build traps; a release build silently corrupts reference counts, which
  is what we ship. Found by fuzzing in #13991.

The three parser fixes were checked differentially against the previous binary
before this was written: `A\x14\x15\x16B` printed the control codes, `A<U+0085>
<U+009B>B` printed both C1s, and `ESC P q ; Ü ; tail ST X` printed `;tailX`
instead of `X`. All three are correct on this pin.

Inert here, as before: the large kitty clipboard / paste / drag-and-drop batch
(`6959fd46`..`bc2f7d7d`, plus mode 5522) needs callbacks we do not register, and
`94b6dae4` explicitly gates 5522 reports on a clipboard-read callback — which
sits well with leaving `CLIPBOARD_READ = 38` unset. `dda8e6f3`'s secure-random
override is a swappable pointer used only by clipboard grants. `ee8095d3` is
snapshot-only and we call no snapshot API. `8c5bc3d2` SIMD-optimizes OSC string
reading, which is the path `oscScanner.ts` runs ahead of; both parse probes were
re-run and are unchanged.

That batch is most of the cost: the binary grew **71 kB** (1,049,099 ->
1,120,073) for six fixes we wanted and a clipboard protocol we cannot reach.
Which is the sharpest argument yet for `-Dvt-features` below.

`scrollbackLimit.test.ts` drives this binary for both the footprint staircase
and the retention band, and passes unchanged — so `SCROLLBACK_BYTES_PER_CELL`
and the tier table still hold at 9.2 and their measured budgets despite the
extra static data.

### Moving from `d9ffbbf17` (2026-08-19) to `5851d986`

131 commits, a clean fast-forward, and **no ABI break at all** — the export
surface is byte-for-byte the same 180 names, and every struct layout `abi.ts`
transcribes is unmoved (`abi.manifest.test.ts` re-verified against the new
binary). The bump was taken for one commit:

- **`33cda4dc`** — a use-after-free in `Terminal.print`'s wide/grapheme path.
  Four sites held a raw cell pointer across an operation that can grow, and so
  replace, the page underneath it: the spacer-tail write growing the page to fit
  the cursor hyperlink, the grapheme move after a wrap, the `appendGrapheme`
  loop, and `printCell`'s assert after a failed hyperlink write. In wasm the
  result is a write into freed linear memory — silent corruption, not a trap.
  The hyperlink variants need OSC 8 output (`ls --hyperlink`, `gh`, `delta`)
  alongside an emoji; the wrap variant needs only a VS16-widened character
  landing at the right margin, which is ordinary remote output. Upstream
  #11261.

Everything else in the range is inert here: kitty graphics (animation, relative
placements, validation), the new kitty clipboard protocol (OSC 5522), and OSC 99
desktop notifications. The binary grew 19.5 kB (1,029,546 -> 1,049,099) carrying
them, which is the argument for `-Dvt-features` below rather than against the
bump.

One addition worth knowing about and **deliberately not adopted**:
`GHOSTTY_TERMINAL_OPT_CLIPBOARD_READ = 38` (`e03475c0`), which answers OSC 52
`?` queries. Leaving it unset is the point — it is a read channel from the
user's clipboard to whatever is on the far end of the connection.

### Moving from `6b22215c` (2026-08-14) to `d9ffbbf17`

120 commits, another clean fast-forward, and **two more ABI breaks**:

- **`a8e9b413f`** retired the type-specific wasm allocators.
  `ghostty_wasm_alloc_u8_array` / `_free_u8_array` / `_alloc_usize` /
  `_free_usize` are gone; there is one `ghostty_wasm_alloc(len)` /
  `ghostty_wasm_free(ptr, len)`, plus a new `ghostty_wasm_take_opaque(slot)` that
  replaces reading the slot with a `DataView`. Buffers are now aligned to the
  target's maximum C ABI alignment (16), which several call sites here were
  quietly assuming. This is most of the 201 -> 180 drop.
- **`16c833c5f`** removed `ghostty_render_state_colors_get` in favor of an
  `RS_DATA_COLORS` key, and added `RS_DATA_CURSOR` — a structured cursor read
  that replaces the eight separate gets a renderer needed per frame.

Note the split this exposed: `KeyEncoder`, `MouseEncoder` and `pasteEncode` live
outside `main/` but talk to the **raw** `main` ABI, not the shimmed one. They are
easy to miss when migrating and the failure is a load-time
`ghostty_wasm_alloc_u8_array is not a function`. `tools/parse-probes/` boot both
binaries in one process, so they keep the legacy names and get them supplied over
whichever API the binary has — see `tools/parse-probes/allocCompat.mjs`.

Two things adopted but not yet used: `RS_DATA_CURSOR`/`RS_DATA_COLORS`, and
upstream's `-Dvt-features` (`1fdbb8c91`) for trimming the binary. The shipped
`.wasm` fell 22% on its own (1,319 kB -> 1,030 kB) without it.

### Moving from `48d85eae` (2026-08-04) to `6b22215c`

This pin is 294 commits ahead, a clean fast-forward. Three things matter:

- **ABI BREAKING (upstream `cfc19e805`).** `ghostty_terminal_mode_get` and
  `_mode_set` are **gone**, folded into the generic
  `ghostty_terminal_get`/`_set` under `GHOSTTY_TERMINAL_DATA_MODE = 37`, which
  is an *in/out* key taking a `GhosttyTerminalModeConfig`. This is the whole
  export-count decrease (−2), partly offset by `+ghostty_terminal_vt_write_until_ground`.
  `main/shim.ts` does the struct dance; `main/abi.ts` carries the offsets.
- **wasm now builds with `simd128` by default** (upstream `87f69a12e`), and the
  batched parse path is no longer gated on `build_options.simd`. Same build
  command, different code. See `../src/lib/ghostty/vendor/README.md`.
- **Measurements below are from the previous pin unless stated.** Upstream
  landed a large wasm-embedder performance push in this range (`vt_write`
  1.4x-13x, full-screen cell reads ~10x via a new bulk row API). Nothing here
  has been re-benchmarked against it, so treat the numbers as conservative
  rather than current.

Note also that both `tools/parse-probes` scripts need the **v1.3.1** binary as
their comparison arm (`vendor-131/`), not `vendor/` — that path has held a
*main* build since the port, and passing it produces
`ghostty_terminal_new_with_config is not a function`, which looks like a bad
build and is not one. The default was corrected on 2026-08-14.

### Building the pinned binary

```sh
git clone https://github.com/ghostty-org/ghostty.git
cd ghostty && git checkout 3b9972e41e7644502d808d324c3ba61697d490cd
git apply ../patches/ghostty-main-esc-k.patch   # #176, the only carried fix
zig build -Demit-lib-vt=true -Dtarget=wasm32-freestanding -Doptimize=fast
# -> zig-out/bin/ghostty-vt.wasm
```

Requires **Zig 0.17.1** (`minimum_zig_version` in `build.zig.zon`), against
0.15.2 for the v1.3.1 build. Zig 0.17 renamed the optimize modes, so the flag
is `-Doptimize=fast`. The old `ReleaseFast` is still accepted as an alias and
builds a byte-identical binary. Linux or WSL — building natively on Windows hits a
Zig `ftruncate`/`FileTooBig` bug in the unicode table generator.

## ABI facts that cost time to find

None of these are derivable by reading the headers, and each fails *silently*.

- **`GhosttyPoint` is `tag@0, x@+8, y@+12`, and it is 24 bytes, passed by
  pointer.** `point.h` declares `{ tag; value }` over
  `{ uint16_t x; uint32_t y; }`, which reads as `x@+4, y@+8`. The union carries
  an 8-aligned member so `value` starts at +8. Get the offsets wrong and the
  coordinates land in each other's fields — you read a real cell from the wrong
  place, with no error. The tell is `y=1` returning column 1 of row 0.

  **The size said 16 here until 2026-08-19 and that was wrong.** The union is 16
  bytes, not the 8 its coordinate arm uses, so the struct runs to 24. Probing
  found every offset and could not find the size, because a field nobody reads
  has no observable position. Nothing broke — the core over-read into the unused
  arm — but `ScrollbackReader` under-allocated it and zeroed two thirds of what
  its own comment said had to be zeroed. This class of error is now caught by
  `src/lib/ghostty/main/abi.manifest.test.ts`, which asserts every layout here
  against `ghostty_type_json`; prefer that over probing for anything new.
- **`GhosttyCell` is a `uint64_t`**, the same packed cell as
  `ROW_CELLS_DATA_RAW` — not an opaque handle. `codepoint = (lo >>> 2) & 0x1FFFFF`.
  It is passed to `ghostty_cell_get` **by value**, i.e. as an i64 argument.
- **`GhosttyGridRef` is `{ size u32 @0, node ptr @4, x u16 @8, y u16 @10 }`** in
  caller memory, so a row is walked by **mutating `ref.x`** rather than
  re-resolving. This is the difference between 0.8x and 9.1x.
- **`grid_ref` resolution is O(scrollback depth)** — 14 ns at row 0, 188 ns at
  row 39,540. One resolve per row amortizes it over `cols` cells; one per cell
  does not.
- **`get(state, ROW_ITERATOR, out)` wants the slot holding the handle**, not the
  handle. `render.zig` does `const it = out.* orelse ...`. Otherwise -2.
- **The constructor is `ghostty_terminal_new(alloc, result, cols, rows)`** —
  four args, no options struct. Scrollback is a `terminal_set` option.
- **Per-row dirty is cleared by the consumer.** Unless each row read is cleared
  with `row_set(iter, ROW_OPTION_DIRTY, false)`, every row reads dirty from the
  second frame on and a dirty-only pass quietly becomes a full one.
- **Both scrollback caps bind independently.** Setting only
  `OPT_SCROLLBACK_MAX_LINES` left 456 rows of a requested 10,000 at 200 cols,
  byte-pruned. Set `OPT_SCROLLBACK_MAX_BYTES` too.
- **`ghostty_terminal_vt_write` returns `void`**, not a `GhosttyResult`, unlike
  almost every neighboring call. Processing failures come back out-of-band via
  `T_DATA_VT_PROCESSING_ERROR`. Wrapping it in an `expectOk`-style check
  compares `undefined` against 0 and throws on a write that worked.
- **`row_iterator_next` and `row_cells_next` return bools**, not results, so a
  result check around either inverts it exactly: a successful advance (1) reads
  as failure and an exhausted iterator (0) reads as success.
- **`GhosttyStyle` is read out of caller memory** — there is no `style_get` —
  and its 72-byte layout is not what `style.h` reads as: the color union is
  8-aligned, putting the booleans at 56-63. `size` is versioned in both
  directions; the callee writes back what it filled.
- **`GhosttyColorRgb` is 3 packed bytes.** At stride 4 a palette of
  `rgb(i, 100, 200)` resolves index 7 to `(100, 200, 0)` — shifted, plausible,
  wrong.
- **`terminal_set`'s `value` points *at* the data.** For a scalar that is a
  pointer to the scalar; for `OPT_COLOR_PALETTE` it is the array pointer itself.
  A pointer-to-pointer returns `SUCCESS` and leaves every color black.
- **Cells with no explicit color report `INVALID_VALUE`**, not a color. Our
  ABI pre-resolves defaults on the far side of the boundary, so any reader has
  to substitute the configured foreground/background itself.
- **The packed cell's payload is a union** — a codepoint, *or* a background
  color for a cell with no text. Unpacking it unconditionally turns a blank
  painted by `ED`/`EL` into a control character: a cleared row with background
  `0x445566` reads back as codepoint 1. Check the content tag first.
- **`grid_ref` has no resolved-color accessor.** The render iterator's
  `FG_COLOR`/`BG_COLOR` keys flatten a cell's color from its three sources;
  `grid_ref` hands over the raw cell and the style and nothing else, so a reader
  has to reproduce the rule — foreground from the style with palette indices
  resolved, background from the cell's **content tag ahead of** the style. The
  order only shows on cleared regions.
- **`grid_ref_graphemes` does not answer a null-buffer length query.** Asked
  with `buf = 0, len = 0` it reports nothing rather than the size required.
  Give it a real buffer; it writes the needed length even when it has no room.
- **Callback options take the function pointer *itself* as `value`** — not a
  pointer to it, unlike every scalar option. The wrong form returns
  `GHOSTTY_SUCCESS` and then traps inside `vt_write` with "table index is out of
  bounds", because the core used the address as a table index.
- **A JS closure cannot be installed as a callback.** It is not a `funcref`;
  `Table.set` rejects it and `WebAssembly.Function` is unavailable. An exported
  wasm function is valid, so `effects.ts` carries a hand-assembled trampoline
  module. The build exports `__indirect_function_table` and it is growable,
  which is what makes this possible at all.
- **Effect callbacks fire *during* `vt_write`, not after**, and must not
  re-enter it on the same terminal. Buffer and hand over once the write returns.
- **Replies are only valid for the duration of the callback.** Copy them; a view
  over wasm memory is overwritten by the next write.
- **`ghostty_terminal_mode_get` takes three arguments, not four.** Our ABI takes
  `(mode, is_ansi)`; `main` folds both into one `GhosttyMode` — a DEC private
  mode is its bare number, an ANSI mode is `number | 0x8000`. The four-argument
  call fails in the worst available way: JS drops the extra argument, the *out
  pointer* lands in the mode slot, the write goes to address 0, and the call
  returns `SUCCESS` while the caller reads its own stale buffer. A mode query
  then answers "still set" forever. `GhosttyMode` is declared in a header we do
  not vendor, so the encoding was probed: after `ESC [ 4 h`, mode `4` reads back
  false (DEC 4 exists and is unset) and `4 | 0x8000` reads back true.
- **Our `is_row_wrapped` is main's `ROW_DATA_WRAP_CONTINUATION`**, not
  `ROW_DATA_WRAP`. The pair are the two ends of one wrap, both answer plausibly,
  and `logicalLines` joins on "this row continues the one above". Taking `WRAP`
  shifts every joined line up by a row: on a two-row line the vendored build
  flags row 1 and `WRAP` flags row 0.
- **The cursor style enum is renumbered.** Ours is block=0, bar=1; main's is
  bar=0, block=1 (underline and hollow agree). Passing the value through gives
  every DECSCUSR the other shape, with no call ever failing.
- **Cursor viewport coordinates are `uint16_t`,** as are `COLS`/`ROWS` — reading
  them as words happens to work only while the scratch above them is zeroed.
  Their validity is gated by `CURSOR_VIEWPORT_HAS_VALUE`; when it is false the
  x/y are explicitly undefined, so "visible" on our side has to mean both.
- **A default foreground only sticks if a background is set too.** Set
  `OPT_COLOR_FOREGROUND` alone and the *render state* reports plain white
  forever, while `terminal_get(COLOR_FOREGROUND)` reports the color that was
  set — the two disagree, so nothing looks wrong. Set both, in either order,
  and both apply; black counts. This bites through our config, where `0` means
  "let the core pick": a theme whose background is `#000000` packs as 0, the
  background set gets skipped, and every unstyled cell in the pane is drawn in
  the wrong foreground. The shim therefore writes both always, substituting the
  core's current value for a zero field. Found by the `run-wrustty` driver, not
  by the suite — no test had a black background.
- **The default scrollback budget is 10,000 *bytes*** — 370 rows at 200 columns.
  Measured, not read. Anything that creates a terminal and does not set
  `OPT_SCROLLBACK_MAX_BYTES` has a scrollback of nothing much. Setting bytes
  alone is enough; `MAX_LINES` is unset by default and does not bind.

## What each export becomes

Our 83 exports against `main`'s 202: 54 names are shared, 29 are not. None of
the 29 is a blocker. Full mapping:

### Direct key lookup on the generic `get`/`set` (18)

| ours | `main` |
| --- | --- |
| `render_state_get_cols` | `render_state_get` + `DATA_COLS` |
| `render_state_get_rows` | `DATA_ROWS` |
| `render_state_get_cursor_x` | `DATA_CURSOR_VIEWPORT_X` |
| `render_state_get_cursor_y` | `DATA_CURSOR_VIEWPORT_Y` |
| `render_state_get_cursor_visible` | `DATA_CURSOR_VISIBLE` |
| `render_state_get_cursor_style` | `DATA_CURSOR_VISUAL_STYLE` |
| `render_state_get_cursor_blinking` | `DATA_CURSOR_BLINKING` |
| `render_state_get_fg_color` | `DATA_COLOR_FOREGROUND` |
| `render_state_get_bg_color` | `DATA_COLOR_BACKGROUND` |
| `render_state_is_row_dirty` | `row_get` + `ROW_DATA_DIRTY` |
| `render_state_mark_clean` | `row_set` + `ROW_OPTION_DIRTY` |
| `render_state_get_grapheme` | `row_cells_get` + `GRAPHEMES_LEN`/`GRAPHEMES_BUF` |
| `terminal_get_mode` | `terminal_mode_get` (three args; `is_ansi` is bit 15 of the mode) |
| `terminal_write` | `terminal_vt_write` |
| `terminal_is_alternate_screen` | `terminal_get` + `DATA_ACTIVE_SCREEN` |
| `terminal_has_mouse_tracking` | `DATA_MOUSE_TRACKING` |
| `terminal_get_scrollback_length` | `DATA_SCROLLBACK_ROWS` |
| `terminal_new_with_config` | `terminal_new` + `terminal_set` per option |

### Replaced by design (1)

`render_state_get_viewport` → the row/cell iterator. This is the rewrite.

### Moves to `grid_ref` (6)

`terminal_is_row_wrapped`, `terminal_is_scrollback_row_wrapped`,
`terminal_get_scrollback_line`, `terminal_get_scrollback_grapheme`,
`terminal_get_hyperlink_uri`, `terminal_get_scrollback_hyperlink_uri`.

`grid_ref` addresses scrollback and viewport alike, so our viewport/scrollback
split collapses into one path. `ghostty_grid_ref_hyperlink_uri` and
`ghostty_grid_ref_graphemes` exist; wrap comes off `ghostty_row_get` +
`ROW_DATA_WRAP` / `ROW_DATA_WRAP_CONTINUATION`.

### Changes model (4)

- `terminal_has_response` / `terminal_read_response` → **`OPT_WRITE_PTY`**, a
  registered callback, instead of polling a queue. **Done** — `main/effects.ts`.
  This was the one with a correctness cliff: `vt_write` by default *"only
  process sequences that directly affect terminal state and ignores sequences
  that have side effect behavior or require responses"*, so until effects are
  wired everything renders correctly and device-attribute/status queries
  silently go unanswered. A test pins that default so it stays a known fact
  rather than a rediscovered one.
- `terminal_last_reset_seq` / `terminal_last_cursor_style_seq` → **superseded,
  but not yet replaced.** They exist because RIS discards a configured cursor
  and the host wants it back only if the application did not then set its own.
  `main` has `OPT_DEFAULT_CURSOR_STYLE` and `OPT_DEFAULT_CURSOR_BLINK`, so the
  core holds the default across a reset and the ordering question disappears.
  Setting them needs a cursor style in `TerminalConfig`, which it does not
  carry, so the shim answers both with 0 and `restoreCursorAfterReset` never
  fires. Tracked in the status list — it is the port's one open behavior gap.

## Native search, and the four types it brought with it

`NativeSearchController` is the second thing after `KeyEncoder` to reach past
the shim and talk to `main` exports directly, for the same reason: the v1.3.1
build has no `ghostty_search_*` at all, so there is nothing to shim them to.
`create` returns null when they are missing and the engine keeps the JS
`SearchController` — which it has to keep anyway, because the core's matcher is
byte-exact except for ASCII case and cannot do regex or a case-sensitive query.
`GhosttyEngine.search` routes on exactly that. `docs/NATIVE_SEARCH_PLAN.md` is
the full record.

The ABI facts, none of them guessable and all of them now asserted against
`ghostty_type_json` in `abi.manifest.test.ts`:

- **`GhosttySelection` is 32 bytes**: `size@0`, `start@4`, `end@16`,
  `rectangle@28`, where the endpoints are 12-byte `GhosttyGridRef`s rather than
  coordinates. It is a *sized* struct, so its first word must be written before
  the core reads it — including into **every element** of a selection buffer,
  which the core reads element by element rather than taking the first one's
  word for it.
- **`GhosttySelectionBuffer` is the two-call protocol**: `{ ptr, cap, len }`,
  and asking for the required size (`ptr = 0, cap = 0`) answers
  `GHOSTTY_OUT_OF_SPACE` with the count in `len` — **not** success. Code that
  runs the query through `expectOk` throws on the normal path.
- **`GhosttyPointCoordinate` is not `GhosttyPoint`.** It is the out-parameter of
  `point_from_grid_ref`, it is 8 bytes, and `y` is at +4 (a u32 after a u16 is
  aligned), against the 24-byte union-carrying `GhosttyPoint` above.
- **`GhosttyString` is `{ ptr, len }`** and the needle's bytes are copied, so
  the buffer they came from is free the moment the call returns.

And three facts about behavior that cost as much to find as any layout:

- **A match is only valid until the next terminal write.** Every read here is
  feed, read, convert to plain integers, done — nothing is cached across a
  frame, which is the opposite of what `SearchController` does.
- **Counts are stale until fed.** A write with no feed leaves
  `TOTAL_MATCHES` reporting the old number while the status still says
  COMPLETE, which reads exactly like a correct answer. `nativesearch.mjs`
  demonstrates it on purpose.
- **`VIEWPORT_MATCHES` is the core's viewport, not ours.** We scroll by our own
  offset and never move the core's, so that field describes the bottom of the
  buffer no matter where the pane is looking. It shipped that way for an hour
  and drew no highlights at all on a scrolled-back pane. The controller uses
  `MATCHES` — the whole list, descending by row — and binary-searches it for
  the visible window.

## Status

- [x] Decision evidence gathered (`iter.mjs`, `search.mjs`, `gridrefdepth.mjs`)
- [x] Upstream pin chosen and justified
- [x] Full export mapping
- [x] `src/lib/ghostty/main/abi.ts` — constants and typed export surface
- [x] `abi.parity.test.ts` — the constants driven against a real build at the
      pin. Six checks, green. Skips when no binary is provided, which is CI.
- [x] **Grid parity: identical bytes through both binaries, compared per cell.**
      `src/bench/gridSnapshotMain.ts` + its test. Nine cases green: text and
      cursor, all eight attributes, all five underline styles plus overline,
      palette and rgb colors, default colors, wide glyphs, scrolling, and a
      styled full screen. `search.mjs check` covers the scrollback half.
- [x] `GhosttyStyle` mapped onto our `flags` / `attrs2` bytes
- [x] **Viewport read onto the iterator** — `main/ViewportReader.ts`, asserted
      **byte-identical** to `get_viewport` across ten cases. It fills the same
      packed 16-byte buffer the renderer already consumes, so nothing
      downstream changes.
- [x] **The shim: our whole export surface over `main`** — `main/shim.ts`.
      Supersedes the "two call sites" plan below, which was too narrow: the
      viewport is two call sites, but `GhosttyEngine` reaches for twenty-odd
      exports across the render loop, search, links, mouse reporting and resize,
      and all of them move with the binary. So the boundary moves instead of the
      callers — `shimMainWasm(instance)` hands back exactly the `GhosttyExports`
      object the app already talks to. 24 cases in `shim.test.ts`, each driving
      **both builds through the same call sequence** and comparing: viewport
      bytes, cursor position and shape, dimensions, modes, alternate screen,
      mouse tracking, scrollback depth and rows, wrap in both coordinate spaces,
      graphemes, replies, and two terminals in one instance.
      `isMainBuild(instance)` selects on the binary rather than a build flag.
- [x] **`instantiateGhosttyModule` selects the ABI from the binary.** One
      branch on `isMainBuild(instance)`, so which `.wasm` is vendored is the
      whole of the switch and no build flag can fall out of step with it.
- [x] **Cursor restore across RIS, without the host doing it.**
      `TerminalConfig` carries `cursorStyle` / `cursorBlink` into
      `OPT_DEFAULT_CURSOR_STYLE` / `_BLINK`, and the core holds the preference
      across the reset. `last_reset_seq` / `last_cursor_style_seq`,
      `restoreCursorAfterReset` and `shouldRestoreCursor` are **removed** —
      `cursorResetLive.test.ts` passes unchanged through the new mechanism,
      which is what made deleting the old one safe rather than hopeful. The
      residue: a preference changed *after* a pane opens reaches the live cursor
      but not that pane's reset default.
- [x] **Scrollback reads onto `grid_ref`** — `main/ScrollbackReader.ts`, also
      byte-identical, nine cases including cleared regions and clusters.
- [x] **Responses onto `OPT_WRITE_PTY`** — `main/effects.ts`. Ten cases,
      including a *negative* one pinning the silent default (no callback, no
      replies) and a comparison against what the vendored queue answers for the
      same queries.
- [x] `#176` extracted as a standalone patch against the pin, and a binary at
      the pin built with it applied — `patches/ghostty-main-esc-k.patch`,
      `main/vendor-main/`. The parity suite asserts the *behavior* (an `ESC k`
      payload is swallowed), not `git apply`'s exit code.
- [x] **The binary swapped.** `vendor/ghostty-vt.wasm` is `main` at the pin,
      stripped: 1,308,136 bytes against 742,403, the port's whole size cost.
      `vendorIntegrity` re-pinned, `gridSnapshot` (against xterm.js) green, and
      the full suite green — 906 tests, the engine running on `main` throughout.
      The v1.3.1 build moved to `vendor-131/` and is now the comparison oracle:
      without a second implementation the parity suites would be comparing
      `main` with `main` and passing for nothing.
- [x] **Scrollback re-measured, because its costs are the core's.** A row costs
      ~9.2 bytes per cell on `main` against 12.65 on v1.3.1, and the bigger
      binary moves every WASM heap step, so both `SCROLLBACK_BYTES_PER_CELL` and
      the footprint tier table were re-derived by flooding the new core. The
      tiers now buy *more* depth from smaller budgets. Nothing but
      `scrollbackLimit.test.ts` would have noticed: the setting is a byte budget
      and every symptom of getting it wrong is silent.

### What reaches past the shim

The three input encoders: keys (`lib/ghostty/KeyEncoder.ts`, constants in
`main/keyAbi.ts`), the mouse (`lib/ghostty/MouseEncoder.ts`, constants in
`main/mouseAbi.ts`), and paste (`lib/ghostty/pasteEncode.ts`). They are the
only things in the app that talk to `main`'s exports directly rather than
through `GhosttyExports`, and the reason is structural rather than laziness:
the shim's job is to present *our* 83-export ABI over main's 202, and our ABI
has no input encoding in it at all — there is nothing on the v1.3.1 build for
it to be shimmed *to*. Adding it to `GhosttyExports` would mean inventing an
export that only one of the two implementations could ever answer, which is
exactly the shape the shim exists to avoid.

So each of them checks its exports are present and says so when they are not —
`create` returning null for the two encoders, `hasPasteEncoder` for the third.
That means a pane with no control keys, one that reports no mouse, or one that
falls back to counting lines before a paste; only the oracle build can produce
any of it and no user can reach it.

Paste is a module of functions rather than a class because that is what it is
upstream: no handle, no terminal, no state. Bracketing is passed in by the
caller, since DEC 2004 is the only terminal state involved.

That surface is 30 exports (`ghostty_key_event_*`, `ghostty_key_encoder_*`,
`ghostty_mouse_event_*`, `ghostty_mouse_encoder_*`, `ghostty_paste_*`),
declared on `GhosttyMainExports` with the same rule as the rest of that
interface: listed because there is a use for it and the signature has been
checked. Checked literally, for the mouse: `GhosttyMousePosition` is two floats
passed *by value* in the header, and on wasm32 that lowers to a pointer, which
was read off the binary's own type section rather than assumed. And for paste,
`ghostty_paste_encode` modifies its **input** buffer in place, so a retry has
to refill it rather than reuse what the failed call left behind.

With paste done, the hand-rolled input paths are gone. What is left out here is
policy rather than encoding: which button is held, how often motion is worth
sending, and whether to ask before pasting.

### Left open

- **Two exports the app no longer needs.** `render_state_is_row_dirty` has no
  caller (the shim implements it honestly anyway — a stub answering "clean" is
  the shape of bug that hides itself), and `hyperlinkId` is 0 on every cell
  because main's render iterator does not carry one. `LinkController` works off
  text, so nothing reads it; a hyperlink-aware feature would need `grid_ref`.
- **Per-row dirty is now correct, and still uncalled** (`2e62b73`). Two things
  were wrong under the honest implementation and only findable by measuring:
  `mark_clean` cleared the global flag and not the per-row layer, so a viewport
  stayed every-row-dirty forever after — invisible while nothing reads it, and
  quietly wrong on the *second* frame for the first thing that does — and
  `rowDirty` walked the iterator y times to reach row y instead of using
  `next_dirty` to jump between dirty rows. Both fixed, with the two-frame test
  that is the only kind that catches the first. Worth knowing before adopting
  dirty-row rendering: the rows offered include the one the cursor *left*, so a
  one-row edit reports two.
- **The renderer still redraws the whole viewport.** Main can
  skip clean rows at 0.05x-0.14x of a full read (`iter.mjs`), which is the one
  measured *improvement* the new API offers. It was the obvious next thing to
  take; it is now deliberately **not** being taken. Same page, same probe: the
  worst full redraw is 0.21 ms against an 8.3 ms frame, so the saving is a
  fraction of ~2.5% of budget, bought with the most invasive renderer change on
  the list. Tracked as B3 in `docs/EVALUATION_DECISIONS.md`, where it is now
  closed as rejected rather than deferred. The capability is real and stays
  documented here for whoever finds an actual bottleneck on this path — but
  reach for it then, not on the strength of the ratio alone.

### Rebuilding

Producing the binary needs **Zig 0.17.1 on Linux/WSL**. It is installed in the
WSL Debian on this machine at `~/zig-x86_64-linux-0.17.1/zig`, next to 0.17.0 and 0.16.0, which is still
the one on `PATH`; drive it with `wsl.exe -e bash -lc`. The recipe,
the strip step and what has to be re-measured afterward are in
`src/lib/ghostty/vendor/README.md`. Build under `~`, not `/mnt/c`.
