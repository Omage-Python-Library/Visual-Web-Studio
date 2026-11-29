# Front Simple Studio

A no-code visual editor for HTML and CSS on Windows. Build a page by clicking and dragging, then copy, save or export clean code. JavaScript is not part of this version.

![Editing a mobile layout](docs/editor-mobile.png)

## What it does

- **Visual editing**: select, drag, resize, edit text in place. Changes are written into CSS classes, never inline styles.
- **~90 elements** in 8 categories, with a search box. Hover any element or tag for 2 seconds to see what it is for. Wrong placements (a `<tr>` outside a table, a `<footer>` above a `<header>`) are blocked or reported.
- **Responsive**: Tablet and Mobile breakpoints write `@media (max-width)` rules. `:hover`, `:focus` and `:active` states are editable. Overrides per breakpoint are listed and can be reset.
- **Layout controls**: position, display, flex and grid helpers, spacing, size, borders, shadows, opacity.
- **Animation**: transitions, keyframe presets (fade, slide, pulse, spin, bounce, shake) and a keyframe editor.
- **Fonts**: system fonts, Google Fonts and font files from your project (`@font-face`).
- **Attributes**: per-tag attributes such as `required`, `maxlength`, `pattern`, `href`, `alt`, with search.
- **Classes**: rename a class or add several; the CSS is updated with it.
- **Code you can edit**: HTML and CSS panels with syntax colors and line numbers. Typing updates the page; editing the page updates the code. `Alt+Up/Down` moves lines, `Shift+Alt+Up/Down` copies, `Ctrl+Shift+K` deletes, `Ctrl+/` comments.
- **Optimized output**: merged rules, no empty rules, ordered media queries, optional minified export.
- **Folders and files**: open a project folder, create, rename, move and delete files, insert images, use fonts and stylesheets from the folder. Paths outside the folder are refused.
- **Test mode and live preview**: test mode makes the page behave like for a visitor (hover, forms, links). Preview starts a local server and refreshes the browser when you change something.
- **Panel layout**: move panels between left, right and bottom, or open any panel in its own window. The layout is remembered; View > Reset panel layout restores it.
- **Problems panel**: a validator for structure, missing `alt`, duplicate IDs and similar issues.
- **Page settings and starters**: title, language, direction (including right-to-left), description, plus starter pages.

## Run

```
npm install
npm start
```

## Test

```
npm test            # unit tests for the core (parser, CSS, rules, keyframes)
npm run test:e2e    # drives the real app; on Linux use: xvfb-run -a npm run test:e2e
```

## Build the Windows installer

On Windows: `npm run dist` (output in `dist/`). Or run the **Build Windows installer** workflow on GitHub (Actions tab) and download the `.exe`.

## Known limits

- Not tested yet on a real Windows machine: the installer, desktop icon, fullscreen and floating windows across several monitors.
- JavaScript editing is not included.
- Code autocomplete and the parent/child tag locator are placeholders; they are planned separately.
