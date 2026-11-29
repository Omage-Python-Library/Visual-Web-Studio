# Writing an OMG extension

An extension is a folder with a `manifest.json` and its files, packed into a `.omg` ZIP.

```
my-extension/
  manifest.json
  main.js        (optional background script)
  panel.html     (optional panel pages)
```

```json
{
  "id": "acme.word-count",
  "name": "Word Count",
  "description": "Counts the words on the page.",
  "version": "1.0.0",
  "publisher": "acme",
  "engines": { "fst": "^1.0.0" },
  "permissions": ["ui.command", "ui.notify", "editor.read"],
  "main": "main.js",
  "contributes": { "commands": [{ "id": "count", "title": "Count words", "shortcut": "Ctrl+Alt+W" }] }
}
```

Pack and check it with the same reader the app uses:

```
node scripts/omg/pack.mjs my-extension my-extension.omg
npm run omg:pack          # packs every folder in examples/omg into examples/omg/dist
```

See [manifest.md](manifest.md) for every field and permission.

## Two kinds of extension
**Declarative** (no `main`, no code): themes, snippets, templates, and panels made of static pages. Nothing of yours runs except your panel HTML.
**Code**: `main` is a classic script (not an ES module) that runs in a sandboxed hidden frame. Panels are also sandboxed frames.

## The sandbox
Your code runs in `<iframe sandbox="allow-scripts">` served from `omg-ext://<your id>/`. It has no access to the app window, no Node.js, no Electron API, no network (`connect-src 'none'`), no popups, no forms, no `localStorage`, no top-level navigation. Whatever you need goes through the global `omg` object, which exists in your script and in your panel pages (the app adds `/__omg/client.js` automatically). Every call is validated and checked against the permissions the user approved. A call without permission is rejected with `code: "permission_denied"`.

## API (`omg`)
All methods return Promises.

| API | Permission | Notes |
|---|---|---|
| `omg.ready` | none | resolves when the host has connected; calls wait for it automatically |
| `omg.permissions` | none | array of permissions currently granted |
| `omg.ui.notify(message, level?)` | `ui.notify` | short message (200 chars) |
| `omg.commands.register(id, fn)` | `ui.command` | `id` must be declared in `contributes.commands`; `fn` runs when the user picks the command or presses its shortcut |
| `omg.exporters.register(id, fn)` | `export.file` | `fn()` returns `{ files: [{ name, content }] }`; the user picks the folder; existing files are never overwritten without asking |
| `omg.editor.getDocument()` | `editor.read` | `{ html, css }` |
| `omg.editor.getSelection()` | `editor.read` | `{ uid, tag, id, classes, text }` or `null` |
| `omg.editor.insertHtml(html, position?)` | `editor.write` | `inside` (default), `before`, `after`, `replace`, relative to the selection; one undo step; scripts, iframes, event handler attributes and `javascript:` are refused |
| `omg.editor.appendCss(css)` | `editor.write` | one undo step; CSS is normalised first (comments removed, escapes decoded, case folded); `@import`, `image-set()`, `src()`, `cross-fade()`, `element()`, `paint()`, `expression()` and `javascript:` are refused; `url()` is accepted only as `url(#fragment)` or a raster `data:image/(png\|jpeg\|gif\|webp\|avif);base64` URL up to 60,000 characters. No `http(s):`, `file:`, relative-path or SVG data URLs. Theme CSS accepts no `url()` at all |
| `omg.editor.setDocument({ html?, css? })` | `editor.write` | replaces the page; one undo step |
| `omg.storage.get/set/remove/keys/clear` | `storage.local` | JSON values, 256 KB total, private to your extension, kept while disabled, removed on uninstall |
| `omg.events.on(name, fn)` / `off` | `editor.read` | `document.changed` (`{ revision, source }`), `selection.changed` (`{ uid, tag }`); batched |
| `omg.project.list(path?)` / `readText(path)` | `project.read` | read-only, text files up to 1 MB inside the opened project folder. Checked in the main process on every call (extension active and `project.read` granted). Paths must be relative with no `..`, drive letters or backslashes, and **any path that passes through a symbolic link or Windows junction is refused** (`path.link`), even if the target is inside the project |

Everything the extension changes in the page goes through the normal editing path, so **Undo/Redo works** and each call is one step.

## Themes
A theme CSS file may only set CSS custom properties on `:root` (for example `--bg`, `--panel`, `--accent`). Anything else is rejected. See `examples/omg/night-theme`.

## Conflicts
- Every contribution is registered as `extensionId.contributionId`, so two extensions can use the same local id.
- Shortcuts: the app's own shortcuts always win; between extensions the first one wins (install order). The loser keeps the command (it is still in the menu) and the Extensions Manager shows the reason. When the winner is disabled, a waiting command takes the shortcut over.
- Only one theme is active at a time (chosen from the Extensions menu).
- A conflict never crashes the app and never overwrites another extension.

## Lifecycle and limits
- Disable or uninstall: your frames are destroyed immediately, nothing more is delivered to you.
- Revoking a permission restarts your extension without it.
- Your extension is stopped (Stopped, not uninstalled) if it sends too many invalid or refused requests, and it is not turned on again automatically.
- Calls time out after 10 s; at most 120 requests per second.

## Examples (examples/omg)
| Folder | Shows |
|---|---|
| `night-theme` | declarative theme |
| `snippets-pack` | declarative snippets and a template |
| `word-count` | command, shortcut, notifications, storage |
| `hello-panel` | custom panel, editing the page, selection events, refused unsafe content |
| `markdown-export` | exporter |

## Compatibility
`engines.fst` is matched against the OMG API version of the app (currently `1.0.0`). An installed extension that no longer matches after an app update is listed as Incompatible and kept, not deleted.
