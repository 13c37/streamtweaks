# tests

the test build of `streamtweaks.user.js` runs on a simulated kick.com in headless chromium: `tests/fixtures/kick.html` is served for every `https://kick.com/…` url and copies kick's markup and its client-side routing. the userscript manager's `GM_*` functions are stand-ins backed by `localStorage`. the volume suite also runs on a simulated twitch.tv (`tests/fixtures/twitch.html`). no real kick or twitch traffic.

```
pip install -r tests/requirements.txt
python -m playwright install chromium
node build.js --test
python tests/core/suite.py
python tests/player/suite.py
python tests/sidebar/suite.py
python tests/volume/suite.py
python tests/background/suite.py
```

`python tests/<suite>/suite.py path/to/other.user.js` runs the checks against another build, e.g. the one on `main`, to see whether a check catches a bug.

covers:
- **core** (`tests/core`, with the test modules in `tests/core/module.js`): modules start with their defaults, a module that throws leaves the others running; page detection (home, channel, vod, clip, kick's own pages); `onRoute` on link clicks, `replaceState`, back / forward, not on query or hash changes; `observe` once per frame; every `SEL` entry matches the fixture on its pages; a module with `off: true` (starts only once switched on, reset switches it off); the settings panel (defaults, dependent fields, save, cleaning, refresh without reload, the reload toasts, switches stored and honoured after a reload, reset, esc, click outside, the shared `13c37:settings-open` event, kick's dark and light theme); a second copy of the script; the release build without test modules; two tabs (what another tab saved shows in the panel and survives a change here); page errors; the canary's error handling.
- **player** (`tests/player`, on the release build): the fixture's player plays `tests/fixtures/clip.webm` (served with byte ranges, so it can seek) and reloads it like kick does when `matchMedia('(min-width: 64rem)')` changes, including kick's second `play()` a few seconds later; `tests/fixtures/kick.css` (served from `assets.kick.com`) and two tiny turbopack chunks (one flat, one in kick's nested format) carry kick's other 64rem breakpoints. checks: desktop layout (breakPoints lowered before and after kick's runtime, only 64rem `@media` copied as 40rem inside its `@layer`, no reload and desktop css at 700 px, compact controls by player width, phone layout and reload below 640 px, css from the cache in the next tab, switch off); the reload tests cross 640 px; the fixture shows the bug with the tweak off; a vod keeps its position both ways and stays paused if it was; a live stream is not seeked; the quality is remembered across tabs and closed tabs, a tab keeps its own pick; vod resume (saved per vod, continues in a new tab and after leaving by a link, another vod starts at 0, `?t=` wins, first 30 s and the last minute not saved, after a preroll ad, the 200 newest kept, switch off); page errors.
- **sidebar** (`tests/sidebar`, on the release build): the fixture's sidebar copies kick's sidebar store (a turbopack module) and its reset to open from 1280 px / closed below on load and on every breakpoint change. checks: the fixture shows the bug with the tweak off; kick's default until you pick; closed by hand stays closed across 1280 px and the phone layout; the pick is saved and used in a new tab and after a reload; opened at 1100 px stays open; the phone layout keeps kick's own state and its toggles aren't saved; with the player's desktop layout off, the pick applies from 1024 px; page errors.
- **volume** (`tests/volume`, on the release build): kick: 5 % and 1 % steps through the fixture's kick-like slider (slider / video / `volume` cookie in step, mute button too, not over the rest of the player, mute at 0 and unmute), a touchpad's small events (one step per 100 px), switch off, the settings carried over from 0.4.x's `player` once. twitch: the fixture copies twitch's react-owned range input and 7tv's whole-player wheel volume; only the volume tweak in the panel, ±5 % through twitch's own value tracker (video and saved `volume` in step), 7tv not doubling the step, no page scroll over the slider, nothing over the mute button or the rest of the player, muted, stops at 100 %; page errors.
- **background** (`tests/background`, on the release build): `tests/fixtures/player-worker.js` copies the calls and the hidden-tab quality drop of the player worker both sites share, with a short delay. on kick and on twitch: the quality drops with the tweak off (the default), stays with it on, also after the site updates the player config; nothing else in the config changes, the page's own config object neither; other workers' messages and transferred buffers pass unchanged; page errors.

the clip is a 300 s, 64×36 test pattern (long enough for resume's 30 s / 60 s limits), made with:

```
ffmpeg -f lavfi -i testsrc=size=64x36:rate=2:duration=300 -c:v libvpx-vp9 -b:v 8k -g 20 -pix_fmt yuv420p -map_metadata -1 -fflags +bitexact tests/fixtures/clip.webm
```

## live canary

```
node build.js --test
python tests/canary.py
```

opens the real kick.com (home, a live channel from the sidebar and one of its vods), read-only and logged out, and checks every `SEL` entry on its pages; then it closes the sidebar on the channel at 1600 px, narrows it to 960 px with the release build and checks that kick's desktop layout stays (kick still asks for 64rem, the css copy exists, no reload, the chat input keeps its width), then that the sidebar is still closed back at 1600 px; the same page runs with background quality on and checks that kick's player config still carries the flag and reaches the worker with it off. exit 1 means kick changed its markup or a check could not run (its line says which; the others still run); exit 2 means kick showed a bot check or refused a page (rate limit: a 429 with json instead of the page). `.github/workflows/canary.yml` runs it weekly and opens an issue when it fails.
