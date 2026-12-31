//! Ends the process if a confirmed close doesn't finish on its own.
//!
//! Closing the window tears WebView2 down on the main thread, and that can hang
//! for good: seen on Windows with the teardown destroying its child window and
//! the text input framework waiting on a reply that never came. The event loop
//! then never reaches its exit, so the process stays with no window, holding the
//! single-instance mutex, and every later launch waits on it.

use std::time::Duration;

/// Far longer than a healthy close, which takes well under a second.
const DEADLINE: Duration = Duration::from_secs(5);

/// Starts the deadline. The frontend calls this once a close is certain, right
/// before it destroys the window: `CloseRequested` is too early, since the user
/// can still cancel, and nothing after it runs if the teardown hangs.
///
/// Not async, so it runs on the main thread. `save_window_state` holds a lock
/// that the window's own move and resize handlers take there, and off that
/// thread the two could deadlock.
#[tauri::command]
pub fn begin_exit(app: tauri::AppHandle) {
    use tauri_plugin_window_state::{AppHandleExt, StateFlags};

    start(DEADLINE);
    // The plugin saves on exit, which a forced one skips.
    if let Err(e) = app.save_window_state(StateFlags::default()) {
        log::warn!("couldn't save the window state: {e}");
    }
}

/// An ordinary exit ends this thread along with the process.
fn start(deadline: Duration) {
    std::thread::spawn(move || {
        std::thread::sleep(deadline);
        // On its own thread, in case the stuck one holds something logging needs.
        std::thread::spawn(|| {
            log::warn!("closing the window didn't finish; ending the process");
            log::logger().flush();
        });
        std::thread::sleep(Duration::from_millis(250));
        terminate();
    });
}

/// `std::process::exit` runs every DLL's detach handler, and one belonging to
/// the stuck teardown could hang again. This skips them.
#[cfg(windows)]
fn terminate() {
    use windows::Win32::System::Threading::{GetCurrentProcess, TerminateProcess};
    unsafe {
        let _ = TerminateProcess(GetCurrentProcess(), 0);
    }
}

#[cfg(not(windows))]
fn terminate() {
    std::process::exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};
    use std::time::Instant;

    const CHILD: &str = "WRUSTTY_TEST_EXIT_DEADLINE_CHILD";

    /// Runs itself again as a child whose thread never returns, as in the hang.
    #[test]
    fn a_stuck_process_ends_at_the_deadline() {
        if std::env::var_os(CHILD).is_some() {
            start(Duration::from_millis(200));
            loop {
                std::thread::park();
            }
        }

        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "exit_deadline::tests::a_stuck_process_ends_at_the_deadline",
            ])
            .env(CHILD, "1")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();

        let started = Instant::now();
        let status = loop {
            if let Some(status) = child.try_wait().unwrap() {
                break status;
            }
            if started.elapsed() > Duration::from_secs(20) {
                let _ = child.kill();
                panic!("the stuck process outlived its deadline");
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        assert!(status.success());
        // Ended by the deadline, not by the child failing to find the test.
        assert!(started.elapsed() >= Duration::from_millis(200));
    }
}
