# OMG extension system

OMG lets people add themes, snippets, templates, panels, commands and exporters to Visual Web Studio with a single `.omg` file (a ZIP with `manifest.json` at its root).

| Document | For |
|---|---|
| [developer-guide.md](developer-guide.md) | writing an extension: manifest, API, examples, packing |
| [manifest.md](manifest.md) | the manifest format and permissions |
| [security.md](security.md) | architecture, sandbox, permission enforcement, archive protections |
| [windows-testing.md](windows-testing.md) | manual test list for a real Windows PC |
| [decisions/0001-zip-handling.md](decisions/0001-zip-handling.md) | ZIP library decision |

## For users
Menu **Extensions**, then **Manage extensions...** (or the status-bar "Safe Mode" badge when it is shown).

- **Install Extension...** opens the normal Windows file picker. Choose a `.omg` file. The app checks it, shows what it contains and which permissions it asks for, and lets you approve each one. Then choose Install or Install and enable.
- Extensions are installed **for the whole app**, in the app data folder (`%APPDATA%\Front Simple Studio\omg`), never inside your website projects. They stay installed and keep their on/off state when you close the app, restart, or switch projects.
- **Enable / Disable** is per extension, any number can be on at once. Disabling stops the extension and removes its panels, commands, menu items, shortcuts, themes, snippets and templates. Its files, settings and approved permissions stay. Enabling brings everything back with no reinstall. Content it already put into your page stays (use Undo if you do not want it).
- **Permissions** can be changed at any time; revoking takes effect immediately.
- **Uninstall** removes that extension's files, stored data and registration, nothing else.
- **Updates**: install the newer `.omg`. It keeps your on/off choice. Permissions it newly asks for are marked New and are not granted unless you approve them. Older versions are not installed over newer ones.
- **Safe Mode** (menu Extensions, Restart in Safe Mode): starts with every extension off. Nothing is uninstalled or changed. It also starts automatically after two startup crashes in a row, or can be forced with `--omg-safe-mode`. An extension that misbehaves (too many invalid or refused requests) is stopped by the app and shown as Stopped, and is not enabled again automatically.

## Layout of the code
| Path | Role |
|---|---|
| `src/omg/` | pure modules (no Electron): semver, permissions, paths, limits, manifest, package reader, store, protocol, contributions, safe CSS, sandbox client |
| `src/main/omg-main.cjs` | main process: store instance, `omg-ext://` protocol, IPC, native dialogs |
| `src/renderer/omg/` | host (sandbox frames, validation, enforcement), Extensions Manager UI, shared state |
| `examples/omg/` | five working example extensions; `npm run omg:pack` builds `.omg` files |

## Tests
| Command | What |
|---|---|
| `npm test` | 52 existing + all OMG unit tests (mandatory in the Windows CI "Unit tests" step, which runs `npm test`) |
| `npm run test:omg` | only the OMG unit tests (manifest, package security, store/persistence, protocol, contributions, safefs, content policy) |
| `npm run test:e2e` | 62 existing UI tests (real Electron) |
| `npm run test:omg:e2e` | OMG acceptance tests in real Electron: four app launches on one profile (install, restart, Safe Mode, restart), 32 checks, including symlink-escape and forged-message attacks |

All of these ran on Linux. Windows-only checks are in [windows-testing.md](windows-testing.md).
