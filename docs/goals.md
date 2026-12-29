# goals

working means: every tweak a user switched on does its job on kick and twitch as they are today, and nobody has to report a breakage first.

| part | number | today | target | how to measure |
|---|---|---|---|---|
| **whole project** | page checks of the kick canary that find everything they need | not measured: on 2026-12-29 home and channel passed, then kick showed a bot check and the rest did not run | all | `python tests/canary.py`, count `PASS`; `BLOCKED` means not measured |
| breakage | open reports of something broken | 0 (2026-12-29) | 0 | `gh issue list -R 13c37/streamtweaks --state open` |
| live check | tweaks of the released version seen working on the real kick and twitch | not measured: needs one pass per tweak and site in the real browser | all, before each release | the built script in violentmonkey, tick off each tweak per site |
