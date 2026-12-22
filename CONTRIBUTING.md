# contributing

userscript with small tweaks for kick.com and twitch.tv, one switch each, in one settings panel; usage and changelog in [README.md](README.md), why things are the way they are in [docs/decisions.md](docs/decisions.md), what's done and what's next in [docs/state.md](docs/state.md), what kick and twitch look like and what other tools do in [docs/research.md](docs/research.md).

## git and prs

- work on a branch, open a pr, squash-merge it once ci is green (title = pr title), then delete the branch.
- ci (`.github/workflows/tests.yml`) checks that `streamtweaks.user.js` and `kicktweaks.user.js` are what `src/` builds, runs `node --check` and every playwright suite on every pr, plus actionlint on the workflows.
- pin actions to a commit sha with the version as a comment (`uses: actions/checkout@<sha> # v7.0.1`).
- lasting decisions go into this file or `docs/` in the same pr that makes them.

## writing style: lowercase only

everything written in this repo is lowercase: commit messages, pr titles and bodies, issue and review comments, readmes and other docs, headings.
- this includes names and acronyms: kick, twitch, github, ci, pr, vod.
- keep the original case only where changing it would break something: code, identifiers, file names and paths, commands, env vars, urls, ui strings the script shows (`Reload kick to apply the changes`), and anything inside `backticks` or code blocks.
- commits: conventional commits, lowercase subject, e.g. `fix(player): restore volume after an ad`. the scope is the module id or `core`.

## repo-specific rules

### build

- edit `src/`, never the `*.user.js` files: `node build.js` writes `streamtweaks.user.js` and an identical `kicktweaks.user.js` by plain concatenation (header, then core, modules and start inside one function). no dependencies, no bundler.
- commit both built files with their sources: userscript managers install and update from the raw github url. installs from before the rename (0.4.x and older) check `kicktweaks.user.js` for updates; keep it, or they stop updating.
- module order in the settings panel is the `MODULES` list in `build.js`.
- `docs/settings.webp` is a real capture of the panel in a normal browser on kick, dark theme, default settings; no test page renders. re-capture when the panel changes.
- `docs/preview.webp` (kick at half width, without and with the script) sits in the dark frame all 13c37 demos share.
- `node build.js --test` also writes `tests/.build/streamtweaks.test.user.js` (gitignored): the core with the test modules from `tests/core/module.js` instead of the real ones; never ship those. module suites (`tests/<id>/suite.py`) run against the release build.

### modules

- one tweak = one file `src/modules/<id>.js` that calls `defineModule({ id, sites, name, hint, off, defaults, fields, load, clean, sync, start })` (documented in `src/core.js`).
- `id` is the storage key (`GM_getValue(id)`) and the css prefix (`kt-<id>-…`): never rename it, users' settings live under it.
- `sites` lists where it runs (`['kick']` by default, `'kick'` / `'twitch'`); the panel shows only the current site's modules. per-site differences inside one module go in a small adapter object keyed by `SITE` (see `src/modules/volume.js`), not in `if`s spread through the code.
- everything a module does happens inside `start(settings)`; nothing at load time. the core starts each module in its own `try`, so one broken module can't take the others down.
- a module returns `{ refresh }` when saved settings should apply without a reload; without it, saving changed settings asks for a reload.
- kick changes pages without reloading: react to page changes with `onRoute(fn)` (gets `page()`: home, channel, vod, clip or other) and to dom changes with `observe(fn)` (one shared observer, at most once per frame). never add a module's own `MutationObserver` on the whole document.
- tweaks that change how the player behaves default to off until they've been checked in the real browser for a release: `off: true` for a whole module, or a `false` in its `defaults`.
- no emotes, mod tools or ad blocking, and nothing kick's own chat settings already do (see [docs/decisions.md](docs/decisions.md)).

### selectors

- every selector lives in the `SEL` table in `src/core.js`, with the pages it must match on (`on`). modules use `$('key')` / `$$('key')`, never their own selectors for the site's markup. an entry for twitch has `site: 'twitch'`.
- select by id, `data-testid` (twitch: `data-a-target`), `aria-label` or element name. never by class: kick's classes are tailwind utilities and twitch's are generated, both change with every redesign.
- kick's markup is documented in [docs/research.md](docs/research.md); `tests/fixtures/kick.html` and `tests/fixtures/twitch.html` copy it. when kick changes its markup, change the research notes and the fixture first, then `SEL`.

### tests

- run `node build.js --test`, then every suite (all pass) before every push (setup in [tests/README.md](tests/README.md)).
- a bug fix comes with a check that fails without it; new behaviour comes with checks.
- the suites cannot see the real kick: `tests/canary.py` checks every kick `SEL` entry against kick.com (twitch entries are checked in the real browser) (weekly in ci, and by hand before a release), and user-facing changes are checked in the real browser before merging (see testing setup).

### releases

- never change `@namespace` (`https://github.com/13c37/kicktweaks`, kept through the rename) or a module `id`: managers identify the script by name + namespace and keep settings under them.
- every user-facing change bumps `@version` in `src/header.js` and adds a `### <version>` entry under `## changelog` in [README.md](README.md), in the same commit. userscript managers update from the raw github url (`@updateURL`), so a merge to `main` is a release.
- the changelog lists user-facing changes only, in plain words; no refactors, tests or ci.
- `.github/workflows/release.yml` turns a new `@version` on `main` into tag `v<version>` and a github release with that changelog entry as notes and the script attached. `0.0.x` versions are the unreleased bootstrap and get no tag. never tag or release by hand; a push without a version bump releases nothing.

### greasy fork

published as [script 610401](https://greasyfork.org/en/scripts/610401). it syncs from `https://raw.githubusercontent.com/13c37/streamtweaks/main/streamtweaks.user.js`, so a merged version bump reaches greasy fork without manual steps. the additional info syncs from `https://raw.githubusercontent.com/13c37/streamtweaks/main/GREASYFORK.md`; update that file when user-facing text changes. the push webhook syncs both files on every push to `main`, so a change to `GREASYFORK.md` alone needs no version bump.

### other extensions

7tv, nipahtv and kick enhancer are what most people already run (on twitch: 7tv, ffz, betterttv). streamtweaks must work next to them: check a change with them installed, and leave alone what they own (emotes, their own panels and buttons).

### testing setup

maintainer: violentmonkey on helium (chromium, windows), 1440p at 125 % and 1080p, with 7tv and kick enhancer installed; twitch with 7tv.

### related

- [xtweaks](https://github.com/13c37/xtweaks) is the same shape for x: build, core and settings panel come from there; port core fixes both ways.
- all of the author's scripts talk through one document event, `13c37:settings-open`: opening one settings panel closes the others. the name is a contract: change it in all scripts in the same release, never in one.
