// ── test modules: only in tests/.build/streamtweaks.test.user.js (`node build.js --test`) ─────
// lets tests/core/suite.py check the core (panel, switches, storage, routes, dom observer) before any real
// tweak exists. never part of streamtweaks.user.js.
unsafeWindow.__kt = { page, SEL, routes: [], dom: 0, started: [] };
defineModule({
  id: 'test',
  name: 'test tweak',
  hint: 'a stand-in module for the core checks',
  defaults: { on: true, text: 'abc', pick: 'a', dep: false },
  fields: [
    ['things', [
      ['on', 'a switch', 'switch'],
      ['text', 'a text', 'text:placeholder', 'trimmed when saved'],
      ['pick', 'a choice', [['a', 'option a'], ['b', 'option b']]],
      ['dep', 'depends on the switch', 'switch'],
    ]],
  ],
  clean: (key, value) => (key === 'text' ? value.trim() : value),
  sync(inputs) { inputs.dep.disabled = !inputs.on.checked; },
  start(settings) {
    unsafeWindow.__kt.started.push({ ...settings });
    onRoute((info) => unsafeWindow.__kt.routes.push(info));
    observe(() => unsafeWindow.__kt.dom++);
  },
});
defineModule({
  id: 'broken',
  name: 'broken tweak',
  defaults: {},
  fields: [],
  start() { throw new Error('broken on purpose'); },
});
defineModule({
  id: 'optin',
  name: 'opt-in tweak',
  off: true,
  defaults: {},
  fields: [],
  start() { unsafeWindow.__kt.optin = true; },
});
defineModule({
  id: 'live',
  name: 'live tweak',
  hint: 'applies settings without a reload',
  defaults: { level: 'low' },
  fields: [['level', [['level', 'level', [['low', 'low'], ['high', 'high']]]]]],
  start(settings) {
    unsafeWindow.__kt.level = settings.level;
    return { refresh: () => { unsafeWindow.__kt.level = settings.level; } };
  },
});
