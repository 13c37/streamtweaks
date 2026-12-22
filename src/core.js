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
