// ── background: keeps the picked quality while the tab is hidden ───────────
// kick and twitch run the same player (amazon ivs). 60 seconds after its tab is hidden (another tab in front, the window
// minimised or covered, also while picture-in-picture shows it) the player drops to 480p (kick) or 360p (twitch), whatever
// quality was picked, and goes back once the tab is seen again (docs/research.md). amazon ships that switched off, both
// sites switch it on with `features.optimizeBackgroundPlayback` in the config the page posts to the player's worker.
// only that flag is changed on its way to the worker. the page still knows that it is hidden, so what the sites count
// and pause in hidden tabs stays as it is.
defineModule({
  id: 'background',
  sites: ['kick', 'twitch'],
  name: 'background quality',
  hint: `keeps the quality when the tab is hidden, also for picture-in-picture: ${SITE} lowers it after a minute. uses more data`,
  off: true,
  defaults: {},
  fields: [],
  start() {
    const keep = (config) => {
      const features = config?.features;
      if (!features?.optimizeBackgroundPlayback?.enabled) return config;
      // a copy: the page keeps its own config object
      return { ...config, features: { ...features, optimizeBackgroundPlayback: { ...features.optimizeBackgroundPlayback, enabled: false } } };
    };
    const worker = unsafeWindow.Worker.prototype;
    const post = worker.postMessage;
    // the player's calls are { id, funcName, args }; the config is an argument of `create` and `updatePlayerConfiguration`
    worker.postMessage = function (message, ...rest) {
      if (message && typeof message.funcName === 'string' && Array.isArray(message.args)) {
        const args = message.args.map(keep);
        if (args.some((arg, i) => arg !== message.args[i])) message = { ...message, args };
      }
      return post.call(this, message, ...rest);
    };
  },
});
