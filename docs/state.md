# state

streamtweaks (formerly kicktweaks): small, switchable kick.com and twitch.tv tweaks in one tested userscript. background in [research.md](research.md), choices in [decisions.md](decisions.md).

## now

- phase 0 done (0.0.1, unreleased): core ported from xtweaks with `SEL`, `page()`, `onRoute`, `observe`; fixture `tests/fixtures/kick.html`; core suite (45 checks); live canary green on home, a live channel and a vod (2026-12-11, no bot check from kick for headless chromium); readme, contributing, issue templates, tests / release / canary workflows.
- phase 1 done (0.1.0): module `player` (vod position kept over kick's 1024 px reload, quality remembered across tabs, optional scroll volume); player suite (22 checks); checked on real kick.com (vod resizes both ways, paused + theatre, vod → vod navigation). volume memory, unmute and keys dropped, kick has them; automatic theatre deferred (see decisions.md).
- phase 2 done (0.2.0): vod resume as a switch in `player` (positions per vod in `player:positions`, the 200 newest kept); scroll volume moved onto kick's own slider (mute button + slider only, step 1 / 2 / 5 / 10 %); player suite (40 checks); checked on real kick.com (resume in a new tab, `?t=` wins, scroll at 1 % and 5 % keeps kick's slider and `volume` cookie in step, nothing over the video). the ad path is covered by the fixture only, no ad played in the live runs.
- 0.3.0: `desktopLayout` switch in `player` (on by default): kick's desktop layout down to 640 px, so no reload and the full control bar in half-screen windows; compact controls for a narrow player. player suite (50 checks), canary checks the layout at 960 px; checked on real kick.com in chrome (live stream at 1100 / 1000 / 960 / 800 / 680 px: no reload, all 9 buttons, chat input full width; reload at 600 px as intended).
- 0.4.0: module `sidebar` (on by default): kick's sidebar keeps the open / closed state you picked over its breakpoint resets and reloads (`sidebar:state`); the turbopack hook moved to the core (`onExports`). sidebar suite (12 checks), canary checks it at 1600 → 960 → 1600 px; checked on real kick.com (closed at 1600 stays closed at 1100 / 700 / 1600 and after a reload, open at 1100 stays open at 1050 / 1600 and after a reload).
- 0.4.1: settings panel ported to xtweaks' autosave layout (`docs/settings-panel.md` there): no save button, reset asks twice, 600 px, full screen up to 600 px, focus trap. core suite (51 checks). scroll volume on by default (checked in the real browser since 0.2.0). the maintainer checked the panel in the real browser (2026-12-13).
- 0.5.0: renamed to streamtweaks, twitch added. scroll volume became its own module `volume` (kick and twitch), the panel shows the current site's modules; on twitch it works over the volume slider only. volume suite (28 checks, twitch fixture with react's value tracker and 7tv's wheel volume). checked on real twitch.tv with 7tv (one 5 % step, twitch saved it, 7tv didn't double it, no page scroll; 2026-12-17). left for the maintainer: the repo rename and greasy fork sync url (see needs the maintainer).
- 0.5.1 (2026-12-17): kick started nesting modules in its turbopack chunks, so the `onExports` hook missed `breakPoints` and the sidebar store (the canary caught it: chat input 22 px at 960 px, sidebar reopened). the hook now finds factories at any depth; the fixture uses the nested format; canary green again.
- 0.5.4 (2026-12-22): a touchpad's small wheel events add up to one step per 100 px; the panel takes over what another tab saved. unused `SEL` entries removed (chat, sidebar and channel content: no module used them). a canary check that can't run is reported by name and the others still run.
- 0.6.0 (2026-12-22): module `background` (kick and twitch, off by default): the player keeps its quality in a hidden tab; the core knows modules that start switched off (`off: true`). background suite (14 checks), the canary checks that kick's player config still has the flag. checked on real kick.com and twitch.tv in headless chrome with a faked hidden tab (720p kept over 75 s; without it 480 / 360 after 60 s). left for the maintainer: a really hidden tab and picture-in-picture, next to 7tv.
- next: nothing planned; the scope is the player (decisions.md). ideas go to issues.
- greasy fork: listed as script 610401 (2026-12-11), code and additional info synced from `main` by the push webhook (since 2026-12-12; 0.4.0 synced by hand before it).
- the maintainer's real-browser check of 0.4.0 passed (2026-12-12).

## plan

every phase is one pr, ends with a version bump and a release (`release.yml`), and is only done when its checks pass in ci **and** the real-browser checklist passes on kick.com with 7tv and kick-enhancer installed.

### dropped (2026-12-11)

chat tweaks, page cleanup, live latency / catch-up and watched-vod marks: out of scope, see decisions.md.

### after each phase

- update this file, the readme table and changelog, `GREASYFORK.md`.
- watch the canary and issues; a kick change gets a fixture update first, then the fix.

## needs the maintainer

- real-browser checks before releases.
- 0.6.0: a new `docs/settings.webp`, the panel has one more section.
- 0.5.0: rename the github repo to `13c37/streamtweaks` before merging (the new `@updateURL` points there), then change the greasy fork sync url to `https://raw.githubusercontent.com/13c37/streamtweaks/main/streamtweaks.user.js` (and `GREASYFORK.md`), and check that a tampermonkey install updates in place.
