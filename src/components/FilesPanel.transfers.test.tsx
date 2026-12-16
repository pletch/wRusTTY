// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SftpEvent } from '../lib/sftp'

const sftp = vi.hoisted(() => ({
  listDir: vi.fn(),
  canonicalize: vi.fn(),
  listEdits: vi.fn(),
  remoteIdentity: vi.fn(),
  downloadBegin: vi.fn(),
  localExisting: vi.fn(),
}))
const openDialog = vi.hoisted(() => vi.fn())
// The panel's one channel, to send backend events through.
const channels = vi.hoisted(() => [] as { onmessage: (e: unknown) => void }[])

vi.mock('../lib/sftp', async (original) => ({
  ...(await original<typeof import('../lib/sftp')>()),
  ...sftp,
}))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(() => new Promise(() => {})),
  Channel: class {
    onmessage: (e: unknown) => void = () => {}
    constructor() {
      channels.push(this)
    }
  },
}))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: openDialog, save: vi.fn() }))
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeText: vi.fn() }))
vi.mock('./confirmContext', () => ({ useConfirm: () => async () => true }))
vi.mock('../lib/platform', async (original) => ({
  ...(await original<typeof import('../lib/platform')>()),
  isAndroid: false,
}))

import { resetDismissStack } from '../lib/dismissStack'
import { FilesPanel } from './FilesPanel'

const file = (name: string, size: number) => ({
  name,
  isDir: false,
  size,
  mode: 0o644,
  modified: null,
  uid: null,
  gid: null,
})
const ENTRIES = [file('a.bin', 2048), file('b.bin', 4096), file('c.bin', 8192)]

async function open() {
  render(
    <FilesPanel sessionId="s" startDir="/home/tim" reveal={null} editorCommand="" onClose={() => {}} />,
  )
  await screen.findByText('a.bin')
}

function send(event: SftpEvent) {
  act(() => channels[channels.length - 1].onmessage(event))
}

/** The listing row for `name`. */
function row(name: string) {
  return screen.getAllByText(name).find((el) => el.closest('li'))!.closest('li')!
}

/** The transfer row for `name` (its name also appears in the listing). */
function transferRow(name: string) {
  const label = screen.getAllByText(name).find((el) => !el.closest('li'))
  return label?.parentElement?.parentElement ?? null
}

describe('FilesPanel transfers', () => {
  beforeEach(() => {
    resetDismissStack()
    vi.clearAllMocks()
    channels.length = 0
    sftp.listDir.mockResolvedValue(ENTRIES)
    sftp.canonicalize.mockResolvedValue('/home/tim')
    sftp.listEdits.mockResolvedValue([])
    sftp.remoteIdentity.mockResolvedValue({ uid: 1000, gid: 1000, groups: [] })
    sftp.localExisting.mockResolvedValue([])
    openDialog.mockResolvedValue('/dl')
  })
  afterEach(cleanup)

  it('selects with Ctrl and Shift, and downloads the selection into one folder', async () => {
    sftp.downloadBegin.mockReturnValue(new Promise(() => {}))
    await open()
    fireEvent.click(row('a.bin'))
    fireEvent.click(row('c.bin'), { shiftKey: true })
    fireEvent.click(row('b.bin'), { ctrlKey: true })
    expect(row('a.bin').getAttribute('aria-selected')).toBe('true')
    expect(row('b.bin').getAttribute('aria-selected')).toBeNull()
    expect(row('c.bin').getAttribute('aria-selected')).toBe('true')

    fireEvent.contextMenu(row('c.bin'))
    fireEvent.click(screen.getByText(/Download 2 items/))
    await waitFor(() => expect(sftp.downloadBegin).toHaveBeenCalledTimes(2))
    expect(sftp.localExisting).toHaveBeenCalledWith(['/dl/a.bin', '/dl/c.bin'])
    const targets = sftp.downloadBegin.mock.calls.map((c) => [c[1], c[2]])
    expect(targets).toEqual([
      ['/home/tim/a.bin', '/dl/a.bin'],
      ['/home/tim/c.bin', '/dl/c.bin'],
    ])
  })

  it('right-clicking outside the selection acts on that entry alone', async () => {
    await open()
    fireEvent.click(row('a.bin'))
    fireEvent.click(row('b.bin'), { ctrlKey: true })
    fireEvent.contextMenu(row('c.bin'))
    expect(screen.queryByText(/Download 2 items/)).toBeNull()
    expect(screen.getByText('Download…')).toBeTruthy()
    expect(row('a.bin').getAttribute('aria-selected')).toBeNull()
  })

  it('gives each row its own progress when downloads start out of order', async () => {
    const begun: ((id: string) => void)[] = []
    sftp.downloadBegin.mockImplementation(
      () => new Promise<string>((resolve) => begun.push(resolve)),
    )
    await open()
    fireEvent.click(row('a.bin'))
    fireEvent.click(row('b.bin'), { shiftKey: true })
    fireEvent.contextMenu(row('b.bin'))
    fireEvent.click(screen.getByText(/Download 2 items/))
    await waitFor(() => expect(begun).toHaveLength(2))

    // b's stat finished first, and b completes before either command returns.
    send({ type: 'transferStarted', transferId: '2', remotePath: '/home/tim/b.bin', total: 4096 })
    send({ type: 'transferStarted', transferId: '1', remotePath: '/home/tim/a.bin', total: 2048 })
    send({ type: 'transferProgress', transferId: '1', transferred: 1024 })
    send({ type: 'transferProgress', transferId: '2', transferred: 2048 })
    expect(transferRow('a.bin')?.textContent).toContain('1.0 KB of 2.0 KB')
    expect(transferRow('b.bin')?.textContent).toContain('2.0 KB of 4.0 KB')

    send({ type: 'transferDone', transferId: '2', remotePath: '/home/tim/b.bin' })
    await act(async () => {
      begun[0]('1')
      begun[1]('2')
    })
    expect(transferRow('b.bin')).toBeNull()
    send({ type: 'transferProgress', transferId: '1', transferred: 2048 })
    expect(transferRow('a.bin')?.textContent).toContain('2.0 KB of 2.0 KB')
  })
})
