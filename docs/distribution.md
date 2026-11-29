# Building and distributing Visual Web Studio for Windows

This document covers the Windows installer, the portable ZIP, the GitHub Actions workflow and draft releases.
Automatic updates are **not** part of this setup.

> **Testing status.** Everything here was checked on Linux and (once the workflow has run) on GitHub-hosted Windows runners.
> None of it proves the app works on your own Windows PC. Use the checklist at the end.

## Outputs

| File | What it is |
|---|---|
| `Visual-Web-Studio-Setup-<version>.exe` | Standard NSIS installer (per-user by default, Start Menu and Desktop shortcuts, uninstaller) |
| `Visual-Web-Studio-Portable-<version>.zip` | The packaged app. Unzip anywhere and run `Visual Web Studio.exe`. No installation. |

Neither file needs Node.js or npm on the machine that runs the app. Electron and all code are inside the package.

## Names and compatibility

- Public name (installer, shortcuts, executable, file names): **Visual Web Studio** (`build.productName`).
- `appId` is unchanged (`com.frontsimple.studio`). The installer's upgrade identity is derived from it.
- The top-level `productName` in `package.json` is **intentionally unchanged** (`Front Simple Studio`). Electron uses it to
  name the user-data folder, so keeping it keeps existing settings. Changing it would make the app start with empty settings.
- Window titles and in-app text inside `src/` still say "Front Simple Studio". They are application code and were not touched.
- `author` and `copyright` are **not set**, because the real publisher information was not provided. electron-builder prints
  a harmless "author is missed" warning. Add them to `package.json` when you decide on the publisher name.

## Commands (build machine only)

These are for whoever builds the app. End users never run them, and you do not need them for every update if you use GitHub Actions.

| Command | Result |
|---|---|
| `npm ci` | Install the exact dependency versions from `package-lock.json` (needs internet) |
| `npm test` | Unit tests (52) |
| `npm run test:e2e` | End-to-end tests (62) |
| `npm run build:installer` | NSIS installer only, in `dist/` |
| `npm run build:portable` | Portable ZIP only, in `dist/` |
| `npm run build:win` | Both |
| `npm run dist` | Existing script, kept as it was (`electron-builder --win`); it now builds both targets |

Building the NSIS installer needs Windows (or Wine on Linux). The portable ZIP can also be built on Linux.
All build scripts pass `--publish never`.

## Where user data is stored

Electron stores settings (panel layout, theme, window state and similar) in:

```
%APPDATA%\Front Simple Studio
```

This is the same for the installed app and the portable ZIP, so both share settings. Installing, upgrading and uninstalling
do **not** delete it (`deleteAppDataOnUninstall` is `false`). Your own HTML and CSS projects live wherever you saved them.
To start fresh, close the app and delete that folder yourself.

To run the portable ZIP with separate settings, start it with `--user-data-dir="C:\some\folder"`.

## Installing and uninstalling

1. Run `Visual-Web-Studio-Setup-<version>.exe`.
2. Windows SmartScreen will probably warn (see "Known limitations"). Choose **More info**, then **Run anyway**.
3. The installer asks who the app is for. The default should be **only for me** (this is what the NSIS settings select; confirm it in your test): it installs under `%LOCALAPPDATA%\Programs` and needs no administrator rights. Choosing "all users" asks for elevation.
4. Pick the folder, finish. Shortcuts are created on the Desktop and in the Start Menu.

To uninstall: Windows Settings, Apps, **Visual Web Studio**, Uninstall. Your user data is kept.

Silent install (for scripts): `Setup.exe /S /D=C:\path\to\folder` (`/D` must be last and unquoted). Silent uninstall: `"Uninstall Visual Web Studio.exe" /S`.

## Portable ZIP

Unzip to any folder you can write to and run `Visual Web Studio.exe`. It creates no shortcuts and no registry entries of its own,
and does not touch an installed copy. It does share the settings folder above. Do not run it from inside the ZIP viewer; extract first.

## GitHub Actions

Workflow: `.github/workflows/build.yml`. It runs on a Windows runner and needs no repository URL or token from you.

| Trigger | What happens |
|---|---|
| Push to `main` or `build/**`, pull request to `main`, manual run | Build and test, upload artifacts |
| Push of a tag `v*` (for example `v0.3.1-beta.1`) | Same, then create a **draft** release |

Steps of the build job:

