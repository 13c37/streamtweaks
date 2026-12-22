"""Live canary: do streamtweaks' selectors still match the real kick.com?

Opens the real kick.com home page, a live channel and one of its vods in headless Chromium with the test build
(`node build.js --test`) and checks every SEL entry in src/core.js on the pages its `on` list names. Then the channel
again with the release build, narrowed from 1600 to 960px: kick's desktop layout must stay (its 64rem breakpoint in js,
css and its breakPoints object; see docs/research.md), and the sidebar closed by hand at 1600px must still be closed
after going to 960px and back, and the background quality tweak must still find its flag in kick's player config. Read-only: no login, no chat, nothing sent. Run by
.github/workflows/canary.yml once a week and by hand before a release.

    node build.js --test
    python tests/canary.py

exit 0: all match · exit 1: a selector broke (fix SEL and the fixture) or a check could not run (its FAIL line says why)
exit 2: kick blocked the browser (bot check or rate limit) before anything failed
"""
import asyncio, os, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / 'tests' / '.build' / 'streamtweaks.test.user.js'
RELEASE = ROOT / 'streamtweaks.user.js'
SHIMS = (ROOT / 'tests' / 'core' / 'suite.py').read_text(encoding='utf-8').split('SHIMS = r"""', 1)[1].split('"""', 1)[0]
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36'

class Blocked(Exception):
    """kick shows a bot check or an error (rate limit) instead of the page"""

async def attempt(name, check):
    """run one check (returns whether it failed); an error in it is that check's failure, the others still run"""
    try:
        return await check
    except Blocked:
        raise
    except Exception as e:
        print(f'FAIL {name}: could not be checked, {type(e).__name__}: {(str(e).strip() or "no message").splitlines()[0]}')
        return True

async def blocked(pg):
    title = (await pg.title()).lower()
    return 'just a moment' in title or 'attention required' in title or await pg.query_selector('#challenge-form, iframe[src*="challenges.cloudflare.com"]') is not None

async def settle(pg, css, timeout=20000):
    # too many requests: kick sends a 429 with {"error": "Request blocked by security policy."} instead of the page (seen 2026-12-22)
    if await pg.evaluate('() => document.contentType') != 'text/html':
        raise Blocked
    try:
        await pg.wait_for_selector(css, timeout=timeout, state='attached')
    except Exception:
        pass
    await pg.wait_for_timeout(1500)
    if await blocked(pg):
        raise Blocked

async def check_page(pg, want):
    return await pg.evaluate("""(want) => {
      const kt = window.__kt;
      if (!kt) return { error: 'script did not run' };
      const type = kt.page().type;
      const out = { type, missing: [], ok: [] };
      if (type !== want) return { ...out, error: 'page type ' + type + ', expected ' + want };
      for (const [key, { css, on, site = 'kick' }] of Object.entries(kt.SEL)) {
        if (site !== 'kick' || !on.includes(type)) continue;
        (document.querySelector(css) ? out.ok : out.missing).push(key);
      }
      return out;
    }""", want)

# the release build keeps kick's desktop layout below 1024px; kick's own matchMedia queries are spied on after it
async def check_layout(b, channel):
    ctx = await b.new_context(viewport={'width': 1600, 'height': 900}, user_agent=UA, locale='en-US')
    async def gm_fetch(url):
        r = await ctx.request.get(url)
        return {'status': r.status, 'text': await r.text()}
    await ctx.expose_function('__gmFetch', gm_fetch)
    await ctx.add_init_script(SHIMS)
    # background quality on; the spy sits under the script's hook and sees what reaches kick's player worker
    await ctx.add_init_script('''(() => { localStorage.setItem('gm:modules', '{"background":true}'); window.__background = [];
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (m, ...rest) {
        for (const arg of m?.args ?? []) { const flag = arg?.features?.optimizeBackgroundPlayback?.enabled; if (flag !== undefined) window.__background.push(flag); }
        return post.call(this, m, ...rest); }; })();''')
    await ctx.add_init_script(path=RELEASE)
    await ctx.add_init_script('''(() => { const mm = window.matchMedia; window.__queries = new Set();
      window.matchMedia = function (q) { window.__queries.add(String(q)); return mm.call(this, q); }; })();''')
    pg = await ctx.new_page()
    await pg.goto(channel, wait_until='domcontentloaded')
    await settle(pg, 'video-player video')
    await pg.wait_for_timeout(3000)
    # the sidebar module: closed by hand at 1600px, it stays closed after kick's resets at 1280px and back
    # kick shows the button only while the mouse is over the logo area around it (since 2026-12)
    box = await pg.locator('button[aria-label="Collapse sidebar"]').bounding_box(timeout=10000)
    await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    await pg.click('button[aria-label="Collapse sidebar"]')
    await pg.evaluate('''() => { window.__events = []; window.__wrap = document.getElementById('injected-channel-player');
      const v = document.querySelector('video#video-player');
      ['abort', 'emptied'].forEach((e) => v?.addEventListener(e, () => window.__events.push(e))); }''')
    await pg.set_viewport_size({'width': 960, 'height': 900})
    await pg.wait_for_timeout(4000)
    r = await pg.evaluate('''() => ({
      queries: [...window.__queries].some((q) => /\\(min-width:\\s*64rem\\)/.test(q)),
      css: (document.getElementById('kt-player-layout')?.textContent || '').includes('40rem'),
      background: window.__background,
      reload: window.__events.length > 0 || window.__wrap !== document.getElementById('injected-channel-player'),
      input: Math.round(document.querySelector('#channel-chatroom [contenteditable]')?.getBoundingClientRect().width ?? -1) })''')
    await pg.set_viewport_size({'width': 1600, 'height': 900})
    await pg.wait_for_timeout(1500)
    r['sidebar'] = await pg.evaluate("() => Math.round(document.getElementById('sidebar-wrapper')?.getBoundingClientRect().width ?? -1)")
    await ctx.close()
    # the chat input is 22px when kick's breakPoints object kept 1024; missing chat (it failed to connect) is not checked
    # sidebar: 56px collapsed, 256px open
    # background: kick's player config must still carry the flag, and it must arrive switched off
    bad = not r['background'] or any(r['background']) or not r['queries'] or not r['css'] or r['reload'] or 0 <= r['input'] < 100 or not 0 < r['sidebar'] < 100
    print(('FAIL ' if bad else 'PASS ') + f'desktop layout at 960px, sidebar kept closed, background quality {channel}', r)
    return bad

