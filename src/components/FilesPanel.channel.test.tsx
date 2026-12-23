// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SftpEvent } from '../lib/sftp'

/**
 * Transfer events through a channel that behaves like Tauri's, rather than one
 * that hands every event straight to the handler.
 *
 * Tauri numbers a channel's messages per command: each command's
 * `tauri::ipc::Channel` counts from 0 and, when dropped, sends `{ end, index }`.
 * The JS `Channel` (`@tauri-apps/api/core`) delivers strictly in index order,
 * queues anything else, and unregisters its callback when the end marker
 * arrives at the index it expects. The panel used to pass one channel to every
 * command, so the first command to finish unregistered it and later transfers
 * were never heard: rows stuck at "0 B of" that never cleared.
 */

const sftp = vi.hoisted(() => ({
  listDir: vi.fn(),
  canonicalize: vi.fn(),
  listEdits: vi.fn(),
  remoteIdentity: vi.fn(),
  downloadBegin: vi.fn(),
  localExisting: vi.fn(),
}))
const openDialog = vi.hoisted(() => vi.fn())
const saveDialog = vi.hoisted(() => vi.fn())

vi.mock('../lib/sftp', async (original) => ({
  ...(await original<typeof import('../lib/sftp')>()),
  ...sftp,
}))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(() => new Promise(() => {})),
  // The delivery rules of @tauri-apps/api 2.x's Channel.
  Channel: class {
    onmessage: (e: unknown) => void = () => {}
    private next = 0
    private pending: Record<number, unknown> = {}
    private endAt: number | undefined
    private unregistered = false
    receive(raw: { index: number; message?: unknown; end?: true }) {
      if (this.unregistered) return
      if (raw.end) {
        if (raw.index === this.next) this.unregistered = true
        else this.endAt = raw.index
        return
      }
      if (raw.index !== this.next) {
        this.pending[raw.index] = raw.message
        return
      }
      this.onmessage(raw.message)
      this.next++
      while (this.next in this.pending) {
        const message = this.pending[this.next]
        delete this.pending[this.next]
        this.onmessage(message)
        this.next++
      }
      if (this.next === this.endAt) this.unregistered = true
    }
  },
}))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: openDialog, save: saveDialog }))
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeText: vi.fn() }))
vi.mock('./confirmContext', () => ({ useConfirm: () => async () => true }))
vi.mock('../lib/platform', async (original) => ({
  ...(await original<typeof import('../lib/platform')>()),
  isAndroid: false,
}))

import { resetDismissStack } from '../lib/dismissStack'
import { FilesPanel } from './FilesPanel'

type TauriChannel = { receive(raw: { index: number; message?: unknown; end?: true }): void }

/** One backend command's side of its channel: numbered from 0, then an end. */
function command(channel: TauriChannel) {
  let index = 0
  return {
    send: (message: SftpEvent) => act(() => channel.receive({ index: index++, message })),
    end: () => act(() => channel.receive({ index, end: true })),
  }
}

const file = (name: string, size: number) => ({
  name,
  isDir: false,
  size,
  mode: 0o644,
  modified: null,
  uid: null,
  gid: null,
})

function row(name: string) {
  return screen.getAllByText(name).find((el) => el.closest('li'))!.closest('li')!
}

function transferRow(name: string) {
  const label = screen.getAllByText(name).find((el) => !el.closest('li'))
  return label?.parentElement?.parentElement ?? null
}

describe('FilesPanel transfer events through Tauri-ordered channels', () => {
  // Each downloadBegin call's channel, wrapped as the backend command sees it.
  let commands: ReturnType<typeof command>[]

  beforeEach(() => {
    resetDismissStack()
    vi.clearAllMocks()
    commands = []
    sftp.listDir.mockResolvedValue([file('a.bin', 2048), file('b.bin', 4096)])
    sftp.canonicalize.mockResolvedValue('/home/tim')
    sftp.listEdits.mockResolvedValue([])
    sftp.remoteIdentity.mockResolvedValue({ uid: 1000, gid: 1000, groups: [] })
    sftp.localExisting.mockResolvedValue([])
    openDialog.mockResolvedValue('/dl')
    saveDialog.mockImplementation(async ({ defaultPath }: { defaultPath?: string }) => `/dl/${defaultPath ?? 'x'}`)
    let nextId = 1
    sftp.downloadBegin.mockImplementation(
      async (_session: string, _remote: string, _local: string, _resume: boolean, channel: TauriChannel) => {
        commands.push(command(channel))
        return String(nextId++)
      },
    )
  })
  afterEach(cleanup)

  it('shows progress and clears every row when several downloads run at once', async () => {
    render(
      <FilesPanel sessionId="s" startDir="/home/tim" reveal={null} editorCommand="" onClose={() => {}} />,
    )
    await screen.findByText('a.bin')
    fireEvent.click(row('a.bin'))
    fireEvent.click(row('b.bin'), { shiftKey: true })
    fireEvent.contextMenu(row('b.bin'))
    fireEvent.click(screen.getByText(/Download 2 items/))
    await waitFor(() => expect(commands).toHaveLength(2))
    const [a, b] = commands

    // Interleaved, as two downloads on one connection report.
    a.send({ type: 'transferStarted', transferId: '1', remotePath: '/home/tim/a.bin', total: 2048 })
    b.send({ type: 'transferStarted', transferId: '2', remotePath: '/home/tim/b.bin', total: 4096 })
    a.send({ type: 'transferProgress', transferId: '1', transferred: 1024 })
    b.send({ type: 'transferProgress', transferId: '2', transferred: 2048 })
    expect(transferRow('a.bin')?.textContent).toContain('1.0 KB of 2.0 KB')
    expect(transferRow('b.bin')?.textContent).toContain('2.0 KB of 4.0 KB')

    // a finishes first, and its command drops the channel.
    a.send({ type: 'transferDone', transferId: '1', remotePath: '/home/tim/a.bin' })
    a.end()
    expect(transferRow('a.bin')).toBeNull()

    // b is still heard after a's end.
    b.send({ type: 'transferProgress', transferId: '2', transferred: 4096 })
    expect(transferRow('b.bin')?.textContent).toContain('4.0 KB of 4.0 KB')
    b.send({ type: 'transferDone', transferId: '2', remotePath: '/home/tim/b.bin' })
    b.end()
    expect(transferRow('b.bin')).toBeNull()
  })

  it('still hears a download started after an earlier one finished', async () => {
    render(
      <FilesPanel sessionId="s" startDir="/home/tim" reveal={null} editorCommand="" onClose={() => {}} />,
    )
    await screen.findByText('a.bin')
    for (const [name, id, size] of [
      ['a.bin', '1', 2048],
      ['b.bin', '2', 4096],
    ] as const) {
      fireEvent.click(row(name))
      fireEvent.contextMenu(row(name))
      // One entry: the single-item menu, which asks where to save it.
      fireEvent.click(screen.getByText('Download…'))
      await waitFor(() => expect(commands).toHaveLength(Number(id)))
      const c = commands[Number(id) - 1]
      c.send({ type: 'transferStarted', transferId: id, remotePath: `/home/tim/${name}`, total: size })
      c.send({ type: 'transferProgress', transferId: id, transferred: size / 2 })
      expect(transferRow(name)?.textContent).toContain(`of ${size / 1024}.0 KB`)
      expect(transferRow(name)?.textContent).not.toContain('0 B of')
      c.send({ type: 'transferDone', transferId: id, remotePath: `/home/tim/${name}` })
      c.end()
      expect(transferRow(name)).toBeNull()
    }
  })
})
