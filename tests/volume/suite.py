"""Volume checks for streamtweaks: the mouse wheel over the volume control, on kick and on twitch.

Runs the release build in headless Chromium: kick on tests/fixtures/kick.html (playing tests/fixtures/clip.webm), twitch
on tests/fixtures/twitch.html, which copies twitch's react-owned volume slider and 7tv's whole-player wheel volume.
The GM_* stand-ins are the core suite's; no kick or twitch traffic.

    node build.js
    python tests/volume/suite.py                     # tests streamtweaks.user.js
    python tests/volume/suite.py path/to/other.user.js
"""
import asyncio, json, os, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / 'streamtweaks.user.js'
KICK = (ROOT / 'tests' / 'fixtures' / 'kick.html').read_text(encoding='utf-8')
TWITCH = (ROOT / 'tests' / 'fixtures' / 'twitch.html').read_text(encoding='utf-8')
CLIP = (ROOT / 'tests' / 'fixtures' / 'clip.webm').read_bytes()
CSS = (ROOT / 'tests' / 'fixtures' / 'kick.css').read_text(encoding='utf-8')
SHIMS = (ROOT / 'tests' / 'core' / 'suite.py').read_text(encoding='utf-8').split('SHIMS = r"""', 1)[1].split('"""', 1)[0]
VOD = '/xqc/videos/abc-123'
R = []

def check(name, ok, info=''):
    R.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (('  [' + str(info) + ']') if info != '' else ''), flush=True)

async def setup(p, gm=None):
    b = await p.chromium.launch(executable_path=os.environ.get('CHROME') or None, args=['--autoplay-policy=no-user-gesture-required'])
    ctx = await b.new_context(viewport={'width': 1100, 'height': 800})
    st = {'errs': []}
    async def kick(r):
        if not r.request.url.endswith('/__clip.webm'): return await r.fulfill(body=KICK, content_type='text/html')
        start, _, end = (r.request.headers.get('range') or 'bytes=0-').removeprefix('bytes=').partition('-')
        start, end = int(start), int(end or len(CLIP) - 1)
        await r.fulfill(status=206, body=CLIP[start:end + 1], headers={'content-type': 'video/webm', 'accept-ranges': 'bytes',
                        'content-range': f'bytes {start}-{end}/{len(CLIP)}'})
    await ctx.route('https://kick.com/**', kick)
    await ctx.route('https://assets.kick.com/**', lambda r: r.fulfill(body=CSS, content_type='text/css', headers={'access-control-allow-origin': '*'}))
    await ctx.route('https://www.twitch.tv/**', lambda r: r.fulfill(body=TWITCH, content_type='text/html'))
    # stored settings, as the userscript manager would have them; only where nothing is stored yet
    seed = json.dumps({k: json.dumps(v) for k, v in (gm or {}).items()})
    await ctx.add_init_script(f"for (const [k, v] of Object.entries({seed})) if (localStorage.getItem('gm:' + k) === null) localStorage.setItem('gm:' + k, v);")
    await ctx.add_init_script(SHIMS)
    await ctx.add_init_script(path=SCRIPT)
    return b, ctx, st

async def ev(pg, js, arg=None): return await pg.evaluate(js, arg)

async def kick_page(ctx, st, path=VOD):
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: st['errs'].append(str(e)))
    await pg.goto('https://kick.com' + path)
    await pg.wait_for_function('window.__ready === true')
    await pg.wait_for_function("() => { const v = document.querySelector('video#video-player'); return v && v.readyState >= 3 && !v.paused; }")
    return pg

async def twitch_page(ctx, st, query=''):
    pg = await ctx.new_page()
    pg.on('pageerror', lambda e: st['errs'].append(str(e)))
    await pg.goto('https://www.twitch.tv/somechannel' + query)
    await pg.wait_for_function('window.__ready === true')
    return pg

async def kick_state(pg): return await ev(pg, """() => { const v = document.querySelector('video#video-player');
    const slider = document.querySelector('[role="slider"][aria-label="Volume"]');
    return { volume: Math.round(v.volume * 100) / 100, muted: v.muted, slider: Number(slider.getAttribute('aria-valuenow')),
      cookie: document.cookie.match(/(?:^|; )volume=([^;]*)/)?.[1] ?? null, scroll: scrollY }; }""")

