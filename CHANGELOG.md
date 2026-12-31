# Changelog

Notable changes to wRusTTY, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/): while the version is 0.x, a minor
bump means new features and a patch bump means fixes only.

Add entries under **Unreleased** as changes land. `npm run release -- minor`
(or `patch`, `major`, `X.Y.Z`) turns that section into the next version; the
release job publishes it as the GitHub release notes.

## [Unreleased]

## [0.8.3] - 2026-12-31

### Fixed

- Closing the window always ends wRusTTY. On Windows, shutting down the webview
  could hang, leaving a process with no window that kept every later launch from
  opening until it was ended in Task Manager. If closing hasn't finished after
  five seconds, the process now ends itself, with the window's size and position
  already saved.

### Security

- `zbus` is updated to 5.19.2 and `zvariant` to 5.15.2 for RUSTSEC-2026-0724,
  -0740 and -0741, which let another local program cut an app off from D-Bus or
  use up its memory. Only Linux builds use them, so the Windows and Android apps
  weren't affected.

## [0.8.2] - 2026-12-23

### Changed

- The remote files panel's SFTP library is updated from 2.3 to 4.0. Downloads
  keep several reads in flight instead of waiting out one round trip per chunk,
  which is faster on a distant server, and a very large directory lists in
  linear time, in the order the server sends it.

### Fixed

- Download and upload progress in the remote files panel moves and clears
  again. After the panel's first transfer finished, every later one sat at
  "0 B of …" and never went away, even though the files arrived, and a
  multi-file download showed it at once. The notices for saving an edited file
  went through the same channel, and could be lost the same way.
- File handles are released when a transfer or listing ends, including when a
  listing fails, rather than left open on the server.
- An SFTP request sent after the connection's read side stopped fails rather
  than waiting forever, and a request's timeout is counted from when it was
  actually sent.
- A server reply with a status code the library didn't know no longer ends the
  file panel's session, and servers that send extended attributes are read
  correctly. File types are decoded as the protocol defines them, so an entry
  is no longer shown as the wrong kind.

### Security

- A server can no longer make the file panel allocate an arbitrarily large
  packet.

## [0.8.1] - 2026-12-23

### Changed

- The terminal engine is re-pinned to Ghostty `3b9972e4`.

### Fixed

- The mouse wheel no longer turns sluggish over programs that report the
  mouse, like Claude Code's fullscreen view, vim or htop, in a window that has
  been open a long time. They get one report per notch of travel rather than
  one per wheel event, which a busy window merges. A touchpad's small steps
  add up to notches instead of each sending a report.
- Shift+wheel on Windows scrolls scrollback reliably. Windows delivers it
  sideways, and only the vertical part was read, so most of it was lost.
- A program that switches the terminal between 80 and 132 columns (DECCOLM),
  as some network gear menus and serial console tools do, no longer leaves
  the terminal at a width the pane isn't. The screen is still cleared, as it
  is in xterm.
- A full-screen program like vim or less no longer starts on the background
  color the previous one left set.
- A rare crash while resizing a pane that holds many hyperlinks is fixed.

## [0.8.0] - 2026-12-16

### Added

- The remote files panel can select several entries: Ctrl-click (Cmd on macOS)
  toggles one, and Shift-click selects a run. Right-clicking inside the
  selection offers **Download N items…** into one local folder, asking once
  before replacing anything already there, and **Copy N paths**.

### Fixed

- Several downloads started in quick succession no longer leave rows stuck at
  "0 B of …". Each progress row now matches its own file. Before, a row could
  take another download's id, so it never saw its progress or its completion.

## [0.7.6] - 2026-12-11

### Security

- `curve25519-dalek` is updated to 5.1.0 for RUSTSEC-2026-0620, a bug in its
  AVX-512 code. wRusTTY's builds never enable that code, so no shipped version
  ran it.
- `p521` is updated to 0.14.1 for RUSTSEC-2026-0662, which could leak a private
  key used with its prehash signing calls; it comes in through SSH's P-521 key
  support. `serde_json` is updated to 1.0.157 for RUSTSEC-2026-0649, -0650 and
  -0659, including a stack overflow when parsing untrusted input.

### Changed

- The terminal engine is re-pinned to Ghostty `58deb5fb`, the libghostty-vt 1.1.0
  release.

