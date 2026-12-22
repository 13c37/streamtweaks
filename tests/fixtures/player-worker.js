// a stand-in for the player worker kick and twitch share (amazon ivs), started in both fixtures by tests/background.
// it copies the calls the page posts ({ id, funcName, args }, config in `create` and `updatePlayerConfiguration`) and
// optimizeBackgroundPlayback: hidden for switchDelayMs, the quality drops, whatever was picked; visible, it comes back.
// the real delay is 60 s; modelled on both players in dec 2026 (docs/research.md).
let background = {};
let timer;
const calls = [];
const state = { quality: '1080p' };
const call = {
  create: (options, config) => { background = config.features.optimizeBackgroundPlayback; },
  updatePlayerConfiguration: (config) => { background = config.features.optimizeBackgroundPlayback; },
  setVisible: (visible) => {
    clearTimeout(timer);
    if (visible) state.quality = '1080p';
    else if (background.enabled) timer = setTimeout(() => { state.quality = '480p'; }, background.switchDelayMs);
  },
};
onmessage = ({ data }) => {
  if (data.ask) return postMessage({ ...state, background, calls });
  if (!data.funcName) return calls.push(data);
  calls.push(data.funcName);
  call[data.funcName]?.(...data.args);
};
