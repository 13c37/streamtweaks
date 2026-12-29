// ==UserScript==
// @name         streamtweaks
// @namespace    https://github.com/13c37/kicktweaks
// @version      0.6.1
// @description  kick and twitch tweaks in one script · scroll volume, no reload on resize, vod resume · works with 7tv
// @author       13c37
// @license      MIT
// @homepageURL  https://github.com/13c37/streamtweaks
// @supportURL   https://github.com/13c37/streamtweaks/issues
// @downloadURL  https://raw.githubusercontent.com/13c37/streamtweaks/main/streamtweaks.user.js
// @updateURL    https://raw.githubusercontent.com/13c37/streamtweaks/main/streamtweaks.user.js
// @match        https://kick.com/*
// @exclude      https://kick.com/dashboard*
// @match        https://www.twitch.tv/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      assets.kick.com
// @sandbox      JavaScript
// @inject-into  page
// @run-at       document-start
// @noframes
// ==/UserScript==

// built from src/ by build.js, edit the sources there

(() => {
  'use strict';

  // ── core: modules, settings, settings panel, toast ─────────────────────────
  // every tweak is a module (src/modules/*.js) that registers itself with defineModule().
  // the core loads each module's settings, starts the switched-on ones (each on its own, so one
  // broken module can't take the others down) and builds one settings panel for all of them.

  // a second copy (installed twice, or in two managers) would run every tweak twice
  // (a flag on the page's window: at document-start there is no <html> element yet). the flag keeps the name from
  // before the rename, so a kicktweaks copy and a streamtweaks copy also see each other.
  if (unsafeWindow.kicktweaksLoaded) return;
  unsafeWindow.kicktweaksLoaded = true;

  const LOG = '[streamtweaks]';

  // the site this page is on; a module runs only on the sites it lists
  const SITE = location.hostname === 'www.twitch.tv' ? 'twitch' : 'kick';

  /**
   * @typedef {object} Module
   * @property {string} id         storage key and css prefix (`kt-<id>-…`), never renamed
   * @property {string[]} [sites] 'kick', 'twitch': where it runs and shows in the panel; default ['kick']
   * @property {string} name       switch label in the panel
   * @property {string} [hint]     one line under the switch
   * @property {boolean} [off]     off until switched on in the panel; default is on
   * @property {object} defaults   the module's settings
   * @property {Array} fields      [[section, [[key, label, control, hint?]]]]; control: 'switch' | 'text' | 'text:<placeholder>' | [[value, text]]
   * @property {(settings: object) => void} [load]   fixes stored values after loading (e.g. a removed preset)
   * @property {(key: string, value: any) => any} [clean]  cleans a form value before it is saved
   * @property {(inputs: object) => void} [sync]     enables / disables fields that depend on others
   * @property {(settings: object) => ({ refresh?: () => void } | void)} start  runs once, if switched on; without
   *   refresh, changed settings apply after reloading the page
   */
  /** @type {Module[]} */
  const MODULES = [];
  const defineModule = (mod) => { if ((mod.sites || ['kick']).includes(SITE)) MODULES.push(mod); };

  const enabled = GM_getValue('modules', {});
  const isOn = (mod) => enabled[mod.id] ?? !mod.off;
  const store = {};
  const running = {};

  function h(tag, props, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children.filter(Boolean));
    return el;
  }

  // kick is dark unless <html> has the `light` class; the body colour is the fallback for anything else (twitch)
  function isDark() {
    const root = document.documentElement.classList;
    if (root.contains('light')) return false;
    if (root.contains('dark')) return true;
    const [r, g, b, a = 1] = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || []).map(Number);
    return r === undefined || a === 0 || r + g + b < 384;
  }

  let toastTimer;
  function toast(text) {
    let el = document.querySelector('.kt-toast');
    if (!el) document.body.append((el = h('div', { className: 'kt-toast', role: 'status' })));
    el.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 2500);
  }

  // ── sites: selectors, pages, route changes, dom changes ───────────────────
  // every selector the script relies on lives here, so a site update is fixed in one place.
  // `on` lists the pages where it must match; tests/canary.py checks them against the real kick.com and twitch.tv.
  // `site` is 'kick' when not given. rules: ids, data-testid, data-a-target, aria-label and element names only.
  // kick's class names are tailwind utilities and twitch's are generated; both change with every redesign.
  const SEL = {
    player: { css: '#injected-channel-player', on: ['channel', 'vod'] },
    video: { css: 'video#video-player', on: ['channel', 'vod'] },
    // the player's controls only render while the mouse is over the player, so no page has them on load
    muteButton: { css: '#injected-channel-player button[aria-label^="Mute"], #injected-channel-player button[aria-label^="Unmute"]', on: [] },
    volumeSlider: { css: '#injected-channel-player [role="slider"][aria-label="Volume"]', on: [] },
    // twitch renders its player controls with the page, also while they are faded out
    twitchVolumeSlider: { css: 'input[type="range"][data-a-target="player-volume-slider"]', on: ['channel'], site: 'twitch' },
  };
  const $ = (key, root = document) => root.querySelector(SEL[key].css);
  const $$ = (key, root = document) => [...root.querySelectorAll(SEL[key].css)];

  // first path segments that are kick pages, not channels (on twitch only the canary uses page())
  const RESERVED = new Set(['browse', 'category', 'categories', 'following', 'search', 'dashboard', 'settings', 'subscriptions',
    'drops', 'events', 'kicks', 'terms-of-service', 'privacy-policy', 'community-guidelines', 'popout', 'clips', 'video', 'signup', 'login']);

  /** 'home' | 'channel' | 'vod' | 'clip' | 'other', with the channel slug where there is one */
  function page(url = location.href) {
    const parts = new URL(url, location.href).pathname.split('/').filter(Boolean);
    if (!parts.length) return { type: 'home' };
    const slug = parts[0].toLowerCase();
    if (RESERVED.has(slug)) return { type: 'other' };
    if (parts.length === 1) return { type: 'channel', slug };
    if (parts[1] === 'videos' && parts[2]) return { type: 'vod', slug, id: parts[2] };
    if (parts[1] === 'clips' && parts[2]) return { type: 'clip', slug, id: parts[2] };
    return { type: 'other', slug };
  }

  // kick (next.js) and twitch change pages with history.pushState, without a reload.
  // onRoute(fn) calls fn(page()) now and after every change of the path.
  const routeListeners = [];
  let lastPath = location.pathname;
  function onRoute(fn) {
    routeListeners.push(fn);
    try { fn(page()); } catch (err) { console.error(LOG, err); }
  }
  function routeChanged() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    const info = page();
    for (const fn of routeListeners) {
      try { fn(info); } catch (err) { console.error(LOG, err); }
    }
  }
  for (const name of ['pushState', 'replaceState']) {
    const history = unsafeWindow.history;
    const original = history[name];
    history[name] = function (...args) {
      const result = original.apply(this, args);
      routeChanged();
      return result;
    };
  }
  unsafeWindow.addEventListener('popstate', routeChanged);

  // one MutationObserver for every module: observe(fn) calls fn() at most once per frame after the dom changed
  const domListeners = [];
  let domQueued = false;
  const domObserver = new MutationObserver(() => {
    if (domQueued) return;
    domQueued = true;
    requestAnimationFrame(() => {
      domQueued = false;
      for (const fn of domListeners) {
        try { fn(); } catch (err) { console.error(LOG, err); }
      }
    });
  });
  function observe(fn) {
    domListeners.push(fn);
    if (domListeners.length === 1) domObserver.observe(document, { childList: true, subtree: true });
    fn();
  }

  // kick's bundles are turbopack chunks: they push [script, id, factory, id, factory, …] onto globalThis.TURBOPACK, an
  // array until kick's runtime replaces it with { push } and runs what was queued. since 2026-12 most chunks nest their
  // modules in an array after the script, [script, [id, factory, …], id, factory], so factories are found at any depth. a factory exports through
  // ctx.s([name, 0, value, …]) or ([name, getter, setter?, …]). onExports(fn) calls fn(exp) for every export list before
  // kick reads it: exp.has(name), exp.get(name) and exp.wrap(name, (value) => replacement). needs document-start.
  const exportListeners = [];
  function exportsOf(list) {
    const at = (name) => {
      for (let i = 0; i < list.length;) {
        if (list[i] === name) return i;
        i += list[i + 1] === 0 ? 3 : typeof list[i + 2] === 'function' ? 3 : 2;
      }
      return -1;
    };
    return {
      has: (name) => at(name) >= 0,
      get(name) {
        const i = at(name);
        if (i < 0) return undefined;
        return list[i + 1] === 0 ? list[i + 2] : typeof list[i + 1] === 'function' ? list[i + 1]() : undefined;
      },
      wrap(name, fn) {
        const i = at(name);
        if (i < 0) return;
        if (list[i + 1] === 0) list[i + 2] = fn(list[i + 2]);
        else if (typeof list[i + 1] === 'function') { const get = list[i + 1]; list[i + 1] = () => fn(get()); }
      },
    };
  }
  function onExports(fn) {
    exportListeners.push(fn);
    if (exportListeners.length > 1) return;
    const exports = (list) => {
      if (!Array.isArray(list)) return;
      const exp = exportsOf(list);
      for (const listener of exportListeners) {
        try { listener(exp); } catch (err) { console.error(LOG, err); }
      }
    };
    const wrap = (factory) => function (ctx) {
      if (ctx && typeof ctx.s === 'function' && !Object.hasOwn(ctx, 's')) {
        const s = ctx.s;
        ctx.s = function (list) { exports(list); return s.apply(this, arguments); };
      }
      return factory.apply(this, arguments);
    };
    const patch = (chunk, from = 1) => {
      if (Array.isArray(chunk)) {
        for (let i = from; i < chunk.length; i++) {
          if (typeof chunk[i] === 'function') chunk[i] = wrap(chunk[i]);
          else if (Array.isArray(chunk[i])) patch(chunk[i], 0);
        }
      }
      return chunk;
    };
    const hook = (target) => {
      if (!target || typeof target.push !== 'function' || target.__kt) return target;
      const push = target.push;
      Object.defineProperty(target, 'push', { configurable: true, writable: true, value(...chunks) { return push.apply(this, chunks.map((chunk) => patch(chunk))); } });
      Object.defineProperty(target, '__kt', { value: true });
      if (Array.isArray(target)) target.forEach((chunk) => patch(chunk));
      return target;
    };
    let current = hook(unsafeWindow.TURBOPACK);
    Object.defineProperty(unsafeWindow, 'TURBOPACK', { configurable: true, get: () => current, set: (v) => { current = hook(v); } });
  }

  function startModules() {
    for (const mod of MODULES) {
      store[mod.id] = { ...mod.defaults, ...GM_getValue(mod.id, {}) };
      try {
        mod.load?.(store[mod.id]);
        if (isOn(mod)) running[mod.id] = mod.start(store[mod.id]) || {};
      } catch (err) {
        console.error(LOG, `${mod.id} failed to start`, err);
      }
    }
  }

  // ── settings panel ───────────────────────────────────────────────────────
  // shared with the author's other userscripts (xtweaks, xembed, xsave, twOpenOriginalImage): opening one settings
  // panel closes the others. the name is a contract between all of them.
  const PANEL_EVENT = '13c37:settings-open';
  let announcing = false;

  function openSettings() {
    if (document.querySelector('.kt-overlay')) return;
    announcing = true;
    document.dispatchEvent(new CustomEvent(PANEL_EVENT));
    announcing = false;

    /** inputs[module id] = { '': module switch, [key]: field } */
    const inputs = {};
    const control = (id, key, kind) => {
      const input = kind === 'switch' ? h('input', { type: 'checkbox', role: 'switch', className: 'kt-switch' })
        : typeof kind === 'string' ? h('input', { type: 'text', spellcheck: false, placeholder: kind.slice(5) })
        : h('select', {}, ...kind.map(([value, text]) => h('option', { value, textContent: text })));
      input.dataset.key = key ? `${id}.${key}` : id;
      (inputs[id] ||= {})[key] = input;
      return input;
    };
    const row = (input, label, hint, className = 'kt-row') =>
      h('label', { className }, h('span', { textContent: label }, hint && h('small', { textContent: hint })), input);
    const section = (mod) => h('section', { className: 'kt-module' },
      row(control(mod.id, '', 'switch'), mod.name, mod.hint, 'kt-row kt-head'),
      ...mod.fields.map(([title, rows]) => h('div', { className: 'kt-fields' },
        h('h3', { textContent: title }),
        ...rows.map(([key, label, kind, hint]) => row(control(mod.id, key, kind), label, hint)))));

    const value = (input) => (input.type === 'checkbox' ? input.checked : input.value);
    const sync = () => {
      for (const mod of MODULES) {
        const { '': on, ...fields } = inputs[mod.id];
        for (const input of Object.values(fields)) input.disabled = !on.checked;
        if (on.checked) mod.sync?.(fields);
      }
    };
    const fill = (values, modules) => {
      for (const mod of MODULES) {
        for (const [key, input] of Object.entries(inputs[mod.id])) {
          input[input.type === 'checkbox' ? 'checked' : 'value'] = key ? values(mod)[key] : modules(mod);
          if (input.type === 'text') input.dispatchEvent(new Event('input'));
        }
      }
      sync();
    };
    // changes save as they are made (switches act at once, see docs/settings-panel.md); a reload hint waits for close
    const onAtOpen = Object.fromEntries(MODULES.map((mod) => [mod.id, isOn(mod)]));
    let apply = false;
    const applied = (mod) => {
      if (running[mod.id]?.refresh) running[mod.id].refresh();
      else if (running[mod.id]) apply = true;
    };
    // another tab may have saved since this page loaded: take its values over first, or the next change here would undo them
    Object.assign(enabled, GM_getValue('modules', {}));
    for (const mod of MODULES) {
      const settings = store[mod.id];
      const before = JSON.stringify(settings);
      Object.assign(settings, mod.defaults, GM_getValue(mod.id, {}));
      mod.load?.(settings);
      if (JSON.stringify(settings) !== before) applied(mod);
    }
    let filling = true;
    const save = () => {
      if (filling) return;
      for (const mod of MODULES) {
        const { '': on, ...fields } = inputs[mod.id];
        const settings = store[mod.id];
        const before = JSON.stringify(settings);
        for (const [key, input] of Object.entries(fields)) settings[key] = mod.clean ? mod.clean(key, value(input)) : value(input);
        enabled[mod.id] = on.checked;
        if (JSON.stringify(settings) === before) continue;
        GM_setValue(mod.id, { ...settings });
        applied(mod);
      }
      GM_setValue('modules', { ...enabled });
    };
    const close = () => {
      overlay.remove();
      theme.disconnect();
      clearTimeout(resetTimer);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener(PANEL_EVENT, onOtherPanel);
      if (MODULES.some((mod) => isOn(mod) !== onAtOpen[mod.id])) toast(`Reload ${SITE} to switch tweaks on or off`);
      else if (apply) toast(`Reload ${SITE} to apply the changes`);
    };
    const onOtherPanel = () => announcing || close();
    // keep tab inside the dialog
    const trapTab = (e) => {
      const all = [...panel.querySelectorAll('a[href], button, input, select')].filter((el) => !el.disabled && el.offsetParent);
      const first = all[0];
      const last = all[all.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === panel)) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && at === last) (e.preventDefault(), first.focus());
    };
    const onKey = (e) => {
      if (e.key === 'Escape') (e.stopPropagation(), close());
      else if (e.key === 'Tab') trapTab(e);
    };
    // reset applies at once, so it asks twice
    let resetTimer;
    const resetLabel = 'reset to defaults';
    const reset = h('button', { type: 'button', textContent: resetLabel, className: 'kt-link kt-reset', onclick: () => {
      if (reset.textContent === resetLabel) {
        reset.textContent = 'click again to reset';
        resetTimer = setTimeout(() => (reset.textContent = resetLabel), 3000);
        return;
      }
      clearTimeout(resetTimer);
      reset.textContent = resetLabel;
      filling = true;
      fill((mod) => mod.defaults, (mod) => !mod.off);
      filling = false;
      save();
    } });
    const link = (href, textContent, title) => h('a', { href, textContent, title, target: '_blank', rel: 'noopener' });

    const panel = h('div', { className: `kt-panel${isDark() ? ' kt-dark' : ''}`, role: 'dialog', ariaModal: 'true', tabIndex: -1 },
      h('header', {},
        h('h2', { id: 'kt-title' }, link('https://github.com/13c37/streamtweaks', 'streamtweaks', 'streamtweaks on github'),
          h('span', { className: 'kt-version', textContent: `v${GM_info.script.version}` })),
        h('button', { type: 'button', className: 'kt-x', ariaLabel: 'close', title: 'close', onclick: close })),
      h('main', {}, ...(MODULES.length ? MODULES.map(section) : [h('p', { className: 'kt-empty', textContent: 'no tweaks yet' })])),
      h('footer', {},
        reset,
        h('span', { className: 'kt-by' }, 'maintained by ', link('https://github.com/13c37', '13c37', '13c37 on github'))));
    panel.setAttribute('aria-labelledby', 'kt-title');
    const overlay = h('div', { className: 'kt-overlay', onclick: (e) => { if (e.target === overlay) close(); } }, panel);
    // follow the site's theme while the panel is open: kick switches the class on <html>
    const theme = new MutationObserver(() => panel.classList.toggle('kt-dark', isDark()));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    theme.observe(document.body, { attributes: true, attributeFilter: ['style'] });
    overlay.addEventListener('change', () => (sync(), save()));
    overlay.addEventListener('input', save);
    fill((mod) => store[mod.id], isOn);
    filling = false;
    document.addEventListener('keydown', onKey, true);
    document.addEventListener(PANEL_EVENT, onOtherPanel);
    document.body.append(overlay);
    panel.focus();
  }

  const CORE_CSS = `
    .kt-toast { position: fixed; left: 50%; bottom: 32px; transform: translateX(-50%); z-index: 2147483647; pointer-events: none;
      padding: 12px 16px; border-radius: 4px; background: #53fc18; color: #000; font-weight: 600;
      font: 15px/20px var(--font-sans, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif);
      box-shadow: 0 4px 16px rgba(0, 0, 0, .4); animation: kt-in .15s ease-out; }
    @keyframes kt-in { from { opacity: 0; transform: translate(-50%, 8px); } }
    .kt-overlay { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; background: rgba(0, 0, 0, .6);
      font: 15px/1.35 var(--font-sans, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif); }
    .kt-panel { color-scheme: light; --bg: #fff; --fg: #0b0e0f; --muted: #5b6469; --line: #d5dadd; --accent: #2fa80b;
      position: relative; inset: auto; display: block; margin: 0; padding: 0; border: 0;
      box-sizing: border-box; width: min(600px, calc(100vw - 32px)); max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px);
      overflow: auto; overscroll-behavior: contain; outline: none;
      background: var(--bg); color: var(--fg); border-radius: 16px; box-shadow: 0 8px 28px rgba(0, 0, 0, .25); }
    .kt-panel.kt-dark { color-scheme: dark; --bg: #191b1f; --fg: #eff1f2; --muted: #8b9396; --line: #34383c; --accent: #53fc18; box-shadow: 0 0 0 1px #34383c, 0 8px 28px rgba(0, 0, 0, .5); }
    .kt-panel * { box-sizing: border-box; font: inherit; color: inherit; }
    /* solid bars: nothing see-through (docs/settings-panel.md) */
    .kt-panel header, .kt-panel footer { position: sticky; z-index: 1; display: flex; align-items: center; gap: 12px; background: var(--bg); }
    .kt-panel header { top: 0; height: 53px; padding: 0 12px 0 20px; border-bottom: 1px solid var(--line); }
    .kt-panel footer { bottom: 0; flex-wrap: wrap; justify-content: space-between; gap: 4px 16px; padding: 12px 20px;
      border-top: 1px solid var(--line); color: var(--muted); font-size: 13px; }
    .kt-panel h2 { display: flex; align-items: baseline; gap: 8px; min-width: 0; margin: 0 auto 0 0; }
    .kt-panel h2 a { font-size: 17px; font-weight: 700; text-decoration: none; white-space: nowrap; }
    .kt-panel h2 a:hover, .kt-by a:hover { text-decoration: underline; }
    .kt-version { color: var(--muted); font-size: 13px; }
    .kt-panel .kt-by a { color: inherit; text-decoration: none; }
    .kt-panel main { padding: 0 20px; }
    .kt-module { padding: 8px 0 12px; }
    .kt-empty { margin: 16px 0; color: var(--muted); }
    .kt-module + .kt-module { border-top: 1px solid var(--line); }
    .kt-head > span { font-size: 17px; font-weight: 800; }
    .kt-head small { font-weight: 400; }
    .kt-panel h3 { margin: 10px 0 2px; color: var(--muted); font-size: 13px; font-weight: 700; }
    .kt-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 44px; padding: 8px 0; cursor: pointer; }
    .kt-row:has(:disabled) { opacity: .5; cursor: default; }
    .kt-fields:not(:has(:enabled)) h3 { opacity: .5; }
    .kt-row small { display: block; color: var(--muted); font-size: 13px; }
    .kt-row input[type="text"], .kt-row select { flex: none; width: 230px; padding: 8px 10px; border: 1px solid var(--line);
      border-radius: 6px; background: var(--bg); outline: none; }
    .kt-row input[type="text"]:focus, .kt-row select:focus { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .kt-switch { appearance: none; flex: none; position: relative; width: 44px; height: 24px; margin: 0; border-radius: 12px;
      background: var(--line); cursor: pointer; transition: background-color .2s; }
    .kt-switch::before { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%;
      background: #fff; transition: transform .2s; }
    .kt-switch:checked { background: var(--accent); }
    .kt-switch:checked::before { transform: translateX(20px); }
    .kt-panel button, .kt-link { border: 0; background: none; cursor: pointer; text-decoration: none; }
    .kt-link { color: var(--muted) !important; font-size: 14px; }
    .kt-link:hover { text-decoration: underline; }
    .kt-panel footer .kt-reset { padding: 0; color: #f4212e !important; font-size: 13px; }
    .kt-panel :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    /* round icon button, the cross drawn in css: no svg markup */
    .kt-panel .kt-x { position: relative; flex: none; width: 36px; height: 36px; border-radius: 50%; transition: background-color .2s; }
    .kt-panel .kt-x:hover { background: color-mix(in srgb, var(--fg) 10%, transparent); }
    .kt-x::before, .kt-x::after { content: ""; position: absolute; top: 17px; left: 9px; width: 18px; height: 2px; border-radius: 1px;
      background: var(--fg); transform: rotate(45deg); }
    .kt-x::after { transform: rotate(-45deg); }
    /* small screens: fill the screen, stack text fields and selects under their label */
    @media (max-width: 600px) {
      .kt-overlay { place-items: stretch; }
      .kt-panel { width: 100vw; max-height: none; height: 100vh; height: 100dvh; border-radius: 0; }
      .kt-row:has(input[type="text"], select) { flex-direction: column; align-items: stretch; gap: 8px; }
      .kt-row input[type="text"], .kt-row select { width: 100%; }
    }
    @media (prefers-reduced-motion: reduce) { .kt-panel *, .kt-panel *::before { transition: none !important; } }
  `;

  // ── player: keeps kick's player where it was ───────────────────────────────
  // kick re-renders the player whenever its layout crosses the 1024px breakpoint (resizing or snapping the window,
  // opening devtools) and reloads the stream: a vod starts again from 0, a live stream drops to a low quality for a
  // moment (docs/research.md). kick keeps the quality only per tab (sessionStorage `stream_quality`).
  // kick doesn't resume vods (logged out, 2026-12-11); a link with ?t=<seconds> is its own way to start somewhere.
  // volume, mute, theatre (t), fullscreen (f) and seeking (arrows) are kick's own and left alone; the mouse wheel over
  // the volume control is the volume module's.
  // the reload comes from kick's two layouts: desktop and phone, switched at 64rem (1024px) by matchMedia and by the same
  // breakpoint in its css. each layout builds its own player, and the phone one hides clip, theatre and quality behind a
  // tap. desktopLayout moves that breakpoint down to 40rem (640px), so a half-snapped window keeps the desktop page.
  defineModule({
    id: 'player',
    sites: ['kick'],
    name: 'player',
    hint: 'fixes for kick\'s video player',
    defaults: { desktopLayout: true, keepPosition: true, resume: true, quality: true },
    fields: [
      ['playback', [
        ['desktopLayout', 'keep the desktop layout in small windows', 'switch', 'down to 640px: no reload and all player buttons when the window gets narrow; applies after reloading kick'],
        ['keepPosition', 'keep the position when the layout changes', 'switch', 'kick restarts a vod from the beginning when a resize reloads the player'],
        ['resume', 'continue vods where you stopped', 'switch', 'also after closing the tab; a link with ?t= wins'],
        ['quality', 'remember the quality in new tabs', 'switch', 'kick forgets it in every new tab'],
      ]],
    ],
    // scrollVolume and volumeStep moved to the volume module in 0.5.0 (its load() takes them over)
    load(settings) { delete settings.scrollVolume; delete settings.volumeStep; },
    start(settings) {
      // every setting but desktopLayout is read when it is needed, so saving the panel applies it without a reload
      const layout = settings.desktopLayout;
      if (layout) keepDesktopLayout();

      const QUALITY = 'stream_quality';
      let quality = GM_getValue('player:quality', null);
      // before kick's player starts (document-start): a new tab gets the last quality picked in any tab
      if (settings.quality && quality !== null && sessionStorage.getItem(QUALITY) === null) sessionStorage.setItem(QUALITY, quality);
      // only a change in this tab is a pick: a reloaded tab still holds its old quality, which must not undo a newer pick
      let seen = sessionStorage.getItem(QUALITY);
      const rememberQuality = () => {
        const current = sessionStorage.getItem(QUALITY);
        if (!settings.quality || current === null || current === seen) return;
        seen = quality = current;
        GM_setValue('player:quality', quality);
      };
      unsafeWindow.addEventListener('pagehide', rememberQuality);

      // where the player was before kick reloaded it; restored once the reloaded stream has its metadata
      let last = null;
      let pending = null;
      let holdPause = 0;
      let video = null;
      const hooked = new WeakSet();

      // vod positions, saved per vod id: { id: [seconds, saved at] }; the oldest go past KEEP
      const KEEP = 200;
      let vod = null; // id of the vod on this page; kept, because onRoute runs once the url already shows the next page
      let resumed = false; // this page's vod was resumed, or had nothing to resume
      let saved = 0;
      let restarted = false; // kick reloaded the stream: its start isn't the user going back to the start
      let key = null; // what this page plays: the vod id, or the path
      let stale = null; // kick keeps its <video> between pages: until it reloads, it still holds what page `stale.key` played
      const isStale = (v) => stale?.video === v;
      const isAd = (v) => /\/ads\//.test(v.currentSrc);
      // a late event of a <video> from the page before must not take this page's resume
      const current = (v) => v === video && v.isConnected;
      const savePosition = (v, now) => {
        if (!settings.resume || !resumed || !vod || pending || !current(v) || isStale(v) || isAd(v) || v.readyState < 1) return;
        if (v.currentTime >= 30) restarted = false;
        if (restarted || (!now && Date.now() - saved < 5000)) return;
        saved = Date.now();
        const positions = GM_getValue('player:positions', {});
        // the start and the end aren't worth resuming; a vod of a stream still running keeps growing, so its end moves
        if (v.currentTime < 30 || v.duration - v.currentTime < 60) delete positions[vod];
        else positions[vod] = [Math.floor(v.currentTime), Date.now()];
        const ids = Object.keys(positions);
        if (ids.length > KEEP) ids.sort((a, b) => positions[a][1] - positions[b][1]).slice(0, ids.length - KEEP).forEach((id) => delete positions[id]);
        GM_setValue('player:positions', positions);
      };
      const resume = (v) => {
        if (resumed || pending || !vod || !current(v) || isStale(v)) return;
        if (!settings.resume || new URLSearchParams(location.search).has('t')) { resumed = true; return; }
        const position = GM_getValue('player:positions', {})[vod];
        if (!position) { resumed = true; return; }
        // a preroll ad plays in the same <video> first; the vod comes with the next metadata
        if (isAd(v) || !(v.duration > position[0] + 10)) return;
        resumed = true;
        if (Math.abs(v.currentTime - position[0]) > 10) v.currentTime = position[0];
      };
      const remember = (v) => {
        // only the page's current <video>: a removed one keeps playing for a moment, then the browser pauses it
        if (v !== video || !v.isConnected || isStale(v) || pending || v.readyState < 2 || v.currentTime < 1 || v.ended) return;
        last = { path: location.pathname, video: v, time: v.currentTime, duration: v.duration, paused: v.paused, rate: v.playbackRate };
      };
      const reloaded = () => {
        // same page, not just played to the end (then kick may start it over on purpose)
        if (!settings.keepPosition || !last || last.path !== location.pathname || last.duration - last.time < 5) return;
        pending = last;
      };
      const restore = (v) => {
        if (!pending) return;
        const before = pending;
        pending = null;
        if (page().type === 'vod' && Math.abs(v.currentTime - before.time) > 1) v.currentTime = before.time;
        if (v.playbackRate !== before.rate) v.playbackRate = before.rate;
        if (before.paused) {
          // kick plays the reloaded stream, sometimes more than once; a play by the user starts with a click or a key
          holdPause = Date.now() + 10000;
          v.pause();
        }
      };
      const hook = (v) => {
        hooked.add(v);
        v.addEventListener('timeupdate', () => { remember(v); rememberQuality(); savePosition(v); });
        v.addEventListener('pause', () => { remember(v); savePosition(v, true); });
        v.addEventListener('seeked', () => remember(v));
        v.addEventListener('emptied', () => {
          if (isStale(v)) { stale = null; return; }
          if (v === video) restarted = true;
          reloaded();
        });
        // after kick's own start-up code, which plays from 0
        v.addEventListener('loadedmetadata', () => setTimeout(() => { restore(v); resume(v); }));
        v.addEventListener('play', () => { if (Date.now() < holdPause) v.pause(); });
      };
      for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, (e) => { if (e.isTrusted) holdPause = 0; }, true);
      unsafeWindow.addEventListener('pagehide', () => { if (video) savePosition(video, true); });
      onRoute(() => {
        // leaving a vod by a link: its position is saved before the next page starts
        if (video) savePosition(video, true);
        const p = page();
        vod = p.type === 'vod' ? p.id : null;
        if (!stale && video?.readyState >= 1) stale = { video, key };
        key = vod || location.pathname;
        if (stale?.key === key) stale = null; // back on the page it was playing
        last = null; pending = null; holdPause = 0; video = null; resumed = false; saved = 0; restarted = false;
      });
      observe(() => {
        const v = $('video');
        if (!v || v === video) return;
        // kick swapped the whole <video>: the old one is gone, the new one starts at 0
        if (last && last.video === video && !video?.isConnected) { restarted = true; reloaded(); }
        video = v;
        if (!hooked.has(v)) hook(v);
        if (v.readyState >= 1) setTimeout(() => { restore(v); resume(v); });
      });

      return { refresh() { if (settings.desktopLayout !== layout) toast('reload kick to switch the layout'); } };
    },
  });

  // kick's desktop/phone breakpoint, in its js and its css, moved from 64rem down to 40rem. runs before kick's own code.
  // js: kick asks matchMedia('(min-width: 64rem)') (and 'not all and …'), so it gets the 40rem answer and its change events.
  // css: kick's stylesheets come from assets.kick.com without cors headers, so the page can't read their rules; they are
  // fetched with GM_xmlhttpRequest, and only the 64rem @media blocks are copied, with 40rem and inside the same @layer, into
  // one <style> after kick's sheets. copies are cached per stylesheet url; the urls change with every kick deploy.
  // state: kick also keeps 'mobile|tablet|desktop' from a ResizeObserver and its breakPoints object (desktop: 1024), read
  // by useIsMobile (the chat footer, for one). its bundles register through globalThis.TURBOPACK, so every module factory
  // gets a look at its exports, and that object gets desktop: 640.
  // controls: the desktop bar needs ~530px; next to chat the player gets narrower than that below ~950px, so a narrow
  // player gets smaller buttons without the uptime clock and the clip label, and a very narrow one a dot for LIVE.
  function keepDesktopLayout() {
    const DESKTOP = /\(min-width:\s*64rem\)/g;
    const LOW = '(min-width: 40rem)';
    const CACHE = 'player:layoutCss';
    const KEEP = 60;
    const matchMedia = unsafeWindow.matchMedia;
    unsafeWindow.matchMedia = function (query) { return matchMedia.call(this, String(query).replace(DESKTOP, LOW)); };
    lowerBreakPoints();

    const isDesktop = (media) => media.replace(DESKTOP, '') !== media;
    // the rules on the way to a 64rem @media block, so the copy keeps kick's layers and conditions
    const copy = (rules) => {
      let out = '';
      for (const rule of rules) {
        if (rule instanceof CSSMediaRule && isDesktop(rule.media.mediaText)) {
          out += `@media ${rule.media.mediaText.replace(DESKTOP, LOW)}{${[...rule.cssRules].map((r) => r.cssText).join('')}}`;
          continue;
        }
        const inner = rule.cssRules ? copy(rule.cssRules) : '';
        if (!inner) continue;
        if (rule instanceof CSSLayerBlockRule && rule.name) out += `@layer ${rule.name}{${inner}}`;
        else if (rule instanceof CSSMediaRule) out += `@media ${rule.media.mediaText}{${inner}}`;
        else if (rule instanceof CSSSupportsRule) out += `@supports ${rule.conditionText}{${inner}}`;
        else if (rule instanceof CSSStyleRule) out += `${rule.selectorText}{${inner}}`;
      }
      return out;
    };

    const cache = GM_getValue(CACHE, {}); // { url: [css, used at] }
    const copies = {};
    const asked = new Set();
    const style = document.createElement('style');
    style.id = 'kt-player-layout';
    const sheets = () => [...document.querySelectorAll('link[rel="stylesheet"][href^="https://assets.kick.com/"]')];
    const render = () => {
      const css = sheets().map((link) => copies[link.href]).filter(Boolean).join('\n');
      if (style.textContent !== css) style.textContent = css;
      // after kick's sheets, also the ones next.js adds later: same layer, later wins, like kick's own order
      const parent = document.head || document.documentElement;
      if (parent && parent.lastElementChild !== style) parent.append(style);
    };
    const save = (url, css) => {
      cache[url] = [css, Date.now()];
      const urls = Object.keys(cache);
      if (urls.length > KEEP) urls.sort((a, b) => cache[a][1] - cache[b][1]).slice(0, urls.length - KEEP).forEach((u) => delete cache[u]);
      GM_setValue(CACHE, cache);
    };
    const load = (url) => {
      if (asked.has(url)) return;
      asked.add(url);
      if (cache[url]) { copies[url] = cache[url][0]; return; }
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        onload: (r) => {
          if (r.status !== 200) return console.error(LOG, 'desktop layout: no stylesheet', r.status, url);
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(r.responseText);
          copies[url] = copy(sheet.cssRules);
          save(url, copies[url]);
          render();
        },
        onerror: () => console.error(LOG, 'desktop layout: no stylesheet', url),
      });
    };
    observe(() => {
      if (!document.documentElement) return;
      for (const link of sheets()) load(link.href);
      render();
    });
    compactControls();
  }

  // the bar: a left group (play, mute, clock, LIVE) and a right one (pip, clip, captions, theatre, fullscreen, quality)
  const NARROW = 560;
  const TINY = 340;
  function compactControls() {
    const bar = (level) => {
      const player = `#injected-channel-player[data-kt-player-narrow${level ? `="${level}"` : ''}]`;
      const right = `${player} div:has(> [data-testid="video-player-pip"])`;
      const left = `${player} div:has(+ div > [data-testid="video-player-pip"])`;
      return { left, right, buttons: `${left} > button, ${left} > div > button, ${right} > button` };
    };
    const narrow = bar();
    const tiny = bar('tiny');
    GM_addStyle(`
      ${narrow.left}, ${narrow.right} { gap: 0 !important; }
      ${narrow.buttons} { min-width: 0 !important; width: 34px !important; padding-inline: 0 !important; }
      ${narrow.left} > span, ${narrow.right} > [data-testid="video-player-clip"] span { display: none !important; }
      ${tiny.buttons} { width: 28px !important; }
      ${tiny.left} > button:has(> svg) > span { display: none !important; }
    `);
    const sizes = new ResizeObserver((entries) => {
      for (const { target, contentRect: { width } } of entries) {
        const level = width >= NARROW || !width ? null : width < TINY ? 'tiny' : 'narrow';
        if (level) target.setAttribute('data-kt-player-narrow', level);
        else target.removeAttribute('data-kt-player-narrow');
      }
    });
    let watched;
    observe(() => {
      const player = $('player');
      if (player && player !== watched) { if (watched) sizes.unobserve(watched); sizes.observe((watched = player)); }
    });
  }

  // breakPoints is a plain object in a turbopack module, read on every resize, so changing it in place moves kick's
  // viewport state too (onExports in the core).
  function lowerBreakPoints() {
    onExports((exp) => {
      const points = exp.has('breakPoints') && exp.get('breakPoints');
      if (points && points.desktop === 1024) points.desktop = 640;
    });
  }

  // ── volume: the mouse wheel over the player's volume control ───────────────
  // shared by both sites: up raises, down lowers by the step, clamped to 0–100 %, and the page doesn't scroll, only while
  // the mouse is over the control (youtube-style: the rest of the player and the page scroll as usual). the event stops
  // there, so a whole-player wheel volume (7tv on twitch) doesn't change it a second time.
  // each site's adapter finds its slider under the mouse and sets the volume through that slider, the way a click or a
  // drag would: then the slider, the player and the site's saved volume agree and a muted player unmutes. setting
  // video.volume directly leaves the site's slider and saved volume behind.
  const VOLUME = {
    // kick: a radix slider (role=slider, aria-valuenow 0–100, 0 while muted) next to the mute button; a pointer press on its
    // track sets the volume and kick's volume cookie. over the mute button and the slider.
    kick: {
      where: 'kick\'s mute button and volume slider',
      find(target) {
        const slider = $('volumeSlider');
        const area = $('muteButton')?.parentElement;
        return slider && area?.contains(slider) && area.contains(target) ? slider : null;
      },
      get: (slider) => Number(slider.getAttribute('aria-valuenow')),
      set(slider, volume) {
        const track = slider.parentElement.parentElement;
        const box = track.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
          clientX: box.left + box.width * volume / 100, clientY: box.top + box.height / 2, button: 0 };
        track.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1 }));
        track.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 }));
      },
    },
    // twitch: an <input type=range> (0–1, step 0.01, aria-valuenow 0–100, 0 while muted) in react; the native value setter
    // and an input event are what a drag does: player, slider and localStorage `volume` follow (checked live 2026-12-17).
    // only over the slider itself, not the mute button.
    twitch: {
      where: 'twitch\'s volume slider',
      find(target) {
        const slider = $('twitchVolumeSlider');
        return slider && slider.parentElement.contains(target) ? slider : null;
      },
      get: (slider) => Number(slider.getAttribute('aria-valuenow')),
      set(slider, volume) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(volume / 100));
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
      },
    },
  };

  defineModule({
    id: 'volume',
    sites: ['kick', 'twitch'],
    name: 'scroll volume',
    hint: `the mouse wheel over ${VOLUME[SITE].where} changes the volume`,
    defaults: { step: '5' },
    fields: [
      ['controls', [
        ['step', 'volume step per scroll', [['1', '1%'], ['2', '2%'], ['3', '3%'], ['4', '4%'], ['5', '5%'], ['10', '10%']]],
      ]],
    ],
    // up to 0.4.x the player module had these as scrollVolume and volumeStep: taken over once
    load(settings) {
      const old = GM_getValue('player', {});
      if (GM_getValue('volume', null) !== null || !('scrollVolume' in old || 'volumeStep' in old)) return;
      if (old.volumeStep) settings.step = old.volumeStep;
      GM_setValue('volume', { ...settings });
      if (old.scrollVolume === false && !('volume' in enabled)) {
        enabled.volume = false;
        GM_setValue('modules', { ...enabled });
      }
    },
    start(settings) {
      const site = VOLUME[SITE];
      // a mouse notch (about 100 px) is one step; a touchpad sends many small events, which add up to one step per notch
      const NOTCH = 100;
      let rest = 0;
      document.addEventListener('wheel', (e) => {
        if (e.deltaY === 0) return;
        const slider = site.find(e.target);
        if (!slider) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const px = e.deltaMode ? e.deltaY * NOTCH : e.deltaY; // lines or pages: a mouse
        if (Math.abs(px) < NOTCH / 2) {
          if (rest * px < 0) rest = 0;
          rest += px;
          if (Math.abs(rest) < NOTCH) return;
        }
        rest = 0;
        const step = (Number(settings.step) || 5) * (px < 0 ? 1 : -1);
        const now = site.get(slider);
        const volume = Math.min(100, Math.max(0, now + step));
        if (volume !== now) site.set(slider, volume);
      }, { passive: false, capture: true });
      // the step is read on every wheel
      return { refresh() {} };
    },
  });

  // ── background: keeps the picked quality while the tab is hidden ───────────
  // kick and twitch run the same player (amazon ivs). 60 seconds after its tab is hidden (another tab in front, the window
  // minimised or covered, also while picture-in-picture shows it) the player drops to 480p (kick) or 360p (twitch), whatever
  // quality was picked, and goes back once the tab is seen again (docs/research.md). amazon ships that switched off, both
  // sites switch it on with `features.optimizeBackgroundPlayback` in the config the page posts to the player's worker.
  // only that flag is changed on its way to the worker. the page still knows that it is hidden, so what the sites count
  // and pause in hidden tabs stays as it is.
  defineModule({
    id: 'background',
    sites: ['kick', 'twitch'],
    name: 'background quality',
    hint: `keeps the quality when the tab is hidden, also for picture-in-picture: ${SITE} lowers it after a minute. uses more data`,
    off: true,
    defaults: {},
    fields: [],
    start() {
      const keep = (config) => {
        const features = config?.features;
        if (!features?.optimizeBackgroundPlayback?.enabled) return config;
        // a copy: the page keeps its own config object
        return { ...config, features: { ...features, optimizeBackgroundPlayback: { ...features.optimizeBackgroundPlayback, enabled: false } } };
      };
      const worker = unsafeWindow.Worker.prototype;
      const post = worker.postMessage;
      // the player's calls are { id, funcName, args }; the config is an argument of `create` and `updatePlayerConfiguration`
      worker.postMessage = function (message, ...rest) {
        if (message && typeof message.funcName === 'string' && Array.isArray(message.args)) {
          const args = message.args.map(keep);
          if (args.some((arg, i) => arg !== message.args[i])) message = { ...message, args };
        }
        return post.call(this, message, ...rest);
      };
    },
  });

  // ── sidebar: keeps kick's sidebar open or closed ───────────────────────────
  // kick resets its left sidebar whenever the window crosses one of its breakpoints: open from 1280px, closed below,
  // whatever you picked, because an effect calls updateSidebar(<default for the width>, false) on every breakpoint
  // change. it also forgets your pick on reload. kick's sidebar store is a turbopack module (exports useStore and
  // useSidebarContext): its useStore is wrapped so that those resets get the state you last picked with kick's own
  // button (toggleSidebar), saved in `sidebar:state`. only on kick's desktop page; the phone layout has no sidebar.
  defineModule({
    id: 'sidebar',
    sites: ['kick'],
    name: 'sidebar',
    hint: 'keeps kick\'s sidebar open or closed as you left it, also when the window is resized or kick is reloaded',
    defaults: {},
    fields: [],
    start() { keepSidebar(); },
  });

  function keepSidebar() {
    const KEY = 'sidebar:state';
    // the player's desktopLayout moves this query to 40rem, so it follows whichever layout kick shows
    const desktop = () => unsafeWindow.matchMedia('(min-width: 64rem)').matches;
    let saved = GM_getValue(KEY, null);
    let current = null;
    const made = new WeakMap();
    const once = (fn, make) => { if (!made.has(fn)) made.set(fn, make(fn)); return made.get(fn); };
    // stable replacements, so kick's effects don't run again for a new function
    const update = (fn) => function (state, animate) {
      if (animate === false && saved && desktop()) state = saved;
      return fn.apply(this, [state, ...[...arguments].slice(1)]);
    };
    const toggle = (fn) => function () {
      if (desktop() && (current === 'open' || current === 'closed')) {
        saved = current === 'open' ? 'closed' : 'open';
        GM_setValue(KEY, saved);
      }
      return fn.apply(this, arguments);
    };
    onExports((exp) => {
      if (!exp.has('useSidebarContext') || !exp.has('useStore')) return;
      exp.wrap('useStore', (useStore) => typeof useStore !== 'function' ? useStore : function (selector, ...rest) {
        return useStore.call(this, (state) => {
          current = state?.state ?? current;
          const value = typeof selector === 'function' ? selector(state) : state;
          if (value && value === state?.updateSidebar) return once(value, update);
          if (value && value === state?.toggleSidebar) return once(value, toggle);
          return value;
        }, ...rest);
      });
    });
  }

  // ── start ────────────────────────────────────────────────────────────────
  GM_addStyle(CORE_CSS);
  GM_registerMenuCommand('settings', openSettings);
  startModules();
})();
