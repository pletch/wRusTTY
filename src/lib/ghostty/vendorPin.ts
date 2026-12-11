/**
 * What the vendored `vendor/ghostty-vt.wasm` actually is.
 *
 * Two things read this and they must agree: `vendorIntegrity.test.ts`, which
 * hashes the binary on every `npm test`, and the About section of Settings,
 * which shows the same facts to whoever is writing a bug report. Before this
 * module they were separate copies of the same constants, which meant the
 * displayed build could drift from the verified one — and the *displayed* one
 * is the copy that ends up pasted into an issue.
 *
 * `vendor/README.md` carries the long-form version of all of this, and
 * `vendorIntegrity.test.ts` asserts the two stay in step. When you rebuild the
 * binary, update this file and that README in the same commit as the `.wasm`.
 *
 * There is deliberately no runtime interrogation of the engine here. Since
 * libghostty-vt 1.0 the wasm does export `ghostty_version`, but that names
 * upstream's library version, not our patch or the exact commit, and
 * `XTVERSION` is a callback *we* answer rather than something the binary
 * reports. Baked-in constants, verified against the bytes by a test, are the
 * honest source.
 */
export const GHOSTTY_PIN = {
  /** The branch the pin is on. ghostty `main` at the `vt-1.1.0` tag, the
   *  libghostty-vt 1.1.0 release (it reports 1.1.0). */
  upstream: 'main',
  commit: '58deb5fb92503433c9da25047f9e7932b0ef1a2c',
  /** Carried on top of the pin — see `patches/ghostty-main-esc-k.patch`. Worth
   *  showing: it changes parser behavior, so "ghostty at <commit>" alone would
   *  not reproduce what the user is running. */
  patch: 'ghostty-main-esc-k.patch (#176)',
  sha256: '08439c1840ae5d8c1d55a2466f937d2e1c6fe44f0ceaf9385fa214f32ecaec06',
  bytes: 1_393_880,
  zig: '0.17.1',
  buildFlags: '-Demit-lib-vt=true -Dtarget=wasm32-freestanding -Doptimize=fast',
} as const

/** The commit, at the length people actually quote it at. */
export const GHOSTTY_COMMIT_SHORT = GHOSTTY_PIN.commit.slice(0, 12)
