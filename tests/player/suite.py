"""Player checks for streamtweaks: desktop layout in small windows, position kept across kick's breakpoint reload, vod resume,
quality in new tabs. scroll volume is in tests/volume.

Runs the release build in headless Chromium on tests/fixtures/kick.html, which plays tests/fixtures/clip.webm and copies
kick's reload at its 64rem breakpoint (1024px, or 640px with the desktop layout kept), with tests/fixtures/kick.css as
kick's stylesheet. The GM_* stand-ins are the core suite's; no kick traffic.

    node build.js
    python tests/player/suite.py                     # tests streamtweaks.user.js
    python tests/player/suite.py path/to/other.user.js
"""
import asyncio, json, os, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / 'streamtweaks.user.js'
FIXTURE = (ROOT / 'tests' / 'fixtures' / 'kick.html').read_text(encoding='utf-8')
CLIP = (ROOT / 'tests' / 'fixtures' / 'clip.webm').read_bytes()
CSS = (ROOT / 'tests' / 'fixtures' / 'kick.css').read_text(encoding='utf-8')
SHIMS = (ROOT / 'tests' / 'core' / 'suite.py').read_text(encoding='utf-8').split('SHIMS = r"""', 1)[1].split('"""', 1)[0]
VOD = '/xqc/videos/abc-123'
R = []

def check(name, ok, info=''):
    R.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (('  [' + str(info) + ']') if info != '' else ''), flush=True)

async def setup(p, gm=None, width=1100):
    b = await p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--autoplay-policy=no-user-gesture-required'])
    ctx = await b.new_context(viewport={'width': width, 'height': 800})
    st = {'errs': []}
    async def kick(r):
        if '/__clip.webm' not in r.request.url: return await r.fulfill(body=FIXTURE, content_type='text/html')
        # byte ranges, or the browser can't seek in the clip
        start, _, end = (r.request.headers.get('range') or 'bytes=0-').removeprefix('bytes=').partition('-')
        start, end = int(start), int(end or len(CLIP) - 1)
        await r.fulfill(status=206, body=CLIP[start:end + 1], headers={'content-type': 'video/webm', 'accept-ranges': 'bytes',
                        'content-range': f'bytes {start}-{end}/{len(CLIP)}'})
    await ctx.route('https://kick.com/**', kick)
    await ctx.route('https://assets.kick.com/**', lambda r: r.fulfill(body=CSS, content_type='text/css', headers={'access-control-allow-origin': '*'}))
    # stored settings, as the userscript manager would have them; only where nothing is stored yet
    seed = json.dumps({k: json.dumps(v) for k, v in (gm or {}).items()})
    await ctx.add_init_script(f"for (const [k, v] of Object.entries({seed})) if (localStorage.getItem('gm:' + k) === null) localStorage.setItem('gm:' + k, v);")
    await ctx.add_init_script(SHIMS)
    await ctx.add_init_script(path=SCRIPT)
    return b, ctx, st

async def open_page(ctx, st, path=VOD):
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: st['errs'].append(str(e)))
    await pg.goto('https://kick.com' + path)
    await pg.wait_for_function('window.__ready === true')
    await playing(pg)
    return pg

async def ev(pg, js, arg=None): return await pg.evaluate(js, arg)
async def playing(pg): await pg.wait_for_function("() => { const v = document.querySelector('video#video-player'); return v && v.readyState >= 3 && !v.paused; }")
async def state(pg): return await ev(pg, """() => { const v = document.querySelector('video#video-player');
    const slider = document.querySelector('[role="slider"][aria-label="Volume"]');
    return { t: Math.round(v.currentTime * 10) / 10, paused: v.paused, volume: Math.round(v.volume * 100) / 100, muted: v.muted,
      slider: Number(slider.getAttribute('aria-valuenow')), cookie: document.cookie.match(/(?:^|; )volume=([^;]*)/)?.[1] ?? null,
      src: v.getAttribute('src'), reloads: window.__reloads, scroll: scrollY }; }""")

async def positions(pg): return await ev(pg, "() => JSON.parse(localStorage.getItem('gm:player:positions') || '{}')")
async def pause(pg):
    await ev(pg, "() => document.querySelector('video#video-player').pause()")
    await pg.wait_for_timeout(200)