### Fixed

- With the bash shell-integration snippet, resizing a pane while a long
  command is typed at the prompt no longer leaves copies of the command behind.
  Each step of a window-edge drag used to leave one more, and they could write
  over the output above the prompt.
- `clear` on a macOS host clears the screen. The screen used to be pushed into
  the scrollback that `clear` had just erased. Ctrl-L at a prompt still keeps
  the earlier output in scrollback.
- Several rare crashes and a hang in the terminal engine are fixed. They could
  happen while resizing, scrolling, or inserting and deleting lines when the
  screen held many hyperlinks or long combined characters, and the hang could
  use memory until the app was closed.

## [0.7.5] - 2026-11-30

### Fixed

- Pasting could put a couple of spaces at the prompt instead of what you
  copied. A click that moved a pixel or two, such as the one that brings the
  window forward, could cross into the next cell and select two blank cells,
  and copy on select then put those blanks on the clipboard over what you had
  copied. A press now has to travel 4 pixels before it starts a selection, and
  copy on select no longer copies a selection that is only whitespace.

## [0.7.4] - 2026-11-29

### Fixed

- Clicking from one pane to another could leave the new pane taking Enter and
  the arrow keys but dropping every letter you typed. Switching panes now resets
  the pane's link to the Windows input method, the same reset that already ran
  after Alt-Tab. A selection or mouse press in progress survives it, and the
  program in the pane sees no focus change.

### Changed

- A pane dump (Ctrl+Shift+D) now shows the pane's keyboard input state: whether
  its input box has focus, whether a composition is stuck open, and the last 30
  input events. Typed characters are recorded only by kind and length, never by
  value.

## [0.7.3] - 2026-11-28

### Security

- Administrator tabs are refused when wRusTTY runs from a folder your account
  can change, such as the per-user folder earlier installers used. UAC runs
  wRusTTY's own executable, so any program running as you could have replaced
  it, or put a DLL beside it, and taken over the next administrator tab you
  approved. The Windows installer now installs for all users, into Program
  Files.
- Ctrl+clicking a file path in a local pane asks before opening any type that
  isn't known to be harmless. Programs, scripts and disk images (now including
  `.py`, `.pyw`, `.iso`, `.vhd`, `.vhdx`, `.rdp` and `.jnlp`) are shown in
  Explorer instead of opened, as before.
- Opening a remote file from the files panel now asks first for `.sh`, `.bash`,
  `.pl`, `.rb` and `.php`, which an installed interpreter may run rather than
  open. Git for Windows sets this up for `.sh` by default.
- A remote program can show at most three notifications (OSC 9 and OSC 777)
  every 10 seconds per pane, so it can't bury the window in them.
- Importing a color scheme no longer lets the page read a file by path: the
  file picker is opened, and the picked file read, by the app's native side.

### Fixed

- Broadcast input reaches each pane encoded for the program running there.
  A source pane running a program that uses the Kitty keyboard protocol or
  bracketed paste sent the other panes escape sequences their programs never
  asked for, so Enter or a paste could arrive as garbage. Each pane also uses
  its own Backspace setting now.
- F5 and Ctrl+R no longer reload the window when focus is outside a pane,
  which brought it back with no tabs. If the window does reload, the sessions,
  port forwards and SOCKS proxies it had open are closed, rather than left
  running with no way to reach them.
- After you accept a new host key, the connection timeout applies again for the
  rest of the connection, so a server that stops responding no longer hangs
  the pane indefinitely.
- A reply the terminal sends a program (such as a cursor position) is never cut
  short, which could have sent the program a broken escape sequence.

### Changed

- The Windows installer (`.exe`) installs for all users, into Program Files,
  and asks for administrator approval to do it. If you installed an earlier
  version from the `.exe`, uninstall it first: earlier installers put wRusTTY
  in your user folder rather than Program Files.

## [0.7.2] - 2026-11-25

### Security

- `url` is updated to 2.5.9 for RUSTSEC-2026-0592 and `cookie` to 0.18.3 for
  RUSTSEC-2026-0594. Both come in through Tauri.

### Added

