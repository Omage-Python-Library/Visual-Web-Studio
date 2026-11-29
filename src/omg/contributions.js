// Registry of everything extensions contribute to the app (commands, panels, themes, snippets, templates, exporters).
// Pure data structure with a predictable conflict policy:
//   * Every contribution gets a unique full id "<extensionId>.<localId>", so two extensions can never overwrite each other.
//   * Keyboard shortcuts: application shortcuts always win; between extensions the first one registered keeps the shortcut.
//     The losing command is still registered and usable from menus, only without the shortcut, and a conflict is recorded.
//   * Themes are choices the user picks from; they never conflict.
//   * When an extension is removed its shortcuts become available again to waiting commands.
export const TYPES = Object.freeze(['commands', 'panels', 'themes', 'snippets', 'templates', 'exporters']);
export const APP_SHORTCUTS = Object.freeze(['Ctrl+S', 'Ctrl+Shift+S', 'Ctrl+O', 'Ctrl+N', 'Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+Y', 'Ctrl+D', 'Ctrl+G', 'Ctrl+C', 'Ctrl+Shift+C', 'Ctrl+X', 'Ctrl+V', 'Ctrl+A', 'Ctrl+`', 'Ctrl+W', 'Ctrl+Q', 'Ctrl+R', 'Ctrl+P', 'Ctrl+F', 'Ctrl+H', 'Ctrl+L', 'Alt+F4', 'F5', 'F11', 'F12']);

const ORDER = ['Ctrl', 'Alt', 'Shift'];
export function normalizeShortcut(s) {
  if (typeof s !== 'string') return null;
  const parts = s.split('+').map((x) => x.trim());
  const key = parts.pop();
  if (!key) return null;
  const mods = ORDER.filter((m) => parts.some((p) => p.toLowerCase() === m.toLowerCase() || (m === 'Ctrl' && /^(cmd|meta|command)$/i.test(p))));
  return [...mods, key.length === 1 ? key.toUpperCase() : key].join('+');
}

export class Contributions {
  constructor({ reserved = APP_SHORTCUTS } = {}) {
    this.items = new Map();       // fullId -> { type, ext, id, fullId, data }
    this.shortcuts = new Map();   // normalized -> fullId
    this.waiting = [];            // { fullId, shortcut }
    this.problems = [];           // { ext, fullId, kind, message }
    this.reserved = new Set(reserved.map(normalizeShortcut));
    this.listeners = new Set();
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  #emit() { for (const fn of this.listeners) { try { fn(); } catch { /* listener errors never break the registry */ } } }

  add(ext, type, data) {
    if (!TYPES.includes(type)) return { ok: false, message: `Unknown contribution type "${type}".` };
    if (!data || typeof data.id !== 'string') return { ok: false, message: 'A contribution needs an id.' };
    const fullId = `${ext}.${data.id}`;
    if (this.items.has(fullId)) {
      const message = `"${fullId}" is already registered and was not replaced.`;
      this.problems.push({ ext, fullId, kind: 'duplicate', message });
      return { ok: false, message };
    }
    const item = { type, ext, id: data.id, fullId, data: { ...data } };
    this.items.set(fullId, item);
    if (type === 'commands' && data.shortcut) this.#claim(item, normalizeShortcut(data.shortcut));
    this.#emit();
    return { ok: true, fullId };
  }

  #claim(item, sc) {
    if (!sc) return;
    if (this.reserved.has(sc)) {
      item.data.shortcut = null;
      this.problems.push({ ext: item.ext, fullId: item.fullId, kind: 'shortcut', message: `Shortcut ${sc} belongs to the application, so "${item.fullId}" has no shortcut.` });
      return;
    }
    const owner = this.shortcuts.get(sc);
    if (owner && owner !== item.fullId) {
      item.data.shortcut = null;
      this.waiting.push({ fullId: item.fullId, shortcut: sc });
      this.problems.push({ ext: item.ext, fullId: item.fullId, kind: 'shortcut', message: `Shortcut ${sc} is already used by "${owner}", so "${item.fullId}" has no shortcut.` });
      return;
    }
    this.shortcuts.set(sc, item.fullId);
    item.data.shortcut = sc;
  }

  removeExtension(ext) {
    let changed = false;
    for (const [fullId, it] of [...this.items]) {
      if (it.ext !== ext) continue;
      this.items.delete(fullId); changed = true;
      for (const [sc, owner] of [...this.shortcuts]) if (owner === fullId) this.shortcuts.delete(sc);
    }
    this.waiting = this.waiting.filter((w) => this.items.has(w.fullId));
    this.problems = this.problems.filter((p) => p.ext !== ext);
    for (const w of [...this.waiting]) {
      if (!this.shortcuts.has(w.shortcut)) {
        const it = this.items.get(w.fullId);
        this.shortcuts.set(w.shortcut, w.fullId); it.data.shortcut = w.shortcut;
        this.waiting = this.waiting.filter((x) => x !== w);
        this.problems = this.problems.filter((p) => !(p.fullId === w.fullId && p.kind === 'shortcut'));
      }
    }
    if (changed) this.#emit();
    return changed;
  }

  list(type) { return [...this.items.values()].filter((i) => i.type === type); }
  get(fullId) { return this.items.get(fullId) || null; }
  byExtension(ext) { return [...this.items.values()].filter((i) => i.ext === ext); }
  forShortcut(sc) { const id = this.shortcuts.get(normalizeShortcut(sc)); return id ? this.items.get(id) : null; }
  conflicts(ext = null) { return this.problems.filter((p) => !ext || p.ext === ext).map((p) => ({ ...p })); }
  clear() { this.items.clear(); this.shortcuts.clear(); this.waiting = []; this.problems = []; this.#emit(); }
}