async def seek(pg, t):
    await ev(pg, f"() => new Promise(ok => {{ const v = document.querySelector('video#video-player'); v.addEventListener('seeked', ok, {{ once: true }}); v.currentTime = {t}; }})")
    await pg.wait_for_timeout(600)

async def resize(pg, width):
    before = (await state(pg))['reloads']
    await pg.set_viewport_size({'width': width, 'height': 800})
    await pg.wait_for_function(f'window.__reloads > {before}')
    await pg.wait_for_timeout(1200)

async def wheel(pg, selector, dy):
    box = await (await pg.query_selector(selector)).bounding_box()
    await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    await pg.mouse.wheel(0, dy)
    await pg.wait_for_timeout(300)

async def layout(pg): return await ev(pg, """() => ({ reloads: window.__reloads, chat: getComputedStyle(document.getElementById('channel-chatroom')).display,
    points: [window.__breakPoints.desktop, window.__lateBreakPoints.desktop], requests: window.__gmRequests.length,
    last: document.head.lastElementChild.id, narrow: document.getElementById('injected-channel-player').getAttribute('data-kt-player-narrow'),
    player: Math.round(document.getElementById('injected-channel-player').getBoundingClientRect().width) })""")
def compact(s): return s['narrow'] == (None if s['player'] >= 560 else 'tiny' if s['player'] < 340 else 'narrow')

