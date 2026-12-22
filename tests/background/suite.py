"""Background quality checks for streamtweaks: a hidden tab keeps its quality, on kick and on twitch.

Runs the release build in headless Chromium on tests/fixtures/kick.html and twitch.html with a stand-in for the player's
worker (tests/fixtures/player-worker.js). The GM_* stand-ins are the core suite's; no kick or twitch traffic.

    node build.js
    python tests/background/suite.py                     # tests streamtweaks.user.js
    python tests/background/suite.py path/to/other.user.js
"""
import asyncio, json, os, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / 'streamtweaks.user.js'
FIXTURES = ROOT / 'tests' / 'fixtures'
PAGES = {'kick': ('https://kick.com/xqc', (FIXTURES / 'kick.html').read_text(encoding='utf-8')),
         'twitch': ('https://www.twitch.tv/somechannel', (FIXTURES / 'twitch.html').read_text(encoding='utf-8'))}
WORKER = (FIXTURES / 'player-worker.js').read_text(encoding='utf-8')
CSS = (FIXTURES / 'kick.css').read_text(encoding='utf-8')
SHIMS = (ROOT / 'tests' / 'core' / 'suite.py').read_text(encoding='utf-8').split('SHIMS = r"""', 1)[1].split('"""', 1)[0]
R = []

def check(name, ok, info=''):
    R.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (('  [' + str(info) + ']') if info != '' else ''), flush=True)

async def open_page(p, site, on):
    url, body = PAGES[site]
    b = await p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
    ctx = await b.new_context()
    errs = []
    await ctx.route(url.rsplit('/', 1)[0] + '/**', lambda r: r.fulfill(body=body, content_type='text/html'))
    await ctx.route('https://assets.kick.com/**', lambda r: r.fulfill(body=CSS, content_type='text/css', headers={'access-control-allow-origin': '*'}))
    await ctx.add_init_script(SHIMS)
    if on is not None: await ctx.add_init_script(f"localStorage.setItem('gm:modules', '{json.dumps({'background': on})}');")
    await ctx.add_init_script(path=SCRIPT)
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.goto(url)
    await pg.wait_for_function('window.__ready === true')
    # what the player does: the worker's wasm url, then create with the config, then load
    await pg.evaluate("""(code) => {
      const w = window.__player = new Worker(URL.createObjectURL(new Blob([code])));
      window.__config = Object.freeze({ media: { lowLatency: true }, features: Object.freeze({ supportsMuxedFMP4: true,
        optimizeBackgroundPlayback: Object.freeze({ enabled: true, switchDelayMs: 100 }) }) });
      window.__call = (funcName, ...args) => w.postMessage({ id: 0, funcName, args }, []);
      window.__ask = () => new Promise((ok) => { w.onmessage = (e) => ok(e.data); w.postMessage({ ask: true }); });
      w.postMessage({ wasmBinaryUrl: '/x.wasm', showWorkerLogs: false });
      __call('create', { mseSupported: true }, window.__config);
      __call('load', 'https://example.com/a.m3u8');
    }""", WORKER)
    return b, pg, errs

async def hide(pg, hidden):
    await pg.evaluate("(hidden) => __call('setVisible', !hidden)", hidden)
    await pg.wait_for_timeout(400)
    return await pg.evaluate('() => __ask()')

async def site_checks(p, site):
    b, pg, errs = await open_page(p, site, None)
    s = await hide(pg, True)
    back = await hide(pg, False)
    check(f'{site}: off by default, a hidden tab drops the quality like the site does', s['quality'] == '480p' and back['quality'] == '1080p', [s, back])
    await b.close()

    b, pg, errs = await open_page(p, site, True)
    s = await hide(pg, True)
    check(f'{site}: switched on, a hidden tab keeps the quality', s['quality'] == '1080p', s)
    check(f'{site}: only the flag changes, the rest reaches the player', s['background'] == {'enabled': False, 'switchDelayMs': 100}
          and s['calls'] == [{'wasmBinaryUrl': '/x.wasm', 'showWorkerLogs': False}, 'create', 'load', 'setVisible'], s)
    await pg.evaluate("() => __call('updatePlayerConfiguration', window.__config)")
    await hide(pg, False)
    s = await hide(pg, True)
    check(f'{site}: also after the site updates the player config', s['quality'] == '1080p' and not s['background']['enabled'], s)
    check(f'{site}: the page\'s own config object is left alone', await pg.evaluate('() => window.__config.features.optimizeBackgroundPlayback.enabled') is True)
    # other workers on the page: buffers are still transferred, odd messages pass
    got = await pg.evaluate("""() => new Promise((ok) => {
      const w = new Worker(URL.createObjectURL(new Blob(['onmessage = (e) => postMessage(e.data?.byteLength ?? String(e.data))'])));
      const out = []; w.onmessage = (e) => { out.push(e.data); if (out.length === 3) ok([...out, buffer.byteLength]); };
      const buffer = new ArrayBuffer(8);
      w.postMessage(buffer, [buffer]); w.postMessage(null); w.postMessage('text', { transfer: [] }); })""")
    check(f'{site}: other workers get their messages unchanged', got == [8, 'null', 'text', 0], got)
    check(f'{site}: no page errors', not errs, errs)
    await b.close()

async def main():
    async with async_playwright() as p:
        await asyncio.gather(*(site_checks(p, site) for site in PAGES))
    failed = [n for n, ok in R if not ok]
    print(f'\n{len(R) - len(failed)}/{len(R)} passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