1. Checkout, set up Node 22 (with npm cache).
2. For tags: the tag must equal `v` + the `package.json` version, otherwise the run fails.
3. `npm ci`, then `npm test` (blocking).
4. `npm run test:e2e` on Windows. **Non-blocking for now**: it has never run on Windows, and it drives real windows, so it may need tuning. Its result is shown in the run summary and its output is uploaded as `e2e-windows-results`.
5. `npm run build:win`.
6. `scripts/windows/validate-dist.ps1` (blocking): file names, sizes, installer is a Windows executable, ZIP layout, and the files packed in `app.asar` (and that tests and docs are not packed).
7. Upload the installer and ZIP as the artifact `visual-web-studio-windows` (kept 30 days).
8. `scripts/windows/smoke-test.ps1` (blocking, runs after the upload so the files stay downloadable): silent install into a temp folder, checks the Start Menu and Desktop shortcuts, starts the app and checks it is still running after 15 seconds, silent uninstall, checks shortcuts are removed and user data is kept, then starts the unzipped portable build. It only touches its own temp folder and the shortcuts the installer creates.

Actions are pinned to major versions (`@v4`). Pinning to full commit SHAs is stricter; it was not done because the SHAs could not be looked up from the build environment.

### Download build artifacts

GitHub repository, **Actions** tab, open a run, **Artifacts** section at the bottom, download `visual-web-studio-windows` (a ZIP containing the installer and the portable ZIP). This works for private repositories if you can open the repository.

### Draft releases

- Create a tag that matches `package.json`: set `"version": "0.3.1-beta.1"`, commit, then `git tag v0.3.1-beta.1` and `git push origin v0.3.1-beta.1`.
- After the build passes, the `draft-release` job creates a **draft** release with both files. A tag containing `-` is marked pre-release.
- It never publishes. Open the draft under **Releases**, check the files, and press **Publish** yourself.
- It never touches an existing release: if any release (draft or published) already exists for the tag, the job fails.
- It uses the built-in `GITHUB_TOKEN` with `contents: write` for that job only. All other jobs have read-only access. Drafts work in private repositories.

## Internet access

| Step | Needs internet? |
|---|---|
| Running the installed app or the portable ZIP | No |
| Installing or uninstalling | No |
| `npm ci` (first time on a machine) | Yes (npm registry) |
| Building: `electron-builder` downloads Electron and NSIS tools on first use, then caches them | Yes (GitHub releases) |
| Running tests locally | No, after `npm ci` |
| GitHub Actions | Runs on GitHub |

## Manual Windows testing checklist

Do this on your own Windows PC with a build from the Actions artifact.

Installer:

1. Download the artifact, unzip it, run `Visual-Web-Studio-Setup-<version>.exe`. Note the SmartScreen message.
2. Install for "only me". Confirm no administrator prompt.
3. Confirm the Desktop shortcut and the Start Menu entry exist, both with the app icon.
4. Launch from the Start Menu. Confirm the window opens, the taskbar icon is the app icon (not the Electron icon), and the title bar and installed name read as expected.
5. Open a folder, edit a page, save, reopen. Try dragging a panel out into its own window, fullscreen, the preview server (Preview button), and Test mode.
6. Close the app, start it again: your panel layout and theme are still there.
7. Install the same version again over itself: it should upgrade without errors.
8. Uninstall from Settings, Apps. Confirm the shortcuts are gone and `%APPDATA%\Front Simple Studio` is still there.

Portable ZIP:

1. Unzip to a normal folder (for example `D:\Tools\VWS`), run `Visual Web Studio.exe`.
2. Confirm it runs without the installer, creates no shortcuts, and does not break an installed copy.

Report back: Windows version, whether SmartScreen blocked or only warned, anything that behaved differently from Linux.

## Known limitations

- **Unsigned.** The installer and the executable have no code signature. Windows SmartScreen shows "Windows protected your PC" on first run, and antivirus tools may also react. This is expected. Removing it needs a code-signing certificate, which is not part of this setup.
- No automatic updates. Install a newer version over the old one; settings are kept.
- Windows E2E tests in CI are non-blocking until they have proven stable.
- The PowerShell CI scripts could not be executed in the development environment (no PowerShell there). Their first real run is the first workflow run; if a script has a bug, the run will show it, and the artifacts will still be uploaded.
- The NSIS installer cannot be built on Linux without Wine, so it was never built or run in the development environment. The portable ZIP was built and its contents checked there.
- electron-builder is 25.1.8 and Electron 45.5.0, kept exactly as before. A newer electron-builder (26.x) exists; upgrade only after testing it in CI.
- `npm ci` prints deprecation warnings for old transitive packages (for example `glob`). They come from electron-builder's own dependencies.