async def main():
    async with async_playwright() as p:
        # ── desktop layout in small windows ────────────────────────────────────
        b, ctx, st = await setup(p, width=1600)
        pg = await open_page(ctx, st, '/xqc')
        await pg.wait_for_function("() => document.getElementById('kt-player-layout')?.textContent")
        s = await layout(pg)
        check('desktop layout: kick\'s breakPoints lowered, before and after its runtime', s['points'] == [640, 640], s)
        check('desktop layout: the copy of kick\'s css is the last stylesheet', s['last'] == 'kt-player-layout' and s['requests'] == 1, s)
        css = await ev(pg, "() => document.getElementById('kt-player-layout').textContent")
        check('desktop layout: only 64rem @media, moved to 40rem inside its @layer',
              css.startswith('@layer utilities{') and css.count('@media') == 2 and '64rem' not in css and '@container' not in css, css)
        await pg.set_viewport_size({'width': 700, 'height': 800})
        await pg.wait_for_timeout(1200)
        s = await layout(pg)
        check('desktop layout: no reload below 1024px, desktop css applies', s['reloads'] == 0 and s['chat'] == 'flex', s)
        check('desktop layout: a narrow player gets the compact controls', s['narrow'] == 'narrow' and compact(s), s)
        await resize(pg, 600)
        s = await layout(pg)
        check('desktop layout: kick\'s phone layout below 640px', s['reloads'] == 1 and s['chat'] == 'none', s)
        check('desktop layout: compact controls follow the new player', compact(s), s)
        tab = await open_page(ctx, st, '/xqc')
        await pg.wait_for_timeout(500)
        check('desktop layout: the css copy comes from the cache in the next tab', (await layout(tab))['requests'] == 0)
        check('no page errors (desktop layout)', not st['errs'], st['errs'])
        await b.close()

        b, ctx, st = await setup(p, gm={'player': {'desktopLayout': False}}, width=1600)
        pg = await open_page(ctx, st, '/xqc')
        await resize(pg, 900)
        s = await layout(pg)
        check('desktop layout switched off: kick reloads below 1024px', s['reloads'] == 1 and s['chat'] == 'none' and s['points'] == [1024, 1024]
              and s['requests'] == 0 and s['narrow'] is None, s)
        await b.close()

        # ── the bug: without streamtweaks, kick's reload starts the vod over ─────
        b, ctx, st = await setup(p, gm={'modules': {'player': False}})
        pg = await open_page(ctx, st)
        await seek(pg, 30)
        await resize(pg, 600)
        s = await state(pg)
        check('fixture: the breakpoint reload starts the vod over without the tweak', s['t'] < 10, s)
        await b.close()

        # ── keep the position ──────────────────────────────────────────────────
        b, ctx, st = await setup(p)
        pg = await open_page(ctx, st)
        await seek(pg, 30)
        await resize(pg, 600)
        s = await state(pg)
        check('vod: position kept when the window gets narrow', 29 <= s['t'] <= 34 and not s['paused'], s)
        await resize(pg, 1100)
        s = await state(pg)
        check('vod: position kept when the window gets wide again', 29 <= s['t'] <= 36 and not s['paused'], s)
        await ev(pg, "() => document.querySelector('video#video-player').pause()")
        await seek(pg, 45)
        await resize(pg, 600)
        await pg.wait_for_timeout(4500)
        s = await state(pg)
        check('vod: a paused vod stays paused where it was', 44 <= s['t'] <= 46 and s['paused'], s)
        await pg.click('#injected-channel-player')
        await ev(pg, "() => document.querySelector('video#video-player').play()")
        await pg.wait_for_timeout(300)
        check('vod: the user can play it again right away', not (await state(pg))['paused'])
        await ev(pg, "() => window.__go('/xqc')")
        await playing(pg)
        await resize(pg, 1100)
        s = await state(pg)
        check('channel: a live stream is not seeked', s['t'] < 5 and not s['paused'], s)
        check('no page errors', not st['errs'], st['errs'])
        await b.close()

        b, ctx, st = await setup(p, gm={'player': {'keepPosition': False}})
        pg = await open_page(ctx, st)
        await seek(pg, 30)
        await resize(pg, 600)
        s = await state(pg)
        check('keep position switched off: kick starts the vod over', s['t'] < 10, s)
        await seek(pg, 120)
        await pause(pg)
        await ev(pg, "() => document.querySelector('video#video-player').play()")
        await resize(pg, 1100)
        await pause(pg)
        pos = await positions(pg)
        check('keep position switched off: the restart does not erase the resume point', 119 <= (pos.get('abc-123') or [0])[0] <= 125, pos)
        await b.close()

        # ── quality in new tabs ────────────────────────────────────────────────
        b, ctx, st = await setup(p)
        pg = await open_page(ctx, st)
        check('quality: nothing stored, nothing set', await ev(pg, '() => window.__bootQuality') is None)
        await ev(pg, "() => sessionStorage.setItem('stream_quality', '160')")
        await pg.wait_for_timeout(800)
        check('quality: kick\'s pick is remembered', await ev(pg, "() => JSON.parse(localStorage.getItem('gm:player:quality'))") == '160')
        tab = await open_page(ctx, st)
        check('quality: a new tab starts with it', await ev(tab, '() => window.__bootQuality') == '160')
        await ev(tab, "() => sessionStorage.setItem('stream_quality', '480')")
        await tab.close()
        check('quality: remembered when a tab closes', await ev(pg, "() => JSON.parse(localStorage.getItem('gm:player:quality'))") == '480')
        await ev(pg, "() => sessionStorage.setItem('stream_quality', '720')")
        await pg.reload()
        await pg.wait_for_function('window.__ready === true')
        check('quality: a tab keeps its own pick', await ev(pg, '() => window.__bootQuality') == '720')
        await ev(pg, "() => localStorage.setItem('gm:player:quality', JSON.stringify('360'))")
        await pg.reload()
        await pg.wait_for_function('window.__ready === true')
        await playing(pg)
        await pg.wait_for_timeout(800)
        check('quality: reloading an old tab keeps the newer pick of another tab', await ev(pg, "() => JSON.parse(localStorage.getItem('gm:player:quality'))") == '360')
        check('no page errors (quality)', not st['errs'], st['errs'])
        await b.close()

        b, ctx, st = await setup(p, gm={'player': {'quality': False}, 'player:quality': '160'})
        pg = await open_page(ctx, st)
        check('quality switched off: a new tab is left to kick', await ev(pg, '() => window.__bootQuality') is None)
        await b.close()

        # ── resume vods ────────────────────────────────────────────────────────
        b, ctx, st = await setup(p)
        pg = await open_page(ctx, st)
        await seek(pg, 120)
        await pause(pg)
        pos = await positions(pg)
        check('resume: the position is saved under the vod id', 119 <= (pos.get('abc-123') or [0])[0] <= 121, pos)
        await pg.close()
        pg = await open_page(ctx, st)
        s = await state(pg)
        check('resume: the vod continues where it was left', 119 <= s['t'] <= 125, s)
        other = await open_page(ctx, st, '/xqc/videos/def-456')
        s = await state(other)
        check('resume: another vod starts from the beginning', s['t'] < 10, s)
        await other.close()
        linked = await open_page(ctx, st, VOD + '?t=5')
        s = await state(linked)
        check('resume: a link with ?t= wins', s['t'] < 20, s)
        await linked.close()
        await seek(pg, 150)
        await seek(pg, 200)
        await ev(pg, "() => window.__go('/xqc')")
        pos = await positions(pg)
        check('resume: leaving the vod by a link saves where it was', 199 <= (pos.get('abc-123') or [0])[0] <= 202, pos)
        check('resume: a live channel saves nothing', list(pos) == ['abc-123'], pos)
        await ev(pg, f"() => window.__go('{VOD}')")
        await playing(pg)
        # the seek lands a moment after the new <video> starts, like on kick
        await pg.wait_for_function("() => document.querySelector('video#video-player').currentTime > 100", timeout=3000)
        s = await state(pg)
        check('resume: coming back by a link continues too', 199 <= s['t'] <= 206, s)
        await seek(pg, 10)
        await pause(pg)
        check('resume: the first 30 s are not worth saving', 'abc-123' not in await positions(pg))
        await seek(pg, 260)
        await pause(pg)
        check('resume: a vod watched to the end is dropped', 'abc-123' not in await positions(pg))
        check('no page errors (resume)', not st['errs'], st['errs'])
        await b.close()

        b, ctx, st = await setup(p, gm={'player:positions': {'abc-123': [150, 1]}})
        pg = await open_page(ctx, st, VOD + '?ad')
        await pg.wait_for_function("() => document.querySelector('video#video-player').getAttribute('src') === '/__clip.webm'")
        await playing(pg)
        await pg.wait_for_timeout(500)
        s = await state(pg)
        check('resume: after a preroll ad, on the vod (not the ad)', 149 <= s['t'] <= 156 and s['src'] == '/__clip.webm', s)
        await b.close()

        b, ctx, st = await setup(p, gm={'player:positions': {'def-456': [60, 1]}})
        pg = await open_page(ctx, st)
        await seek(pg, 200)
        await ev(pg, "() => window.__goKeepingVideo('/xqc/videos/def-456')")
        await pg.wait_for_function("() => document.querySelector('video#video-player').currentSrc.endsWith('?next')")
        await pg.wait_for_timeout(1500)
        s, pos = await state(pg), await positions(pg)
        check('resume: the next vod in the same <video> starts at its own place', 59 <= s['t'] <= 66, s)
        check('resume: the vod before keeps its place', 199 <= (pos.get('abc-123') or [0])[0] <= 206, pos)
        await ev(pg, "() => window.__goKeepingVideo('/xqc/videos/ghi-789')")
        await pg.wait_for_function("() => document.querySelector('video#video-player').currentTime < 10")
        await pg.wait_for_timeout(1500)
        s = await state(pg)
        check('resume: a vod without a saved place starts from the beginning, not where the last one was', s['t'] < 10, s)
        await b.close()

        many = {f'old-{n}': [100, n] for n in range(205)}
        b, ctx, st = await setup(p, gm={'player:positions': many})
        pg = await open_page(ctx, st)
        await seek(pg, 90)
        await pause(pg)
        pos = await positions(pg)
        check('resume: keeps the 200 newest positions', len(pos) == 200 and 'abc-123' in pos and 'old-0' not in pos and 'old-204' in pos, len(pos))
        await b.close()

        b, ctx, st = await setup(p, gm={'player': {'resume': False}, 'player:positions': {'abc-123': [150, 1]}})
        pg = await open_page(ctx, st)
        s = await state(pg)
        check('resume switched off: the vod starts from the beginning', s['t'] < 10, s)
        await b.close()

    failed = [n for n, ok in R if not ok]
    print(f'\n{len(R) - len(failed)}/{len(R)} passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
