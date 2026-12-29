# streamtweaks

a userscript with small tweaks for kick.com and twitch.tv. on both sites you can scroll over the volume slider to change the volume, and keep the quality while the tab is hidden. on kick, streams no longer reload and vods no longer restart when you resize or snap the window, half-screen windows keep the full desktop player, and the sidebar stays open or closed as you left it.

every tweak has its own switch in one settings panel. works next to 7tv, nipahtv and kick enhancer. formerly kicktweaks: existing installs update to it by themselves and keep their settings.

[![tests](https://github.com/13c37/streamtweaks/actions/workflows/tests.yml/badge.svg)](https://github.com/13c37/streamtweaks/actions/workflows/tests.yml)
[![greasy fork version](https://img.shields.io/greasyfork/v/610401?label=greasy%20fork)](https://greasyfork.org/en/scripts/610401)
[![greasy fork installs](https://img.shields.io/greasyfork/dt/610401?label=installs)](https://greasyfork.org/en/scripts/610401)
[![license: mit](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

![kick in a half-width window: without streamtweaks it switches to the phone layout, with it the full player and the chat stay side by side](docs/preview.webp)

| tweak | site | what it does |
|---|---|---|
| **scroll volume** | kick, twitch | scroll over the volume slider (on kick also the mute button) to change the volume, in steps of 1, 2, 3, 4, 5 or 10 %, like on youtube: only there, not over the whole player, and the page doesn't scroll while you do it |
| **player** | kick | keeps kick's desktop layout down to 640 px wide, so a half-snapped window keeps all player buttons and the stream doesn't reload (kick switches to its phone layout below 1024 px); keeps a vod's position (and pause) when kick still reloads the player; a vod continues where you stopped, also after closing the tab (a link with `?t=` wins); new tabs start with the quality you picked last |
| **background quality** | kick, twitch | off by default. keeps the quality you picked while the tab is hidden, minimised or only shown as picture-in-picture: after a minute kick lowers it to 480p and twitch to 360p, even if you picked one yourself. uses more data |
| **sidebar** | kick | keeps kick's left sidebar open or closed as you left it: kick opens or closes it by itself when the window crosses 1280 px, and forgets your choice on reload |

## install

1. install a userscript manager: [violentmonkey](https://violentmonkey.github.io/), [tampermonkey](https://www.tampermonkey.net/) or [scriptcat](https://docs.scriptcat.org/en/).
2. chrome / edge only: open `chrome://extensions` (or `edge://extensions`), open your manager's **details** and enable **allow user scripts** (on older versions: turn on **developer mode** instead). without this, manifest v3 browsers don't run userscripts.
3. install the script from **[greasy fork](https://greasyfork.org/en/scripts/610401)** or from the [latest github release](https://github.com/13c37/streamtweaks/releases/latest/download/streamtweaks.user.js), then reload kick.com or twitch.tv.

updates arrive automatically through your userscript manager.

## usage

settings: userscript manager menu on kick.com or twitch.tv → **settings**. the panel shows the tweaks for the site you're on; settings are shared between both sites. every tweak has a switch at the top of its section; switching one on or off takes effect after reloading the page. changes save as you make them, **reset to defaults** asks once more before it resets, and `esc` closes it. the panel follows the site's dark / light theme.

<img src="docs/settings.webp" alt="the streamtweaks settings panel" width="300">

## troubleshooting

- **nothing happens**: the script isn't running. check that it is enabled for kick.com / twitch.tv in the manager and, on chrome / edge, that **allow user scripts** is on (install step 2).
- **a tweak does nothing, the others work**: it may be switched off in the settings. a tweak that fails logs an error and leaves the others running.
- **scroll volume on twitch changes by more than one step**: another extension also turns the wheel into volume (7tv: **whole-player scroll volume**). over the slider streamtweaks takes the wheel first; elsewhere the other extension still works.
- **something broke after a site update**: the site changed its page. [open an issue](https://github.com/13c37/streamtweaks/issues/new/choose) with the url and your other extensions.
- **debug**: open devtools (`f12`) → console and filter for `[streamtweaks]`.

## changelog

### 0.6.1

- vod resume (kick): the saved place is no longer lost when a resize makes kick restart the vod while "keep the position" is off
- kick: opening another vod from a vod page no longer starts it at the time of the one you came from
- quality (kick): reloading an older tab no longer replaces the quality you picked last in another tab

### 0.6.0

- background quality (new, kick and twitch, off by default): the stream keeps its quality while the tab is hidden, also in picture-in-picture. both sites lower it after a minute, to 480p on kick and 360p on twitch, even if you picked a quality yourself. it uses more data, so switch it on in the settings and reload

### 0.5.4

- scroll volume: a touchpad no longer jumps to 0 or 100 %. its many small scroll events now add up to one step per mouse-wheel notch
- settings: changes made in another open tab are no longer undone by the next change in this one

### 0.5.3

- scroll volume: 3 % and 4 % steps to choose from too.
- lighter script description.

### 0.5.2

- shorter, lowercase script description.

### 0.5.1

- player and sidebar: work again after a kick update. half-screen windows kept the desktop player but the chat input shrank to a sliver, and the sidebar no longer stayed open or closed as you left it

### 0.5.0

- renamed from kicktweaks to **streamtweaks**, one script for kick and twitch. installs of kicktweaks update to it by themselves and keep their settings
- twitch (new): scroll over twitch's volume slider to change the volume, like on youtube: only over the slider, not the whole player, and the page doesn't scroll. the step is shared with kick
- scroll volume is its own tweak now, with its own switch (it was part of **player**); your switch and step carry over
- the settings panel shows only the tweaks for the site you're on

### 0.4.1

- settings: changes save as you make them, without a save button; **reset to defaults** asks once more first. the panel matches the author's x.com scripts: the title links the repo, "maintained by 13c37" in the footer, 600 px wide, full screen on small windows, and `tab` stays inside it
- player: scroll volume (scroll over the mute button or volume slider) is now on by default

### 0.4.0

- sidebar (new): kick's left sidebar stays open or closed as you left it, also when the window is resized (kick opened it again from 1280 px wide and closed it below) and after reloading kick

### 0.3.1

- settings: the header says "by 13c37" with a link to the repo, and "reset to defaults" is red

### 0.3.0

- player: kick's desktop layout stays down to 640 px wide (kick switches to its phone layout below 1024 px). snapping or resizing the window no longer reloads the stream, and a half-screen window keeps all player buttons (clip, theatre, quality, …); a narrow player gets smaller buttons. switch: **keep the desktop layout in small windows**
- the script now asks to connect to `assets.kick.com`: it reads kick's stylesheets there for the layout switch (nothing is sent)

### 0.2.0

- player: vods continue where you stopped, also after closing the tab or days later (the last 200 vods; not in the first 30 s or the last minute; a link with `?t=` wins; ads are skipped)
- player: scroll volume now moves kick's own volume slider, so the slider and the volume kick remembers stay in step; it works over the mute button and the slider only, not the whole player, with a step of 1, 2, 5 or 10 % (5 % by default)
- settings: links in the panel are underlined on hover only, as intended (a css typo underlined them always)

### 0.1.0

- player: a vod no longer restarts from the beginning when the window crosses 1024 px wide (snapping, resizing, devtools); it keeps its position, speed and pause
- player: new tabs start with the quality you picked last (kick forgets it per tab)
- player: scroll over the player to change the volume (off by default)

### 0.0.1

- not released: the core (settings panel, one switch per tweak, page detection for kick's single-page navigation)

## credits

ideas and reported problems collected from the kick tweak scripts and extensions listed in [docs/research.md](docs/research.md). no code is copied from them.

## license

[mit](LICENSE)