- The multi-line paste prompt has a **Paste as one line** button, for a long
  command that arrived broken across lines, such as one copied out of Claude
  Code. Indentation and `\` or backtick continuations are dropped. When the
  text came from another pane over OSC 52, a line that filled that pane's width
  is joined without a space, so a URL or path split at the edge comes back
  whole.

### Fixed

- Text pasted from a keyboard's clipboard panel, such as Gboard's on
  Android, goes through the multi-line paste prompt like any other paste.
  It used to be typed straight into the shell, so each line ran as it
  arrived.
- After vim, less or tmux scrolls part of the screen, a long URL that wraps
  across rows opens and copies whole, and copying a wrapped line no longer
  adds a line break where it wrapped. The scroll used to forget which rows
  had wrapped.
- An emoji with a skin tone, such as ☝🏻, takes two cells in programs that turn
  on grapheme clustering (mode 2027), so the rest of the line lines up.
- A click in a program that tracks the mouse is reported as a press and a
  release, even when nothing moved over the pane first, such as a tap on
  Android or the first click after switching windows. A slight movement
  within the clicked cell was reported as motion in between, which some
  programs, Codex among them, don't take as a click.

### Changed

- The terminal engine is re-pinned to Ghostty `9fd1ebf2`. A tmux pane scrolling
  beside another one processes about 1.5-2x faster.

## [0.7.1] - 2026-11-21

### Added

- On the desktop, dragging a tab along the strip slides the other tabs aside
  to show where it will land. Holding the drag near either edge scrolls an
  overflowing strip.

### Changed

- The connect dialog lists its protocols as SSH, Local, Serial, Telnet on the
  desktop.
- The session menu's **Wake** sends three magic packets a moment apart rather
  than one.
- On Windows, sessions are checked as soon as the network changes, such as
  turning Wi-Fi off with Ethernet connected. One that no longer answers
  reconnects within seconds, instead of sitting frozen for up to three minutes
  until its keepalives run out.
- The terminal engine is re-pinned to Ghostty `9ad3c422`. Full-screen programs
  that redraw by erasing rows process about 40% faster, and output full of
  hyperlinks (such as `ls --hyperlink`) about 20% faster.

### Fixed

- Wake-on-LAN works reliably on a computer with Hyper-V, WSL, VirtualBox or
  other virtual network adapters. With *Broadcast to* blank or set to
  255.255.255.255, the magic packet now goes out every local network instead
  of the one adapter Windows picked, which was often a virtual switch.
- Auto-reconnect works for sessions that had been open more than five minutes.
  Its five-minute budget was counted from when the session connected rather
  than from when it dropped, so a longer-lived session gave up before trying,
  with "could not reconnect after 1 attempts".

## [0.7.0] - 2026-11-14

### Added

- On the desktop, when there are more tabs than fit, arrows beside the tab
  strip scroll it a view at a time, and a list button shows every tab to
  jump to. The mouse wheel scrolls the strip too.
- The active tab stays in sight: once the strip overflows, it holds at the
  edge rather than scrolling away, and opening, switching to or clicking
  into a tab brings it back to its place.

### Changed

- Toolbar buttons that don't apply to the current tab (Find, broadcast,
  logging, port forwarding, remote files) are now dimmed instead of hidden
  on the desktop, so the toolbar and tab strip no longer shift when you
  switch tabs.
- The edge fades on the tab strip now appear only on a side with more tabs.

## [0.6.3] - 2026-11-12

### Security

- `russh` is updated to 0.65 for RUSTSEC-2026-0492: a server could make the
  client act on channels it never opened. The release also covers
  RUSTSEC-2026-0495, in russh's SSH agent server, which wRusTTY doesn't use.

### Changed

- The terminal engine is re-pinned to Ghostty `cf3a8a65`.
- On Android, the key row's pages are turned with a sideways swipe instead of
  the ⋯ key, with dots showing which page is up. Keys now fire when the finger
  lifts, or after it's held still for a moment, so a swipe that starts on a key
  doesn't press it.

### Fixed

- A long URL that a full-screen program breaks across lines itself, like
  Claude Code's sign-in link, is one link across all of its rows. Only the
  first row was a link, so opening or copying it got a truncated URL.

- Resizing a pane taller and narrower at once, such as dragging a window corner
  or changing a split layout, keeps the lines it pulls down from scrollback on
  screen instead of pushing them straight back.
- On a host with Ghostty's own shell integration installed, resizing a pane no
  longer leaves a copy of the prompt behind, or clears the previous prompt.
- With the bash, zsh or fish shell-integration snippet, resizing a pane at a
  prompt no longer leaves a stale copy of a wide prompt above the redrawn one,
  or shows a wrapped command line twice. The snippet now has the terminal
  clear the prompt for the shell to draw again, when the shell will. Re-copy
  the snippet from Settings to pick this up.

## [0.6.2] - 2026-11-07

### Changed

- The terminal engine is re-pinned to Ghostty `27ffca0d`, just past the first stable
  release of its terminal library (libghostty-vt 1.0). Colored and styled output parses
  about twice as fast, and emoji and other combined characters about three times as fast.
  Each scrollback setting also holds about 5% more lines in less memory.

### Fixed

- A connection lost while the vault is locked waits for you to unlock it and then
  reconnects, rather than using up its retries and giving up. It says so in the pane.
- On Android, sessions react to the network changing. A lost one retries as soon as a
  network appears, with a fresh set of retries, and spends none while there isn't one. A
  live one is checked within about 15 seconds, rather than taking about three minutes to
  find out its connection is dead. One that still answers, such as through a VPN that moved
  networks, stays connected.
- On Android, output caught up after the screen is rebuilt is written at the size it was
  written for. A rebuilt screen also keeps its pinch zoom and knows if the keyboard is open.
- On Android, a pane opened or rotated with the keyboard up no longer tells the host about
  the short height, which made programs redraw when the keyboard closed.
- On Android, a screen that falls far behind catches up rather than silently missing output.
- On Android, tapping just below the last row, or on the pane's edge, could leave the
  keyboard unable to open until you switched away from the app and back. A press there
  now counts as a press on the terminal, on desktop too.
- In rare cases, widening a full-screen program's pane, such as rotating a phone with one
  open, could leave the terminal reading memory it had already freed.

## [0.6.1] - 2026-11-04

### Changed

- On Android, dragging a selection scrolls the terminal when a finger nears the edge of what's
  showing. It had to get past the terminal's edge, which there was little or no room for in
  landscape or with the keyboard open.
- On Android, Remote files and Port forwarding take the whole pane. A tap opens a folder or
  starts a download, a file's details sit under its full name, transfers stay at the bottom,
  and the long-press menu stays on screen.
- On Android, tabs size to their titles and the strip scrolls, rather than every tab
  shrinking until no title can be read. Only the active tab shows its close button, the
  active tab scrolls into view, and a fade and arrow mark any side with more tabs.

## [0.6.0] - 2026-11-04

### Changed

- On Android, the connection screen takes the whole pane, with Saved and New connection as
  separate tabs and rows large enough to tap. It was the desktop's side-by-side layout.
- On Android, Settings is full screen: a list of sections, each opening on its own, with
  the back gesture returning to the list and then closing it.

### Fixed

- On Android, opening or closing the keyboard no longer resizes the terminal for the host.
  Each resize made programs like Claude Code redraw over their own output, leaving
  overlapping copies. The grid now stays as it is and slides to keep the cursor in view,
  so a full-screen program's bottom rows can sit behind the keyboard. Rotating and pinching
  still resize it.
- On Android, the connect form no longer offers session logging, and a session saved on a
  desktop with logging on no longer starts a log nothing can reach.

### Added

- On Android, the back gesture closes the topmost menu, panel or dialog, then a text
  selection, and only then leaves the app, with your sessions still running.
- On Android, an icon shows in the status bar while a session is open. The notification was
  in the Silent group, where phones can hide it. It still makes no sound.
- On Android, the terminal's scrollbar can be dragged with a finger, to jump through long
  scrollback.
- On Android, pinching the terminal zooms it for now. A two-finger double-tap, or restarting
  the app, returns to the font size in Settings, which a pinch doesn't change.
- The Android key row has more: a double-tap locks Ctrl or Alt on until tapped again, and
  its new button reaches Home, End, PgUp, PgDn, Del, Ctrl-C, Ctrl-D, `_`, `\`, `&` and
  F1 to F12. Each press gives a light tick, which can be turned off in Settings.

## [0.5.1] - 2026-11-03

### Fixed

- On Android, the terminal no longer disappears with the keyboard open in landscape.
  The toolbar, tabs and key row left it no room, so the line being typed couldn't be
  seen. The toolbar, tabs and status bar now hide until the keyboard closes.
- On Android, settings that do nothing on a phone are hidden: keyboard shortcuts, the
  remote file editor, background opacity, window effects, unfocused appearance,
  right-click paste, installed fonts, and the PuTTY and SSH config imports. Copy on select
  is gone too and always off, since the selection popup has its own Copy. So is session
  logging, in settings and on the toolbar, because its logs couldn't be reached there, and
  a saved session set to log no longer does so on a phone.
- On Android, a workspace saved on a desktop opens with each pane in its own tab rather
  than in splits too narrow to use. Panes a phone can't open, like local shells, are
  skipped with a message instead of failing to connect. The saved workspace keeps its
  layout.

### Security

- On Android, the vault locks 5 minutes after you leave the app, which you can change or
  turn off in Settings. Open sessions stay connected. A new setting, off by default, blocks
  screenshots and screen sharing, and hides the terminal in Recents.
- On Android, nothing goes into cloud backups or transfers to a new phone. Use an export.
- On Android, creating a local or SOCKS forward warns once that other apps on the phone can
  use it.
- On Android, the biometric key can't be used while the phone is locked. If you already
  use biometric unlock, turn it off and on again to pick this up.

## [0.5.0] - 2026-11-03

### Added

- A preview of wRusTTY for Android, for SSH, SFTP and telnet on a phone. It has a key row
  for what a phone keyboard lacks, touch scrolling and selection, the vault with
  biometric unlock, and transfers to and from phone storage and Google Drive. Sessions
  keep running in the background and come back if Android destroys the screen, or if the
  WebView's renderer dies. They don't survive the app itself being killed. Folder
  transfers and remote editing aren't available on the phone yet, and neither are local
  shells or serial.
- The VT420 column sequences: DECIC and DECDC insert and delete columns
  across the scrolling region, and DECBI and DECFI scroll it sideways at the
  margins.

### Changed

- Exported backups now encrypt hostnames, usernames and everything else about your
  sessions and workspaces, not just the credentials. Exporting needs an unlocked vault.
  Restoring asks for the backup's master password right after you pick the file, lets you
  retry a wrong one without changing anything, and leaves the vault unlocked. Older
  backups still restore, but older versions of wRusTTY can't read new ones.
- The terminal engine is re-pinned to Ghostty `ae0dc1b7`, just past the 1.4.0
  release.

### Fixed

- Typing no longer stalls for up to 10 seconds on a host slow to open a channel. The
  command history import, the Files panel's identity check and the first SFTP open each
  held up the pane's input while they waited.
- Clearing the screen at a shell prompt (Ctrl-L with shell integration) once
  scrollback was full could leave the next text in the wrong style, read from
  memory the engine had already freed.
- After scrollback is erased (`clear` or `CSI 3 J`), search no longer reports
  matches from the erased rows at the top of what remains.
- The zsh shell-integration snippet sends the command line escaped. It printed
  it with `print`, which undid the escaping, so a command with a `;` was
  recorded in history and notifications only up to the `;`. Re-copy the
  snippet from Settings to pick this up.
- The fish snippet sends a multi-line command as one command, not one per
  line.
- Link underlines stay on the URL's row in programs that redraw in place,
  like Claude Code. They were found on the previous frame's screen, so a URL
  that moved could leave its underline on the wrong line until more output
  arrived.

### Security

- The shell-integration snippets escape control characters in the command
  line they report, and drop them from the host name. A raw ESC or BEL in a
  command could end the report early and have the rest of the line acted on
  as terminal output, such as a clipboard write. Re-copy the snippet to pick
  this up.

## [0.4.3] - 2026-10-25

### Security

- `crypto-bigint` is updated to 0.7.8 for RUSTSEC-2026-0387 and `ctutils` to
  0.4.5 for RUSTSEC-2026-0385. Both fix arithmetic meant to run in constant
  time that could branch on secret values, a timing side channel in the RSA
  and elliptic-curve code SSH uses.

### Changed

- The terminal engine is re-pinned to Ghostty `8ef0ec12`, now built with
  Zig 0.17. Colored output parses up to about 15% faster.
- Titles, working directory, clipboard writes, notifications and shell
  integration are now read from the output by the engine's own parser instead
  of a separate pass in JavaScript. Most output is about 15-20% faster to
  process, and large clipboard writes from a remote program several times
  faster.

### Fixed

- In a program that sets a scroll region with origin mode on, moving the
  cursor to a column (CHA) no longer also moves it down by the size of the
  top margin.
- Backspace and cursor-left stop at a left margin set by the program instead
  of moving past it.
- Two-finger scrolling on a precision touchpad follows the finger instead of
  moving a full line for every small movement, and scrolling back a little no
  longer overshoots. A mouse wheel notch still scrolls five lines.

## [0.4.2] - 2026-10-16

### Security

- Pasting text with a lone carriage return between commands no longer skips
  the multi-line warning. A carriage return is what the Enter key sends, so on
  a shell without bracketed paste (serial consoles, telnet to network gear,
  plain `sh`) a paste like `cd /tmp⏎rm -rf build` ran its commands without
  asking. Text with CRLF or LF line endings was already caught.

### Changed

- The terminal engine is re-pinned to Ghostty `b3dc3d79`. `Ctrl-L` at a shell
  prompt now keeps the earlier output in scrollback wherever the prompt is,
  not only when it's on the last row. Needs shell integration (OSC 133).
- Releases list SHA-256 checksums for their installers, in the notes and as
  an attached `SHA256SUMS.txt`.

### Fixed

- A bare `CSI g` now clears the tab stop at the cursor; it was ignored.

## [0.4.1] - 2026-10-11

### Changed

- The terminal engine is re-pinned to Ghostty `b1d9492c`. A soft reset
  (DECSTR), which `tput init` and `tset` send under xterm-256color, now resets
  the text style, margins and modes it was meant to; it was ignored before.
  Like a full reset, it also puts the cursor back to the shape set in
  Settings.

### Fixed

- A program killed while the shell stayed up (a crash, `kill -9`) no longer
  leaves mouse reporting, the Kitty keyboard protocol or the alternate screen
  on at the next prompt, where bash read pointer movement as typed text and
  ignored the keyboard. The pane turns off what the command turned on when
  the shell's next prompt arrives. Needs shell integration (OSC 133).
- Narrowing a pane while a full-screen program showed a wide character (CJK,
  emoji) at the new edge left half of the character behind, and later erases
  on that row reached past its end.
- An emoji printed while DEC line drawing was in effect came out blank and
  shifted the rest of the row.

## [0.4.0] - 2026-10-02

### Added

- **Ctrl+click a file path** in terminal output to open it, the way a URL
  opens. On an SSH pane it is shown in that pane's files panel; on a local
  pane it opens in whatever Windows associates with its type. Network and
  device paths are refused, and anything Windows would run is shown selected
  in Explorer instead of opened. Hint mode offers paths alongside URLs.
- A local PowerShell pane's working directory is read from OSC 9;9, so
  relative paths there resolve where the shell is.
- Autocomplete: Shift+Delete forgets the highlighted suggestion and stops it
  being suggested again — running it or re-importing it no longer brings it
  back. Forgetting a command from Settings does the same. Settings lists each
  host's never-suggested commands with "Allow again" to undo it.

### Changed

- The terminal engine is re-pinned to Ghostty `f523504e`. Line drawing in the
  DEC Special Graphics set, used by ncurses under a non-UTF-8 locale and by
  network-gear menus, is about five times faster.

### Fixed

- A window restored taller than the screen, or partly off it, is fitted back
  onto the screen before it appears. The window can also be dragged or
  maximized by its title bar while a dialog is open.
- A session that drops while a program has mouse reporting or the Kitty
  keyboard protocol on no longer leaves them on. After reconnecting, the shell
  used to receive mouse reports as typed text and keys it could not read. A
  palette the program recolored is put back to the theme too.
- `reset` puts back a palette a program recolored, rather than keeping its
  colors.
- After a line fills the pane and the pane is widened, the next character
  continues on that line instead of starting a new one.
- An OSC sequence canceled with CAN or SUB is dropped, as the terminal
  standard requires. It was run anyway, with the output that followed it
  taken as its payload — a window title or a clipboard write.
- Command history in Settings is headed by the saved session's name rather
  than its id.
- A saved session that connected through the connect form (its saved password
  unavailable) kept its command history apart from the session's own. It now
  shares it, as long as the form still points at the same host, port and user.

### Security

- `event-listener` is updated to 5.4.2 for RUSTSEC-2026-0221. It reaches only
  the Linux build.

## [0.3.0] - 2026-09-28

### Added

- **Local shells.** PowerShell, Command Prompt, Git Bash and WSL distributions
  run in a pane on a Windows pseudoconsole, found automatically and saved as
  sessions like any other connection. Tabs are titled and iconed by shell.
- **Administrator tabs** — "Run as administrator" on a local shell opens it
  elevated through UAC, beside ordinary tabs and marked as such. A restored
  administrator tab waits as a reopen-or-close card instead of prompting at
  startup.
- Configurable keyboard shortcuts.
- SSH through an HTTP CONNECT or SOCKS5 proxy, set globally with a
  per-session opt-out.
- Logging settings.
- Tab badges taken from the symbol a program puts in its own title.
- An unfocused window can fade or turn see-through while another app is
  active.
- New installs start on a tuned appearance: JetBrains Mono at 13, Campbell,
  a translucent background and a bar cursor. Existing settings are untouched.
- Autocomplete: Right accepts a suggestion, Alt+Right takes one word, and
  Enter accepts the highlighted row only inside the list. Tab goes to the
  remote again.

### Changed

- The terminal engine is re-pinned to Ghostty `622b4eec`, which brings six
  xterm key-encoding fixes and ANSI DECRQM.
- Scrollback search uses the engine's own search, starts where you are
  looking, and says when it can only see the current screen.
- Bar, underline and outline cursors are drawn over the character.
- Programs that redraw under synchronized output (mode 2026) no longer flicker;
  a hold that never ends times out.
- Nagle's algorithm is off on SSH sockets and port forwards, which cuts
  keystroke latency.
- Larger scrollbar arrows, and more places to drag the window from.
- The About panel credits Ghostty under its MIT license.

### Fixed

- Copying a selection that crosses into scrollback, or that includes rows the
  engine reports as blank, now copies what was selected.
- A Windows clipboard's CRLF line endings no longer double up on paste.
- A folder download stays inside the folder it was sent to.
- A host key of a new type is no longer treated as a first connection.
- A local pane's scrollback stays put when the pane grows.
- An administrator shell is resolved only from system locations.

## [0.2.0] - 2026-08-29

First published release: SSH, Telnet and Serial in one tabbed window, with
the encrypted credential vault, split panes, SFTP file browsing, PuTTY session
and key import, and the Ghostty-based terminal. See the README for the full
feature list.

[Unreleased]: https://github.com/pletch/wRusTTY/compare/v0.8.3...HEAD
[0.8.3]: https://github.com/pletch/wRusTTY/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/pletch/wRusTTY/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/pletch/wRusTTY/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/pletch/wRusTTY/compare/v0.7.6...v0.8.0
[0.7.6]: https://github.com/pletch/wRusTTY/compare/v0.7.5...v0.7.6
[0.7.5]: https://github.com/pletch/wRusTTY/compare/v0.7.4...v0.7.5
[0.7.4]: https://github.com/pletch/wRusTTY/compare/v0.7.3...v0.7.4
[0.7.3]: https://github.com/pletch/wRusTTY/compare/v0.7.2...v0.7.3
[0.7.2]: https://github.com/pletch/wRusTTY/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/pletch/wRusTTY/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/pletch/wRusTTY/compare/v0.6.3...v0.7.0
[0.6.3]: https://github.com/pletch/wRusTTY/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/pletch/wRusTTY/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/pletch/wRusTTY/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/pletch/wRusTTY/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/pletch/wRusTTY/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/pletch/wRusTTY/compare/v0.4.3...v0.5.0
[0.4.3]: https://github.com/pletch/wRusTTY/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/pletch/wRusTTY/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/pletch/wRusTTY/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/pletch/wRusTTY/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/pletch/wRusTTY/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/pletch/wRusTTY/releases/tag/v0.2.0
