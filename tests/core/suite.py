"""Core checks for streamtweaks: settings panel, module switches, storage, routes, dom observer, page detection.

Runs the test build (core + tests/core/module.js) in headless Chromium on tests/fixtures/kick.html, served for every
https://kick.com/... url. The userscript manager's GM_* functions are stand-ins backed by localStorage; no kick traffic.

    node build.js --test
    python tests/core/suite.py                       # tests tests/.build/streamtweaks.test.user.js
    python tests/core/suite.py path/to/other.user.js
"""
import asyncio, contextlib, io, json, os, sys, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

BASE = Path(__file__).resolve().parent
ROOT = BASE.parent.parent
SCRIPT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / 'tests' / '.build' / 'streamtweaks.test.user.js'
FIXTURE = (ROOT / 'tests' / 'fixtures' / 'kick.html').read_text(encoding='utf-8')
CSS = (ROOT / 'tests' / 'fixtures' / 'kick.css').read_text(encoding='utf-8')
R = []

def check(name, ok, info=''):
    R.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (('  [' + str(info) + ']') if info != '' else ''), flush=True)

# runs before the userscript, at document start: stand-ins for the userscript manager
SHIMS = r"""(() => {
  const Q = new URLSearchParams(location.search);
  for (const key of ['test', 'modules', 'live']) {
    if (Q.get(key) && localStorage.getItem('gm:' + key) === null) localStorage.setItem('gm:' + key, Q.get(key));
  }
  window.__menu = []; window.__opened = 0; window.__errors = [];
  window.GM_info = { script: { version: 'TEST' } };
  window.unsafeWindow = window;
  window.GM_getValue = (k, d) => { const v = localStorage.getItem('gm:' + k); return v === null ? d : JSON.parse(v); };
  window.GM_setValue = (k, v) => localStorage.setItem('gm:' + k, JSON.stringify(v));
  window.GM_registerMenuCommand = (name, fn) => window.__menu.push({ name, fn });
  // like the userscript manager: no cors. on real kick (canary) through playwright's __gmFetch, else a page fetch
  window.__gmRequests = [];
  window.GM_xmlhttpRequest = (o) => {
    window.__gmRequests.push(o.url);
    (window.__gmFetch ? window.__gmFetch(o.url) : fetch(o.url).then((r) => r.text().then((text) => ({ status: r.status, text }))))
      .then((r) => o.onload?.({ status: r.status, responseText: r.text }), (e) => o.onerror?.(e));
  };
  window.GM_addStyle = (css) => {
    const s = document.createElement('style');
    s.textContent = css;
    const add = () => (document.head || document.documentElement).append(s);
    document.documentElement ? add() : document.addEventListener('DOMContentLoaded', add);
  };
  const error = console.error;
  console.error = (...args) => { window.__errors.push(args.map(String).join(' ')); error(...args); };
  document.addEventListener('13c37:settings-open', () => window.__opened++);
})();"""

def q(**kw): return '?' + '&'.join(f'{k}={urllib.parse.quote(json.dumps(v))}' for k, v in kw.items())

async def setup(p, path='/xqc', copies=1, script=None):
    b = await p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
    ctx = await b.new_context(viewport={'width': 1280, 'height': 900})
    st = {'errs': []}
    async def kick(r): await r.fulfill(body=FIXTURE, content_type='text/html')
    await ctx.route('https://kick.com/**', kick)
    await ctx.route('https://assets.kick.com/**', lambda r: r.fulfill(body=CSS, content_type='text/css', headers={'access-control-allow-origin': '*'}))
    await ctx.add_init_script(SHIMS)
    for _ in range(copies):
        await ctx.add_init_script(path=script or SCRIPT)
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: st['errs'].append(str(e)))
    await goto(pg, 'https://kick.com' + path)
    return b, pg, st

async def goto(pg, url):
    await pg.goto(url)
    await pg.wait_for_function('window.__ready === true')
    await pg.wait_for_timeout(100)

async def ev(pg, js, arg=None): return await pg.evaluate(js, arg)
async def gm(pg, key): return await ev(pg, f"() => JSON.parse(localStorage.getItem('gm:{key}'))")
async def toast(pg): return await ev(pg, "() => document.querySelector('.kt-toast')?.textContent ?? null")

