/* Visual Web Studio extension API (runs INSIDE the sandboxed extension frame).
 *
 * The frame has an opaque origin, no Node.js, no access to the application window and no network.
 * The only way out is postMessage to the host, which validates every message and checks the extension's
 * approved permissions on each call. Include this file in panel pages with:
 *   <script src="/__omg/client.js"></script>      (the host adds it automatically)
 * and use the global `omg`.
 */
(function () {
  'use strict';
  var host = window.parent;
  var nextId = 1;
  var pending = new Map();
  var handlers = { commands: new Map(), exporters: new Map() };
  var listeners = new Map();
  var info = null;
  var readyResolve;
  var ready = new Promise(function (r) { readyResolve = r; });

  function post(m) { host.postMessage(m, '*'); }
  function request(method, params) {
    return ready.then(function () {
      return new Promise(function (resolve, reject) {
        var id = nextId++;
        pending.set(id, { resolve: resolve, reject: reject });
        post({ type: 'req', id: id, method: method, params: params });
      });
    });
  }
  function fail(e) { var err = new Error(e && e.message ? e.message : 'Request failed'); err.code = e && e.code; return err; }

  window.addEventListener('message', function (e) {
    if (e.source !== host) return;
    var m = e.data;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'init') { info = m; readyResolve(); return; }
    if (m.type === 'res') {
      var p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(fail(m.error));
      return;
    }
    if (m.type === 'evt') {
      var set = listeners.get(m.name);
      if (set) set.forEach(function (fn) { try { fn(m.data); } catch (err) { /* listener errors stay in the extension */ } });
      return;
    }
    if (m.type === 'call') {
      var table = m.method === 'command.run' ? handlers.commands : m.method === 'exporter.run' ? handlers.exporters : null;
      var fn = table && table.get(m.params && m.params.id);
      if (!fn) { post({ type: 'res', id: m.id, ok: false, error: { code: 'no_handler', message: 'No handler is registered for ' + (m.params && m.params.id) } }); return; }
      Promise.resolve().then(function () { return fn(); }).then(
        function (result) { post({ type: 'res', id: m.id, ok: true, result: result === undefined ? null : result }); },
        function (err) { post({ type: 'res', id: m.id, ok: false, error: { code: 'handler_error', message: String(err && err.message ? err.message : err).slice(0, 300) } }); }
      );
    }
  });

  function register(kind, method, id, fn) {
    if (typeof fn !== 'function') throw new TypeError('handler must be a function');
    handlers[kind].set(id, fn);
    return request(method, { id: id });
  }

  var api = {
    version: 1,
    ready: ready,
    get extension() { return info ? { id: info.extId, version: info.version } : null; },
    get permissions() { return info ? info.permissions.slice() : []; },
    ui: { notify: function (message, level) { return request('ui.notify', { message: String(message), level: level }); } },
    commands: { register: function (id, fn) { return register('commands', 'commands.register', id, fn); } },
    exporters: { register: function (id, fn) { return register('exporters', 'exporters.register', id, fn); } },
    editor: {
      getDocument: function () { return request('editor.getDocument', {}); },
      getSelection: function () { return request('editor.getSelection', {}); },
      insertHtml: function (html, position) { return request('editor.insertHtml', { html: html, position: position }); },
      appendCss: function (css) { return request('editor.appendCss', { css: css }); },
      setDocument: function (doc) { return request('editor.setDocument', { html: doc && doc.html, css: doc && doc.css }); }
    },
    storage: {
      get: function (key) { return request('storage.get', { key: key }); },
      set: function (key, value) { return request('storage.set', { key: key, value: value }); },
      remove: function (key) { return request('storage.remove', { key: key }); },
      keys: function () { return request('storage.keys', {}); },
      clear: function () { return request('storage.clear', {}); }
    },
    events: {
      on: function (name, fn) {
        if (typeof fn !== 'function') throw new TypeError('listener must be a function');
        var set = listeners.get(name);
        if (!set) { set = new Set(); listeners.set(name, set); }
        set.add(fn);
        return request('events.subscribe', { name: name });
      },
      off: function (name, fn) {
        var set = listeners.get(name);
        if (set) { set.delete(fn); if (!set.size) { listeners.delete(name); return request('events.unsubscribe', { name: name }); } }
        return Promise.resolve();
      }
    },
    project: {
      list: function (path) { return request('project.list', { path: path }); },
      readText: function (path) { return request('project.readText', { path: path }); }
    }
  };
  Object.defineProperty(window, 'omg', { value: Object.freeze(api), writable: false, configurable: false });
  post({ type: 'ready', protocol: 1 });
})();
