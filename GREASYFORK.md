**small tweaks for kick.com and twitch.tv**: scroll over the volume slider to change the volume, youtube-style; keep the quality while the tab is hidden; on kick, streams no longer reload and vods no longer restart when you resize or snap the window, half-screen windows keep the full desktop player, and the sidebar stays open or closed as you left it. each tweak has its own switch in one settings panel. works next to 7tv, nipahtv and kick enhancer. formerly kicktweaks.

<img src="https://raw.githubusercontent.com/13c37/streamtweaks/main/docs/preview.webp" alt="kick in a half-width window: without streamtweaks it switches to the phone layout, with it the full player and the chat stay side by side" width="1312">

<img src="https://raw.githubusercontent.com/13c37/streamtweaks/main/docs/settings.webp" alt="the streamtweaks settings panel" width="300">

### what you get
- **scroll volume** (kick, twitch): scroll over the volume slider to change the volume (1–5 or 10 % per step), only there and not over the whole player, and the page doesn't scroll meanwhile
- **player** (kick): kick's desktop layout down to 640 px wide, so no reload and all player buttons in a half-screen window; a vod keeps its position when kick still reloads the player; a vod continues where you stopped, also after closing the tab; new tabs start with your last quality
- **background quality** (kick, twitch, off by default): keeps the quality while the tab is hidden, also in picture-in-picture; after a minute kick lowers it to 480p and twitch to 360p. uses more data
- **sidebar** (kick): stays open or closed as you left it, also after resizing the window or reloading kick
- **one switch per tweak**: turn off what you don't need

### usage
- settings: userscript manager menu → **settings**. it shows the tweaks for the site you're on. switching a tweak on or off takes effect after reloading the page
- the script asks to connect to `assets.kick.com`: it reads kick's stylesheets for the layout switch, nothing is sent

source, changelog & bug reports: [github.com/13c37/streamtweaks](https://github.com/13c37/streamtweaks)