async def open_panel(pg):
    await ev(pg, "() => window.__menu.find(m => m.name === 'settings').fn()")
    await pg.wait_for_selector('.kt-panel')

def field(key): return f'.kt-panel [data-key="{key}"]'

async def main():
    async with async_playwright() as p:
        # ── start, menu, modules ───────────────────────────────────────────────
        b, pg, st = await setup(p)
        kt = await ev(pg, '() => ({ started: window.__kt.started, menu: window.__menu.map(m => m.name) })')
        check('menu has settings', kt['menu'] == ['settings'], kt['menu'])
        check('test module started once with its defaults', kt['started'] == [{'on': True, 'text': 'abc', 'pick': 'a', 'dep': False}], kt['started'])
        errors = await ev(pg, '() => window.__errors')
        check('a module that throws is logged and the others still start',
              any('broken failed to start' in e for e in errors) and await ev(pg, '() => window.__kt.level') == 'low', errors)
        check('loaded flag set', await ev(pg, '() => window.kicktweaksLoaded === true'))

        # ── page detection ─────────────────────────────────────────────────────
        pages = await ev(pg, """() => Object.fromEntries(['/', '/xqc', '/XQC', '/xqc/videos/abc-123', '/xqc/clips/clip_01',
            '/browse', '/category/slots', '/following', '/xqc/about', '/dashboard/stream'].map(u => [u, window.__kt.page(u)]))""")
        check('page: home', pages['/'] == {'type': 'home'}, pages['/'])
        check('page: channel, slug lowercased', pages['/xqc'] == {'type': 'channel', 'slug': 'xqc'} and pages['/XQC']['slug'] == 'xqc', pages['/XQC'])
        check('page: vod', pages['/xqc/videos/abc-123'] == {'type': 'vod', 'slug': 'xqc', 'id': 'abc-123'}, pages['/xqc/videos/abc-123'])
        check('page: clip', pages['/xqc/clips/clip_01'] == {'type': 'clip', 'slug': 'xqc', 'id': 'clip_01'})
        check('page: kick pages are not channels', all(pages[u]['type'] == 'other' for u in ['/browse', '/category/slots', '/following', '/dashboard/stream']),
              {u: pages[u] for u in ['/browse', '/category/slots', '/following', '/dashboard/stream']})
        check('page: unknown channel subpage', pages['/xqc/about'] == {'type': 'other', 'slug': 'xqc'})

        # ── routes ─────────────────────────────────────────────────────────────
        routes = lambda: ev(pg, '() => window.__kt.routes.map(r => r.type + ":" + (r.slug || "") + ":" + (r.id || ""))')
        check('onRoute: called at start', await routes() == ['channel:xqc:'], await routes())
        await pg.click('[data-testid="vods-card"]')
        await pg.wait_for_timeout(50)
        check('onRoute: pushState (link click)', (await routes())[-1] == 'vod:xqc:abc-123', await routes())
        await ev(pg, "() => history.replaceState({}, '', '/trainwreckstv')")
        check('onRoute: replaceState', (await routes())[-1] == 'channel:trainwreckstv:', await routes())
        n = len(await routes())
        await ev(pg, "() => history.pushState({}, '', '/trainwreckstv?t=1#x')")
        check('onRoute: same path (query, hash) is no route change', len(await routes()) == n, await routes())
        await pg.go_back()
        await pg.wait_for_timeout(100)
        await pg.go_back()
        await pg.wait_for_timeout(100)
        check('onRoute: back button (popstate)', (await routes())[-1] == 'channel:xqc:', await routes())
        await ev(pg, "() => window.__go('/')")
        check('onRoute: home', (await routes())[-1] == 'home::', await routes())

        # ── dom observer ───────────────────────────────────────────────────────
        # the route change above may still have a frame queued; let it run before counting
        await ev(pg, '() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))')
        before = await ev(pg, '() => window.__kt.dom')
        await ev(pg, """() => { for (let i = 0; i < 50; i++) document.body.append(document.createElement('i')); }""")
        await pg.wait_for_timeout(100)
        after = await ev(pg, '() => window.__kt.dom')
        check('observe: called after dom changes, once per frame', after == before + 1, (before, after))

        # ── kick's selectors match the kick fixture (keeps SEL and the fixture in step; twitch's: tests/volume) ─────
        missing = await ev(pg, """async () => {
          const out = [];
          for (const path of ['/', '/xqc', '/xqc/videos/abc-123']) {
            window.__go(path);
            const type = window.__kt.page().type;
            for (const [key, { css, on, site = 'kick' }] of Object.entries(window.__kt.SEL)) {
              if (site === 'kick' && on.includes(type) && !document.querySelector(css)) out.push(type + ': ' + key);
            }
          }
          return out;
        }""")
        check('every SEL entry matches the fixture on its pages', not missing, missing)
        check('no page errors', not st['errs'], st['errs'])
        await b.close()

        # ── settings panel ─────────────────────────────────────────────────────
        b, pg, st = await setup(p)
        await open_panel(pg)
        check('panel: event announced', await ev(pg, '() => window.__opened') == 1)
        check('panel: dark on kick\'s dark page', await ev(pg, "() => document.querySelector('.kt-panel').classList.contains('kt-dark')"))
        heads = await ev(pg, "() => [...document.querySelectorAll('.kt-head > span')].map(s => s.firstChild.textContent)")
        check('panel: one section per module, in order', heads == ['test tweak', 'broken tweak', 'opt-in tweak', 'live tweak'], heads)
        vals = await ev(pg, """() => Object.fromEntries([...document.querySelectorAll('.kt-panel [data-key]')]
            .map(i => [i.dataset.key, i.type === 'checkbox' ? i.checked : i.value]))""")
        check('panel: shows defaults', vals == {'test': True, 'test.on': True, 'test.text': 'abc', 'test.pick': 'a', 'test.dep': False,
                                                 'broken': True, 'optin': False, 'live': True, 'live.level': 'low'}, vals)
        await pg.click(field('test.on'))
        check('panel: sync disables dependent fields', await pg.is_disabled(field('test.dep')))
        await pg.click(field('test.on'))
        await pg.fill(field('test.text'), '  hello  ')
        await pg.select_option(field('test.pick'), 'b')
        await pg.select_option(field('live.level'), 'high')
        check('panel: saves as you change it, no save button', await gm(pg, 'test') == {'on': True, 'text': 'hello', 'pick': 'b', 'dep': False}
              and not await pg.query_selector('.kt-primary'), await gm(pg, 'test'))
        check('panel: a module with refresh applies at once', await ev(pg, '() => window.__kt.level') == 'high')
        await pg.keyboard.press('Escape')
        check('panel: saved and cleaned', await gm(pg, 'test') == {'on': True, 'text': 'hello', 'pick': 'b', 'dep': False}, await gm(pg, 'test'))
        check('panel: a module without refresh asks for a reload', await toast(pg) == 'Reload kick to apply the changes', await toast(pg))

        await open_panel(pg)
        await pg.click(field('test'))
        check('panel: module switched off greys out its fields', await pg.is_disabled(field('test.text')))
        await pg.keyboard.press('Escape')
        check('panel: switching a module asks for a reload', await toast(pg) == 'Reload kick to switch tweaks on or off', await toast(pg))
        check('panel: switch stored', await gm(pg, 'modules') == {'test': False, 'broken': True, 'optin': False, 'live': True}, await gm(pg, 'modules'))
        await goto(pg, 'https://kick.com/xqc')
        check('switched off: does not start after a reload', await ev(pg, '() => window.__kt.started') == [])
        off = await ev(pg, '() => window.__kt.optin')
        await open_panel(pg)
        await pg.click(field('optin'))
        await pg.keyboard.press('Escape')
        await goto(pg, 'https://kick.com/xqc')
        check('a module with off: true starts only once it is switched on', not off and await ev(pg, '() => window.__kt.optin') is True, off)

        await open_panel(pg)
        await pg.click('.kt-reset')
        first = await ev(pg, "() => [document.querySelector('.kt-reset').textContent, document.querySelector('[data-key=test]').checked]")
        check('panel: reset asks once more first', first == ['click again to reset', False], first)
        await pg.click('.kt-reset')
        reset = await ev(pg, "() => [document.querySelector('[data-key=test]').checked, document.querySelector('[data-key=\"test.text\"]').value]")
        check('panel: second click resets to defaults', reset == [True, 'abc'], reset)
        check('panel: reset switches a module with off: true off again', (await gm(pg, 'modules'))['optin'] is False, await gm(pg, 'modules'))
        check('panel: reset is saved at once', (await gm(pg, 'modules'))['test'] is True and (await gm(pg, 'test'))['text'] == 'abc', await gm(pg, 'test'))
        await pg.keyboard.press('Escape')
        check('panel: esc closes it', not await pg.query_selector('.kt-overlay'))
        check('panel: switching back on asks for a reload', await toast(pg) == 'Reload kick to switch tweaks on or off', await toast(pg))

        await open_panel(pg)
        await ev(pg, "() => document.dispatchEvent(new CustomEvent('13c37:settings-open'))")
        check('panel: closes when another 13c37 panel opens', not await pg.query_selector('.kt-overlay'))
        await open_panel(pg)
        await pg.click('.kt-overlay', position={'x': 5, 'y': 5})
        check('panel: click outside closes it', not await pg.query_selector('.kt-overlay'))
        await open_panel(pg)
        await open_panel(pg)
        check('panel: opening twice gives one panel', await ev(pg, "() => document.querySelectorAll('.kt-overlay').length") == 1)
        got = await ev(pg, "() => { const o = document.querySelector('.kt-overlay'); const t = o.querySelector('header h2 a'); const by = o.querySelector('footer .kt-by'); const r = o.querySelector('.kt-reset');"
                           " return [t.textContent, t.href, by.textContent, by.querySelector('a').href, getComputedStyle(r).color]; }")
        check('panel: title links the repo, footer says maintained by 13c37, reset is red',
              got == ['streamtweaks', 'https://github.com/13c37/streamtweaks', 'maintained by 13c37', 'https://github.com/13c37', 'rgb(244, 33, 46)'], got)
        got = await ev(pg, "() => { const p = document.querySelector('.kt-panel'); return [p.getAttribute('role'), p.getAttribute('aria-modal'), document.getElementById(p.getAttribute('aria-labelledby'))?.textContent.startsWith('streamtweaks'), document.activeElement === p]; }")
        check('panel: modal dialog labelled by its title, focus moves into it', got == ['dialog', 'true', True, True], got)
        for _ in range(40): await pg.keyboard.press('Tab')
        check('panel: tab stays inside', await ev(pg, "() => !!document.activeElement.closest('.kt-panel')"))
        await ev(pg, "() => document.documentElement.classList.add('light')")
        await pg.wait_for_timeout(50)
        check('panel: follows kick switching to light', not await ev(pg, "() => document.querySelector('.kt-panel').classList.contains('kt-dark')"))
        check('no page errors (panel)', not st['errs'], st['errs'])
        await b.close()

        b, pg, st = await setup(p, path='/xqc?light')
        await open_panel(pg)
        check('panel: light on kick\'s light theme', not await ev(pg, "() => document.querySelector('.kt-panel').classList.contains('kt-dark')"))
        await b.close()

        # ── two tabs: the other one saved while this one was open ──────────────
        b, pg, st = await setup(p)
        await ev(pg, """() => { GM_setValue('test', { on: true, text: 'other tab', pick: 'b', dep: true });
            GM_setValue('live', { level: 'high' }); GM_setValue('modules', { broken: false }); }""")
        await open_panel(pg)
        vals = await ev(pg, """() => Object.fromEntries([...document.querySelectorAll('.kt-panel [data-key]')]
            .map(i => [i.dataset.key, i.type === 'checkbox' ? i.checked : i.value]))""")
        check('two tabs: the panel shows what the other tab saved', vals == {'test': True, 'test.on': True, 'test.text': 'other tab', 'test.pick': 'b',
              'test.dep': True, 'broken': False, 'optin': False, 'live': True, 'live.level': 'high'}, vals)
        check('two tabs: a module with refresh applies it', await ev(pg, '() => window.__kt.level') == 'high')
        await pg.click(field('test.dep'))
        saved = [await gm(pg, k) for k in ('test', 'live', 'modules')]
        check('two tabs: a change here keeps the other tab\'s', saved == [{'on': True, 'text': 'other tab', 'pick': 'b', 'dep': False}, {'level': 'high'},
              {'test': True, 'broken': False, 'optin': False, 'live': True}], saved)
        check('no page errors (two tabs)', not st['errs'], st['errs'])
        await b.close()

        # ── two copies ─────────────────────────────────────────────────────────
        b, pg, st = await setup(p, copies=2)
        started = await ev(pg, '() => window.__kt.started.length')
        await ev(pg, "() => window.__go('/trainwreckstv')")
        routes = await ev(pg, '() => window.__kt.routes.length')
        check('second copy stays inactive', started == 1 and routes == 2 and len(await ev(pg, '() => window.__menu')) == 1, (started, routes))
        check('no page errors (two copies)', not st['errs'], st['errs'])
        await b.close()

        # ── the release build: the real modules, no test modules ──────────────
        b, pg, st = await setup(p, script=ROOT / 'streamtweaks.user.js')
        check('release build has no test hook', await ev(pg, '() => window.__kt === undefined'))
        await open_panel(pg)
        names = await ev(pg, "() => [...document.querySelectorAll('.kt-head > span')].map(s => s.firstChild.textContent)")
        check('release build: panel lists the real modules', 'player' in names and 'test tweak' not in names, names)
        check('no page errors (release build)', not st['errs'], st['errs'])
        await b.close()

    # ── the canary: one failing check doesn't stop the others ──────────────────
    sys.path.insert(0, str(ROOT / 'tests'))
    import canary
    async def broken(): raise TimeoutError('no button\nmore')
    async def bot_check(): raise canary.Blocked
    out = io.StringIO()
    with contextlib.redirect_stdout(out): got = await canary.attempt('sidebar', broken())
    check('canary: an error in a check is reported as its failure', got is True and out.getvalue() == 'FAIL sidebar: could not be checked, TimeoutError: no button\n', out.getvalue())
    try: await canary.attempt('sidebar', bot_check()); got = 'swallowed'
    except canary.Blocked: got = 'passed on'
    check('canary: a bot check is no failure of the check', got == 'passed on', got)

    # kick answers too many requests with a 429 and json instead of the page; a vod whose player lost its id is a real failure
    async def vod(r):
        slug, _, rest = urllib.parse.urlparse(r.request.url).path[1:].partition('/')
        if rest == 'videos': await r.fulfill(body=f'<!doctype html><a data-testid="media-card-thumbnail" href="/{slug}/videos/1">vod</a>', content_type='text/html')
        elif slug == 'refused': await r.fulfill(status=429, body='{"error": "Request blocked by security policy."}', content_type='application/json')
        else: await r.fulfill(body='<!doctype html><body><div id="renamed"><video-player><video id="video-player"></video></video-player></div>', content_type='text/html')
    async def canary_vod(b, slug):
        ctx = await b.new_context()
        await ctx.route('https://kick.com/**', vod)
        await ctx.add_init_script(SHIMS)
        await ctx.add_init_script(path=SCRIPT)
        try: return await canary.check_vod(await ctx.new_page(), [slug])
        except canary.Blocked: return 'blocked'
    out = io.StringIO()
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
        with contextlib.redirect_stdout(out): refused, renamed = await asyncio.gather(canary_vod(b, '/refused'), canary_vod(b, '/renamed'))
        await b.close()
    check('canary: a page kick refuses to send is a block, not missing selectors', refused == 'blocked' and 'refused' not in out.getvalue(), out.getvalue())
    check('canary: a vod with a missing selector still fails', renamed is True and "'missing': ['player']" in out.getvalue(), out.getvalue())

    failed = [n for n, ok in R if not ok]
    print(f'\n{len(R) - len(failed)}/{len(R)} passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