async def report(pg, want, url):
    r = await check_page(pg, want)
    bad = bool(r.get('error') or r['missing'])
    print(('FAIL ' if bad else 'PASS ') + f'{want} {url}', r)
    return bad

async def check_home(pg, channels):
    await pg.goto('https://kick.com/', wait_until='domcontentloaded')
    await settle(pg, '[data-testid^="sidebar-recommended-channel-"]')
    channels += await pg.eval_on_selector_all('[data-testid^="sidebar-recommended-channel-"]',
                                              'els => els.map(a => (a.closest("a") || a.querySelector("a") || a).getAttribute("href")).filter(Boolean)')
    print('channels from the sidebar:', channels[:5])
    if not channels:
        print('FAIL no recommended channels in the sidebar')
    return await report(pg, 'home', 'https://kick.com/') or not channels

async def check_channel(pg, channel):
    await pg.goto(channel, wait_until='domcontentloaded')
    await settle(pg, 'video-player video')
    return await report(pg, 'channel', channel)

# the vod a viewer would click on the channel's videos tab; kick's /api/v2/channels/<slug>/videos lists ids
# that are a 404 for some channels (checked 2026-12-11)
async def check_vod(pg, channels):
    for slug in channels[:5]:
        await pg.goto(f'https://kick.com{slug}/videos', wait_until='domcontentloaded')
        await settle(pg, 'a[data-testid="media-card-thumbnail"][href*="/videos/"]')
        href = await pg.evaluate("() => document.querySelector('a[data-testid=\"media-card-thumbnail\"][href*=\"/videos/\"]')?.getAttribute('href')")
        if not href:
            continue
        await pg.goto('https://kick.com' + href, wait_until='domcontentloaded')
        # a vod for mature viewers has no player until the prompt is confirmed; the next channel's vod will do.
        # checked by the button: the prompt's text is gone for a moment while the page loads
        await settle(pg, 'video-player video, button:has-text("I am 18+")')
        if await pg.locator('button:has-text("I am 18+")').count():
            print(f'SKIP mature vod https://kick.com{href}')
            continue
        return await report(pg, 'vod', 'https://kick.com' + href)
    print('SKIP vod: no vod found for the first channels')
    return False

async def main():
    failed = False
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
        ctx = await b.new_context(viewport={'width': 1600, 'height': 900}, user_agent=UA, locale='en-US')
        await ctx.add_init_script(SHIMS)
        await ctx.add_init_script(path=SCRIPT)
        pg = await ctx.new_page()
        channels = []
        try:
            failed |= await attempt('home', check_home(pg, channels))
            if channels:
                channel = 'https://kick.com' + channels[0]
                failed |= await attempt(f'channel {channel}', check_channel(pg, channel))
                failed |= await attempt('vod', check_vod(pg, channels))
                failed |= await attempt(f'desktop layout, sidebar and background quality {channel}', check_layout(b, channel))
        except Blocked:
            print('BLOCKED kick.com showed a bot check or refused a page (rate limit); the remaining checks did not run')
            await b.close()
            sys.exit(1 if failed else 2)
        await b.close()
    sys.exit(1 if failed else 0)

if __name__ == '__main__':
    asyncio.run(main())
