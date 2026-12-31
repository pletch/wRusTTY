import { invoke } from '@tauri-apps/api/core'
import { isAndroid } from './platform'

/** Call once a window close is certain, right before the window is destroyed.
 *  The backend then ends the process if the teardown hangs (exit_deadline.rs).
 *  Never rejects: a failure here mustn't stop the window from closing. */
export async function beginExit(): Promise<void> {
  // A desktop-only command.
  if (isAndroid) return
  await invoke<void>('begin_exit').catch(() => {})
}