async def twitch_state(pg): return await ev(pg, """() => { const v = document.querySelector('video');
    const slider = document.querySelector('[data-a-target="player-volume-slider"]');
    return { volume: Math.round(v.volume * 100) / 100, muted: v.muted, slider: Number(slider.getAttribute('aria-valuenow')),
      saved: localStorage.getItem('volume'), seventv: window.__seventv, scroll: scrollY }; }""")

async def wheel(pg, selector, dy):
    box = await (await pg.query_selector(selector)).bounding_box()
    await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    await pg.mouse.wheel(0, dy)
    await pg.wait_for_timeout(300)

# a touchpad: many small wheel events per swipe
async def swipe(pg, selector, dy, events):
    await ev(pg, """([css, deltaY, n]) => { const el = document.querySelector(css);
        for (let i = 0; i < n; i++) el.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true })); }""", [selector, dy, events])
    await pg.wait_for_timeout(100)

async def panel(pg):
    await ev(pg, "() => window.__menu.find((m) => m.name === 'settings').fn()")
    return await ev(pg, "() => [...document.querySelectorAll('.kt-head > span')].map((s) => s.firstChild.textContent)")

SLIDER = '[data-a-target="player-volume-slider"]'

async def main():
    async with async_playwright() as p:
        # ── kick: through kick's own slider, over the mute button and the slider ──
        b, ctx, st = await setup(p)  # on by default
        pg = await kick_page(ctx, st)
        await wheel(pg, '.volume-track', -100)
        s = await kick_state(pg)
        check('kick: up on the slider raises it by 5% (default)', s['slider'] == 55 and s['volume'] == 0.55 and not s['muted'], s)
        check('kick: kick\'s slider, player and volume cookie agree', s['cookie'] == '0.55', s)
        check('kick: the page does not scroll', s['scroll'] == 0, s)
        await wheel(pg, 'button[aria-label^="Mute"]', 100)
        s = await kick_state(pg)
        check('kick: works over the mute button too', s['slider'] == 50, s)
        await swipe(pg, '.volume-track', -4, 10)
        few = (await kick_state(pg))['slider']
        await swipe(pg, '.volume-track', -4, 15)
        s = await kick_state(pg)
        check('kick: a touchpad\'s small events add up to one step per 100 px', few == 50 and s['slider'] == 55, [few, s])
        await swipe(pg, '.volume-track', -4, 20)
        await swipe(pg, '.volume-track', 4, 25)
        s = await kick_state(pg)
        check('kick: turning around on the touchpad starts counting anew', s['slider'] == 50, s)
        await wheel(pg, 'video#video-player', -100)
        check('kick: not over the rest of the player', (await kick_state(pg))['slider'] == 50)
        await wheel(pg, '#chatroom-messages' if await pg.query_selector('#chatroom-messages') else 'nav', -100)
        check('kick: not outside the player', (await kick_state(pg))['slider'] == 50)
        for _ in range(12): await wheel(pg, '.volume-track', 100)
        s = await kick_state(pg)
        check('kick: down to 0 mutes', s['slider'] == 0 and s['muted'], s)
        await wheel(pg, '.volume-track', -100)
        s = await kick_state(pg)
        check('kick: up again unmutes', s['slider'] == 5 and s['volume'] == 0.05 and not s['muted'], s)
        await ev(pg, "() => window.__go('/xqc')")
        await pg.wait_for_function("() => { const v = document.querySelector('video#video-player'); return v && v.readyState >= 3; }")
        await wheel(pg, '.volume-track', -100)
        s = await kick_state(pg)
        check('kick: on a live channel too, muted at start', s['slider'] == 5 and not s['muted'], s)
        names = await panel(pg)
        check('kick: the panel lists every tweak', names == ['player', 'scroll volume', 'background quality', 'sidebar'], names)
        check('no page errors (kick)', not st['errs'], st['errs'])
        await b.close()

        b, ctx, st = await setup(p, gm={'volume': {'step': '1'}})
        pg = await kick_page(ctx, st)
        for _ in range(3): await wheel(pg, '.volume-track', -100)
        s = await kick_state(pg)
        check('kick: a 1% step', s['slider'] == 53 and s['volume'] == 0.53, s)
        await b.close()

        b, ctx, st = await setup(p, gm={'modules': {'volume': False}})
        pg = await kick_page(ctx, st)
        await wheel(pg, '.volume-track', -100)
        s = await kick_state(pg)
        check('kick: switched off, the slider stays', s['slider'] == 50 and s['volume'] == 0.5, s)
        await b.close()

        # ── settings from 0.4.x: the player module's scrollVolume and volumeStep ──
        b, ctx, st = await setup(p, gm={'player': {'scrollVolume': True, 'volumeStep': '2', 'resume': False}})
        pg = await kick_page(ctx, st)
        await wheel(pg, '.volume-track', -100)
        s = await kick_state(pg)
        saved = await ev(pg, "() => [localStorage.getItem('gm:volume'), localStorage.getItem('gm:modules')]")
        check('0.4.x settings: volumeStep becomes the step', s['slider'] == 52 and saved[0] == '{"step":"2"}', [s, saved])
        await b.close()

        b, ctx, st = await setup(p, gm={'player': {'scrollVolume': False, 'volumeStep': '10'}})
        pg = await kick_page(ctx, st)
        await wheel(pg, '.volume-track', -100)
        s = await kick_state(pg)
        saved = await ev(pg, "() => [localStorage.getItem('gm:volume'), localStorage.getItem('gm:modules')]")
        check('0.4.x settings: scrollVolume off switches the module off', s['slider'] == 50 and saved == ['{"step":"10"}', '{"volume":false}'], [s, saved])
        await pg.reload()
        await pg.wait_for_function('window.__ready === true')
        await ev(pg, "() => localStorage.setItem('gm:modules', JSON.stringify({ volume: true }))")
        await pg.reload()
        await pg.wait_for_function('window.__ready === true')
        await pg.wait_for_timeout(500)
        await wheel(pg, '.volume-track', -100)
        s = await kick_state(pg)
        check('0.4.x settings: taken over once, switching it on again sticks', s['slider'] == 60, s)
        await b.close()

        # ── twitch: through twitch's own slider, only over the slider ──────────
        b, ctx, st = await setup(p)
        pg = await twitch_page(ctx, st)
        check('twitch: only the shared modules run', await panel(pg) == ['scroll volume', 'background quality'])
        await ev(pg, "() => document.querySelector('.kt-x').click()")
        await wheel(pg, SLIDER, -100)
        s = await twitch_state(pg)
        check('twitch: up on the slider raises it by 5%', s['slider'] == 55 and s['volume'] == 0.55, s)
        check('twitch: twitch\'s slider, player and saved volume agree', s['saved'] == '0.55', s)
        check('twitch: 7tv\'s whole-player wheel does not change it a second time', s['seventv'] == 0, s)
        check('twitch: the page does not scroll', s['scroll'] == 0, s)
        await wheel(pg, SLIDER, 100)
        check('twitch: down lowers it', (await twitch_state(pg))['slider'] == 50)
        await swipe(pg, SLIDER, -4, 25)
        up = (await twitch_state(pg))['slider']
        await swipe(pg, SLIDER, 4, 25)
        s = await twitch_state(pg)
        check('twitch: a touchpad\'s small events add up to one step per 100 px', up == 55 and s['slider'] == 50 and s['seventv'] == 0, [up, s])
        await wheel(pg, '[data-a-target="player-mute-unmute-button"]', -100)
        s = await twitch_state(pg)
        check('twitch: not over the mute button (7tv\'s wheel still works there)', s['saved'] == '0.5' and s['seventv'] == 1, s)
        await wheel(pg, '.chat', 100)
        s = await twitch_state(pg)
        check('twitch: outside the player the page scrolls', s['scroll'] > 0 and s['saved'] == '0.5', s)
        check('no page errors (twitch)', not st['errs'], st['errs'])
        await b.close()

        b, ctx, st = await setup(p, gm={'volume': {'step': '10'}})
        pg = await twitch_page(ctx, st, '?muted')
        await wheel(pg, SLIDER, 100)
        s = await twitch_state(pg)
        check('twitch: muted shows 0, down stays muted', s['slider'] == 0 and s['muted'], s)
        await wheel(pg, SLIDER, -100)
        s = await twitch_state(pg)
        check('twitch: up from muted unmutes at the step (10%)', s['slider'] == 10 and not s['muted'] and s['saved'] == '0.1', s)
        for _ in range(12): await wheel(pg, SLIDER, -100)
        check('twitch: stops at 100%', (await twitch_state(pg))['slider'] == 100)
        await b.close()

    failed = [n for n, ok in R if not ok]
    print(f'\n{len(R) - len(failed)}/{len(R)} passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
