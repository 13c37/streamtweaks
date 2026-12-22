# research

what exists for kick.com, what users ask for, and what kick's page looks like. checked 2026-12-11; re-check before each phase.

## existing projects

| project | kind | state | what it does | takeaway |
|---|---|---|---|---|
| [nipahtv](https://github.com/Xzensi/NipahTV) | extension + userscript | active (dec 2026), 25 stars | emote menu, 7tv emotes, mod commands, message history | emotes and mod tools are covered. its open issues are our wishlist: automatic theater mode, resizable chat width, pause chat while scrolling, timestamps |
| [7tv](https://7tv.app) | extension | active | emotes, paints, chat | user runs it: must coexist |
| [sixem/kick-enhancer](https://github.com/sixem/kick-enhancer) (greasy fork 589209) | extension + userscript | active (oct 2026) | unhide viewer counts, uptime, hide discovery sections and gambling, hide front page autoplay, chat styling, chat stats, keep deleted messages, clip download | closest overlap. user runs it: must coexist, don't duplicate blindly |
| kickmods (firefox) | extension | jun 2026 | ±5 s buttons, auto theater, mod logs, client-side slow mode | auto theater asked for again |
| kicklab (firefox) | extension | jun 2026 | quality control, bandwidth saver, 3rd-party emotes, auto theater | quality lock is a recurring need |
| wesutil (firefox) | extension | oct 2026 | kick + twitch merged chat, dashboard theater | out of scope |
| [CxWatcher/Kick-Enhancer](https://github.com/CxWatcher/Kick-Enhancer) | userscript | stale (mar 2025) | chat overlay, auto 1080p, auto unmute | outdated: the needs (quality, unmute) are still open |
| [awe-Custom-BetterKick](https://github.com/awendorr/awe-Custom-BetterKick) | extension | jun 2026 | video filters, speed, adaptive catch-up, zoom | adaptive catch-up is the useful part |
| [jakubn11/kick-emotes](https://github.com/jakubn11/kick-emotes) (+ kick-fullscreen-chat, kick-quality-saver, kick-vod-resume, kick-chat-utils) | userscripts | active, safari-first | bttv/7tv/ffz emotes; separate scripts for quality, vod resume, fullscreen chat | proves demand for quality saver, vod resume, fullscreen chat, but split over many scripts and safari-only tested |
| kick left chat (greasy fork 550282) | userscript | apr 2026 | chat on the left | small, popular layout tweak |
| killing kick latency (575877), kick stream delay display (504074) | userscripts | 2025–2026 | latency display, catch-up button | latency is a real pain point |
| kick chat flusher legacy (476381) | userscript | abandoned | fullscreen chat overlay | fullscreen chat is unserved by a maintained script |

the gap: nobody ships **one maintained, tested, cross-browser userscript of small switchable tweaks** for kick, like twitch has with frankerfacez / bttv addons and youtube with improve youtube / youtube tweaks. everything is either emote-centric, extension-only, or a pile of single-purpose scripts.

## reported problems (kick itself)

- **changing the window size resets the stream / vod**: reproduced 2026-12-11, see "player behaviour" below. only crossing 1024 px reloads; fullscreen and theatre don't. vods fixed by the player module (0.1.0), the reload itself (and live streams) by keeping the desktop layout (0.3.0), see "layouts" below.
- quality falls back to auto in every new tab (kick-quality-saver, kicklab, cx enhancer all fix it). kick keeps it per tab, see below.
- player starts muted (cx enhancer auto unmute).
- live latency drifts; no catch-up (3 scripts).
- vods don't remember the position (kick-vod-resume).
- hidden viewer counts, gambling everywhere, autoplay on the front page, recommended channels in the sidebar (kick-enhancer).
- chat: no pause on hover/scroll, no width control, no left side, no fullscreen overlay (nipahtv issues, left chat, chat flusher).
- other: no theater mode by default (nipahtv issue, kickmods, kicklab).

## kick.com page (probed 2026-12-11, channel page, desktop, logged in)

- next.js app (`window.next`, no `__NEXT_DATA__`): client-side routing, so modules must follow url changes without a reload.
- player (checked live 2026-12-11, channel and vod pages alike): `div#injected-channel-player` › `div#injected-embedded-channel-player-video` › `div` › `video#video-player` (amazon ivs web player, `localStorage` keys `amazon_ivs_*`, `kick:player_device_id:v1`). channel pages also have a `<video-player>` custom element, but the `<video>` is not inside it: select `#video-player`, not `video-player video`. preroll ads play `static.kick.com/ads/…mp4` in the same `<video>`.
- stable hooks: `#channel-chatroom`, `#chatroom-messages` (messages are `[data-index]`), `#channel-content`, `#sidebar-wrapper`, `#mini-player-dock`, many `data-testid` (`sidebar-following-channel-n`, `sidebar-recommended-channel-n`, `channel-videos-tab`, `chatroom-messages`, `category-<name>`, …) and `aria-label` buttons (`Collapse chat`, `Collapse sidebar`, `Show active chatters`, `Expand leaderboard`).
- player behaviour (checked live 2026-12-11 with playwright, live channel and vod):
  - crossing the 1024 px breakpoint (either way) makes kick reload the stream: `abort`, `emptied`, `loadstart` on the same `video#video-player` node, while `#injected-channel-player` is replaced. a vod restarts at 0 and plays even if it was paused, and kick calls `play()` again a few seconds later; a live stream briefly drops to a low quality. resizes that stay on one side, fullscreen and theatre mode reload nothing.
  - quality lives in `sessionStorage['stream_quality']` (per tab): `"0"` = auto, otherwise the height (`"720"`, `"480"`, `"160"`). a value set before kick's player boots is used.
  - volume is kept by kick in the cookie `volume` (mute shows as 0), muted tiles in `tile_player_muted`.
  - controls appear on hover inside `#injected-channel-player`: `button[aria-label="Pause (space)"]`, `button[aria-label="Mute (m)"]`, `span[role=slider][aria-label=Volume]`, `[data-testid=video-player-pip]`, `video-player-clip`, `video-player-theatre-mode` (theatre hides `#sidebar-wrapper`, not kept across reloads), `video-player-fullscreen`, `button[aria-label=Quality]` (radix menu of `menuitemradio`: auto, 1080p60 needs login, 720p60, 480p, 360p, 160p), seek slider `Current video time`.
  - native keys: space, `m`, `t`, `f`, `←` (−10 s), `→` (+30 s).
  - the volume control is a radix slider: `button[aria-label^="Mute"]` and, in the same parent, a track `span[dir=ltr][data-orientation=horizontal]` › `span` › thumb `span[role=slider][aria-label=Volume]` (`aria-valuenow` 0–100, muted shows 0). it only exists while the mouse is over the player. a pointer press on the track sets the volume there and kick updates the thumb, `video.volume` and the `volume` cookie together; keyboard events on the thumb (synthetic or real arrow keys on the page) and setting `video.volume` directly leave the slider and the cookie behind. kick has no wheel handling of its own.
  - resume (checked 2026-12-11, logged out): kick doesn't resume vods by itself. `?t=<seconds>` starts a vod there (`?t=5m0s`, `?start=`, `#t=` don't). a vod of a stream that is still live has a growing duration. whether kick resumes for logged-in users (it posts to `web.kick.com/api/v1/stream/<uuid>/playback`) is not checked.
- layouts (checked live 2026-12-12): kick renders a desktop and a phone layout, switched at 64rem (1024 px) in three places, and each layout builds its own player, so crossing it reloads the stream. the phone player puts clip, quality and share in a top bar shown on tap and has no theatre button.
  - js: `matchMedia('(min-width: 64rem)')` and `'not all and (min-width: 64rem)'`.
  - css: tailwind `lg:`, as flat `@media (min-width:64rem)` / `@media not all and (min-width:64rem)` blocks in `@layer utilities` (layers: theme, base, components, utilities, properties, edge), in `assets.kick.com/main/_next/static/chunks/*.css?dpl=<deploy>`. those sheets send no cors headers (`cssRules` throws, a page `fetch` fails) and are `immutable` per url.
  - state: a viewport store fed by a `ResizeObserver`, `breakPoints = {mobile: 640, tablet: 768, desktop: 1024, desktopLarge: 1280}`, read on every resize; `useIsMobile()` (mobile or tablet) switches e.g. the chat footer, whose input shrinks to ~22 px if only js and css are moved. the bundles are turbopack: chunks push `[script, id, factory, …]` (since 2026-12 mostly `[script, [id, factory, …], id, factory]`, modules nested in an array) onto `globalThis.TURBOPACK` (an array until the runtime replaces it with `{push}`), and a factory exports with `ctx.s([name, kind, value, …])`.
  - ambient mode (kick's own, seen 2026-12-12): a colour glow around the player from a 32×18 `canvas` (`AmbientBleed`, `MainPlayerAmbientFrame`), behind feature flag `web-ambient-player` and only on the new player; the switch is in the player settings and is saved in localStorage `ambient_mode_enabled`.
  - the left sidebar (checked live 2026-12-12): a store (turbopack module exporting `useStore`, `useStoreApi`, `useSidebarContext`, `Provider`) with `state` `"open"` / `"closed"`, `updateSidebar(state, animate)` and `toggleSidebar()` (kick's « / » button, `aria-label` `Collapse sidebar` / `Expand sidebar`). an effect calls `updateSidebar({desktopLarge: "open", desktop / tablet / mobile: "closed"}[breakpoint], false)` on load and on every breakpoint name change, so a pick lasts only until the window crosses 1280 px (or 1024 px), and nothing is saved across reloads. between 1024 and 1280 px an open sidebar lies over the page; from 1280 px it pushes the page. 56 px collapsed, 256 px open.
  - moving all three to 40rem (640 px) keeps the desktop page and its player down to 640 px with no reload. the desktop control bar needs ~530 px, the player next to chat gets 564 px at 960 px and 404 px at 800 px.
- vod links: take them from the page (`a[data-testid=media-card-thumbnail]` on `/<slug>/videos`). `/api/v2/channels/<slug>/videos` lists `video.uuid`s that are a 404 for some channels (checked 2026-12-11); the working ids are ulid-like (`01a2…`).
- kick keeps chat settings in `localStorage['chatroom-user-preferences']` (font size, spacing, timestamps, leaderboard, banner): don't duplicate those settings.
- class names are tailwind utility soup: never select by class; use ids, `data-testid`, `aria-label`, element names.

## quality in hidden tabs, kick and twitch (checked 2026-12-22)

- both sites run amazon's ivs player core. since web sdk 1.45.0 it can lower the quality in a hidden tab: after `switchDelayMs` (60 s) it takes the best sd quality, in auto and with a picked quality, and goes back when the tab is seen again. amazon ships it off ([release notes](https://docs.aws.amazon.com/ivs/latest/LowLatencyUserGuide/release-notes.html), [optimizing background playback](https://docs.aws.amazon.com/ivs/latest/LowLatencyUserGuide/web-getting-started.html)).
- both sites switch it on: kick in `create({ optimizeBackgroundPlayback: { enabled: true, switchDelayMs: 6e4 } })`, twitch in its player core's defaults (`enabled: true, maxPixelArea: 230400`, that is 640×360).
- the page posts `{ id, funcName, args }` to the player's `Worker`; the config (`features.optimizeBackgroundPlayback`) is an argument of `create` and `updatePlayerConfiguration`, `setVisible` follows `visibilitychange`.
- measured live, logged out, 720p picked, `document.hidden` faked and `visibilitychange` sent: after 60 s kick went from 720 to 480 and twitch from 720 to 360; with the flag off both stayed at 720.
- who asks for it: [twitch - disable automatic video downscale](https://greasyfork.org/en/scripts/383093) (34,600 installs), [twitch - keep tab active](https://greasyfork.org/en/scripts/553862), [kick keep quality](https://greasyfork.org/en/scripts/603123) (picture-in-picture). on twitch frankerfacez's player code has a `player.force-visible` setting that hides the hidden tab from the player; nothing for it was found in 7tv and betterttv. kick has only single scripts.

## what else player users ask for (checked 2026-12-22)

| wish | source | who has it |
|---|---|---|
| audio compressor / normalizer | [7tv 598](https://github.com/SevenTV/Extension/issues/598), 20 reactions, open since 2023 | frankerfacez (twitch), [kick & youtube audio maximizer](https://greasyfork.org/en/scripts/536893) |
| reload the player by itself after an error | [frankerfacez 1489](https://github.com/FrankerFaceZ/FrankerFaceZ/issues/1489), [twitch auto reload on error 2000](https://greasyfork.org/en/scripts/541294) | frankerfacez has a reset button |
| automatic theatre mode | [nipahtv 238](https://github.com/Xzensi/NipahTV/issues/238), [kick auto theatermode](https://greasyfork.org/en/scripts/573210) | betterttv (twitch) |
| middle click mutes | [twitch](https://greasyfork.org/en/scripts/501777), [kick](https://greasyfork.org/en/scripts/573220) | frankerfacez (twitch) |

## twitch.tv page (probed 2026-12-17, live channel, desktop, logged in, 7tv installed)

- react app with client-side routing; markup hooks are `data-a-target` attributes, class names are generated (`ScRange…`, `ScCoreButton…`): never select by class.
- volume control: mute button `[data-a-target="player-mute-unmute-button"]`, then `input[type="range"][data-a-target="player-volume-slider"]` (min 0, max 1, step 0.01, `aria-valuenow` 0–100 and 0 while muted) inside a wrapper div. both only exist on player pages; the slider widens on hover.
- the slider is a react-controlled input: setting `.value` directly is undone by react's value tracker. the native `HTMLInputElement.prototype` value setter plus a bubbling `input` event goes through twitch's handler, which sets `video.volume`, unmutes and saves `localStorage.volume` (a plain number string, e.g. `0.05`); mute is `localStorage['video-muted']` (`{"default":true}`).
- twitch has no wheel handling of its own. 7tv's whole-player scroll volume doesn't get the event when a capture-phase handler on the document stops it, so it adds no second step (checked live: one wheel tick over the slider = one 5 % step, the page didn't scroll).
