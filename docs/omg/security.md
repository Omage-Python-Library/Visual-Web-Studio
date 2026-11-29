# OMG security model

## Threat model
A `.omg` file is untrusted input, and extension code is untrusted code. The goals: it cannot read or change anything it was not given, cannot reach the network or the operating system, cannot damage the app or user projects, and the user can always switch it off.

## Layers
1. **Package validation** (`src/omg/package.js`): described in README of Phase 0 and below. The whole archive is validated before a single file is written.
2. **Install**: the user sees the manifest, whether it contains code, and each permission with its risk; they approve per permission. Files are written to a staging folder, then moved into place; the registry is written atomically. Only paths that passed validation are written, and each is re-checked to be inside the folder. Installing never runs code.
3. **Storage**: `<userData>/omg/` (`registry.json` plus backup, `extensions/<id>/`, `data/<id>.json`). Nothing is written to website projects. Corrupt or missing metadata is recovered from the backup; if both are lost, extensions found on disk are listed disabled with no permissions.
4. **Runtime isolation**: code runs only in `<iframe sandbox="allow-scripts">` without `allow-same-origin`, so it has an opaque origin and cannot touch the app's DOM, storage, `window.fstApi` or Node. Frames are served by the `omg-ext://` protocol, which only serves files of an *active* extension from its install folder (paths validated, no directory listing) with this CSP: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'`. Extension frames get no Electron permission (camera, fonts, etc.), and cannot navigate away from their own origin.
5. **Host validation**: the only channel is `postMessage`. The host identifies the extension from the frame the message came from (never from message content), then validates shape, method name, parameter types and sizes, rejects prototype-pollution keys and non-JSON data, rate-limits, and checks the permission **on every call** against the live approved list.
6. **Blocking**: repeated invalid or denied requests stop the extension (status Stopped, never auto-enabled).
7. **Content filters**: HTML inserted by extensions is refused if it contains script-capable tags, event handler attributes, `javascript:` URLs or similar; CSS is refused if it can load remote content; theme CSS is limited to custom properties.
8. **Safe Mode**: all extensions off, nothing changed. Triggered by the user, `--omg-safe-mode`, an unresponsive window (the app offers it), or two crashes in a row during startup.

## Filesystem containment (audit hardening)
`src/omg/safefs.js` (main process only) is the single implementation used for project reads and listings, extension file serving and exports. It validates the relative path, resolves it with `realpath`, requires the result to be inside the real project root **and** identical to the requested path (so no symlink or junction is followed), opens files with `O_NOFOLLOW` where the OS has it, re-checks the opened file descriptor (`fstat` identity, `/proc/self/fd` on Linux), refuses non-regular files and enforces size limits. Exports refuse to write through links.
- Writes with overwrite never open the existing destination: a new file is created exclusively (`O_EXCL`) in the verified folder and renamed over the destination, so a link or junction swapped in after the checks is replaced, never followed or truncated (this works the same on Windows, which has no `O_NOFOLLOW`; found by the Windows CI). Reads on Windows rely on the realpath check plus comparing the opened handle's file identity with what was validated.
- Limit: a check followed by an open can never be perfectly atomic in Node. The fd checks make the race very hard to win on Linux/macOS; on Windows `O_NOFOLLOW` does not exist, so the junction defence rests on the realpath check and **has not been tested on a real Windows machine** (a Windows-only test exists and is skipped elsewhere with an explicit message).
- The app's own Files panel and preview server use `containedPath` (links that stay inside the project are allowed, escapes are refused). That is a check, not a race-free open.

## Content policy (as enforced by `src/omg/contentPolicy.js`)
CSS and HTML are normalised before checking (comments, escapes, HTML entities, tabs and control characters inside URLs). Allowed resource references: `url(#fragment)` and small raster `data:image/*;base64` only. Everything else that can load something (http, https, file, relative URLs, `@import`, `image-set`, `src()`, SVG/HTML data URLs, `<link>`, `<img src>` to remote, `srcset`, `<base>`, `<meta refresh>`, ...) is refused. The page's own CSP (`connect-src 'none'`, restricted `img-src`) is a second layer.

## Permissions (exact list)
Supported: `ui.command`, `ui.panel`, `ui.notify`, `storage.local`, `editor.read`, `editor.write`, `export.file`, `project.read` (see `src/omg/permissions.js`, the single source). `project.write`, `network.fetch`, `fs.external` and `process.spawn` are listed in the catalogue but **not implemented** (they cannot be requested or granted); a manifest that requests them or any unknown name is refused at install. Nothing is granted silently: the install dialog shows each permission; on an update only permissions that are still granted are pre-ticked (new or previously revoked ones need an explicit tick); a disabled, blocked or incompatible extension is never active and its frame is not served.

## What changed in the app's own security
- `index.html` CSP: `frame-src` gained `omg-ext:` (needed to show sandbox frames). Nothing else changed; `script-src 'self'` and `connect-src 'none'` are as before.
- `main.cjs`: the existing permission handlers now refuse any request from `omg-ext:` frames; `omg-ext` is registered as a standard secure scheme.
- Electron settings are unchanged: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. The new `window.fstApi.omg` bridge is available to the app's own window only (IPC handlers check the sender is the main window's main frame) and is never given to extensions.
- All privileged work (file picker, store, exports, project reads) is in the main process and re-validates its arguments.

## Archive protections (unchanged from Phase 0)
Regular file only; size, entry-count, per-file, total and compression-ratio limits; path traversal, absolute, drive-letter, backslash, control-character and reserved-name paths refused; duplicates (case-insensitive); symlinks and special files; encryption; overlapping entries; CRC and size checks; executable and native file types refused; manifest validated with unknown fields rejected.

## Known limits
- The sandbox is a Chromium iframe sandbox. It is not equivalent to operating-system process isolation and is not a separate process boundary. A Chromium vulnerability could break it; keep Electron updated.
- A hostile script can burn CPU inside its own frame until the app or user stops it (Stopped / Safe Mode / Disable). There is no CPU quota.
- No signing and no publisher verification: the user's approval is the trust decision.
- Extensions can only be classic scripts, not ES modules.
- `project.write`, network and OS access do not exist.
