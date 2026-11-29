# Manual testing on a real Windows PC

Everything below ran on Linux only (Node 22, Electron 45 under xvfb). Nothing has been run on Windows or macOS. Use a build from the GitHub Actions artifact (`Visual-Web-Studio-Setup-<version>.exe`).

Example packages: run `npm run omg:pack` on any machine, or take them from `examples/omg/dist` after packing. Copy the `.omg` files to the Windows PC.

## A. Install, persistence
1. Menu Extensions, Manage extensions..., Install Extension... The **native Windows file picker** must open, filtered to `.omg`. Pick `examples.word-count-1.0.0.omg` from any folder (Desktop, Downloads, another drive).
2. The dialog must show name, version, "contains code", the 4 permissions with risk labels. Untick one, press Install and enable. The card must show Enabled and the permission count 3/4.
3. Press Ctrl+Alt+W: a notice with the word count appears (with 3/4 permissions, `editor.read` is still on, so it works). Revoke `editor.read` in Permissions: the next run must fail with a message, not crash.
4. Close the app completely (also check Task Manager) and start it again: the extension is still installed, still Enabled, Ctrl+Alt+W works without any action.
5. Look in `%APPDATA%\Front Simple Studio\omg`: `registry.json`, `extensions\examples.word-count\`, `data\`. Confirm nothing was written into any project folder.
6. File, New / open another folder or page: the extension stays enabled.

## B. Several extensions at once
7. Install and enable `night-theme`, `snippets-pack`, `hello-panel`, `markdown-export` the same way.
8. Extensions menu lists: Count words, Export, Insert: Call to action / Quote block, Panel: Quick Insert, themes. Choose Theme: Night Blue (colours change); Insert: Call to action (appears; Ctrl+Z removes it in one step); File, New shows the extra template; Panel: Quick Insert (buttons add elements; the "script" button is refused); Export: choose a folder (3 files written; running again asks before overwriting).
9. Check both Ctrl+Alt+W and another extension's shortcut do not interfere.

## C. Disable, enable, uninstall
10. Disable Word Count: it disappears from the menu, the shortcut does nothing, the other extensions keep working. Enable: it returns without reinstall and still remembers its last count (data kept).
11. Disable Quick Insert: its panel and tab disappear. Restart: it stays disabled; the others stay enabled.
12. Uninstall Night Blue: theme disappears, its folder under `omg\extensions` is gone, the other folders are untouched.

## D. Errors and safety
13. Try to install a renamed non-ZIP file, a truncated `.omg`, and a ZIP without `manifest.json`: each must show a clear message and install nothing.
14. Extensions, Restart in Safe Mode: the app restarts with the "Safe Mode" badge, no extension runs, all are still listed with their on/off state. Restart normally: all come back.
15. Windows specifics to confirm: path with spaces and non-English characters for the `.omg` file; a file on a network or USB drive; antivirus does not block the `omg-ext://` frames (extension panels load); the high-DPI look of the manager; SmartScreen behaviour as in docs/distribution.md.
16. Packages created by Windows tools (Explorer "Send to compressed folder", 7-Zip, PowerShell `Compress-Archive`): the app refuses archives whose names use backslashes or non-UTF-8 encoding. Use `scripts/omg/pack.mjs` or a tool that writes standard ZIPs, and report which tools you need supported.

## E. Development checks on Windows
`npm ci`, `npm test`, `npm run test:omg` (note: symlink tests need Developer Mode or admin on Windows and print an explicit SKIPPED message otherwise; the `WINDOWS ONLY: a junction` test in test/omg/safefs.test.js only runs on Windows: please confirm it passes and that project.read / the Files panel refuse a junction pointing outside the project), `npm run test:omg:e2e` (drives real windows; may need tuning like the existing e2e).
