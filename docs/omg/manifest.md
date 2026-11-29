# OMG manifest (`manifest.json`)

A `.omg` package is a ZIP file with `manifest.json` at its root. The manifest is data only. The package reader validates it and never executes anything. `main` runs only later, inside the sandbox (see developer-guide.md).

## Fields
| Field | Required | Type | Rules |
|---|---|---|---|
| `id` | yes | string | `publisher.name`; each part lowercase letters, digits, hyphens (1-40 chars, no leading/trailing hyphen); total 3-80; must start with `<publisher>.` |
| `name` | yes | string | 1-80 chars, no control characters, no leading/trailing spaces |
| `description` | yes | string | 1-500 chars, same character rules |
| `version` | yes | string | strict SemVer 2.0 (`1.2.3`, `1.0.0-beta.1`); no `v` prefix |
| `publisher` | yes | string | lowercase letters, digits, hyphens; not one of the reserved names below |
| `engines.fst` | yes | string | version range the extension supports; must include this app's API version (`1.0.0` in Phase 0). Supported: `1.2.3`, `^`, `~`, `>`, `>=`, `<`, `<=`, `=`, joined by spaces (AND). No `\|\|`, `*`, `x`. |
| `permissions` | yes | string[] | may be empty; max 32; no duplicates; each must be a known, available permission |
| `main` | no | string | safe relative path to a `.js` or `.mjs` file that exists in the package; not executed |
| `contributes` | no | object | see "Contributions" below |

Unknown fields anywhere are **errors** (a manifest from a newer format is refused instead of half-understood). Reserved publishers: `fst`, `omg`, `vws`, `visualwebstudio`, `system`, `core`, `builtin`.

Permissions declared without `main` give a warning, not an error.

## Contributions
Every item needs a unique `id` (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`); max 100 per type. Unknown fields are errors. Files are paths inside the package and must exist.

| Type | Fields | Needs `main` | Needs permission |
|---|---|---|---|
| `commands` | `id`, `title`, `description`, `shortcut` (e.g. `Ctrl+Alt+W`, must include Ctrl or Alt) | yes | `ui.command` |
| `panels` | `id`, `title`, `description`, `html` (required), `zone` (`left` `right` `bottom`) | no | `ui.panel` |
| `themes` | `id`, `title`, `description`, `css` (required), `mode` (`dark` `light`) | no | none |
| `snippets` | `id`, `title`, `description`, `html` (required, inline HTML text, max 20000 chars) | no | none |
| `templates` | `id`, `title`, `description`, `html` (required file), `css` (file) | no | none |
| `exporters` | `id`, `title`, `description`, `extension` | yes | `export.file` and `editor.read` |

## Permissions
| Name | Risk | Meaning |
|---|---|---|
| `ui.command` | low | add commands (menu and shortcut) |
| `ui.panel` | low | own panel |
| `ui.notify` | low | notifications |
| `storage.local` | low | private small storage (256 KB) |
| `editor.read` | medium | read the page HTML/CSS and selection, receive change events |
| `editor.write` | high | change the page (insert, add CSS, replace) |
| `export.file` | medium | offer an export format that writes files to a folder you choose |
| `project.read` | medium | list and read text files of the opened project folder |
| `project.write`, `network.fetch`, `fs.external`, `process.spawn` | high | **not available**, refused |

Permissions are approved by the user at install, can be revoked at any time, and are checked on every call at runtime.

## Validation result
`parseManifest(text|Buffer)` and `validateManifest(object)` return `{ ok, manifest?, errors, warnings }`. Each error has a stable `code`, a message and usually the `field`. They never throw for bad input.

## Known limits
- Duplicate keys in the JSON text are not detected (`JSON.parse` keeps the last one). The package content is still fully validated.
- Names are not checked against look-alike (confusable) identifiers; ids are ASCII-only, which removes most of that risk.

Examples: `docs/omg/examples/` (files starting `valid-` must pass, `invalid-` must fail; a test enforces this).
