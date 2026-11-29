# Decision 0001: ZIP library for `.omg` packages

Status: **proposed, awaiting approval.** Date: 2026-11-28.

## Context
`.omg` packages are ZIP archives from unknown sources. Writing our own ZIP parser would be a security risk, so a maintained library does the container parsing and our own code does all the policy checks.

## Options checked (npm registry, `npm audit`, source read)
| Library | Version | License | Runtime deps | Result |
|---|---|---|---|---|
| **yauzl** (reader) | 3.4.0 | MIT | `pend` 1.2.0 (MIT) | chosen |
| **yazl** (writer, tests only) | 3.3.1 | MIT | `buffer-crc32` 1.0.0 (MIT) | chosen, devDependency |

- Both are by the same maintainers, with releases through 2026 (yauzl 3.4.0 on 2026-06-07).
- `npm audit` on both with their dependencies: 0 vulnerabilities.
- yauzl runs on Node >= 12, pure JavaScript, no native code, no network. The app stays offline-capable.
- yauzl reads the central directory first, supports `lazyEntries`, `decodeStrings: false` (we get the raw name bytes), size validation of entries, and ZIP64. It already refuses names that could escape a folder when `decodeStrings` is on; we do our own stricter check on the raw bytes instead.
- Versions are pinned exactly (no `^`), and `package-lock.json` is committed.

## What the library does not do (our code does it, see `src/omg/package.js`)
Path rules, duplicate detection, symlink and special-file detection, encryption refusal, size/entry/ratio limits, overlapping entries, CRC verification (yauzl checks sizes only), and manifest validation.

## Not chosen
- A custom ZIP parser: no compelling reason.
- `adm-zip`, `jszip`: convenience-oriented APIs that load or extract whole archives. We need low-level control before any data is read. Not evaluated in more depth than that.

## Consequences
- `yauzl` and `pend` get packed into the installer even though nothing in the app calls OMG yet (about 110 KB). Accepting this is part of the approval.
- Re-run `npm audit` and re-read the changelog before upgrading either library.
