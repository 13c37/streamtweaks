#!/usr/bin/env node
// builds streamtweaks.user.js by plain concatenation: header, then core, modules and start inside one function.
// no dependencies. `node build.js --check` fails if a committed script is not what the sources build.
// kicktweaks.user.js is the same script under the name before 0.5.0: installs from then update from that url and
// move to streamtweaks.user.js with the @updateURL of their next update. removing it strands them (docs/decisions.md).
// `node build.js --test` also writes tests/.build/streamtweaks.test.user.js: the core with the test modules
// (tests/core/module.js) in place of the real ones, so the core checks don't change when a tweak is added.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SRC = path.join(ROOT, 'src');
const OUTS = ['streamtweaks.user.js', 'kicktweaks.user.js'].map((file) => path.join(ROOT, file));
const TEST_OUT = path.join(ROOT, 'tests', '.build', 'streamtweaks.test.user.js');
// order of the settings panel
const MODULES = ['player', 'volume', 'background', 'sidebar'];

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n').trimEnd();
const indent = (text) => text.replace(/^(?=.)/gm, '  ');
const build = (modules = MODULES.map((m) => `src/modules/${m}.js`)) => {
  const files = ['src/core.js', ...modules, 'src/main.js'];
  const parts = files.map(read).map(indent);
  return `${read('src/header.js')}\n\n// built from src/ by build.js, edit the sources there\n\n(() => {\n  'use strict';\n\n${parts.join('\n\n')}\n})();\n`;
};
const built = build();

if (process.argv.includes('--check')) {
  for (const out of OUTS) {
    const current = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : '';
    if (current !== built) {
      console.error(`${path.basename(out)} is out of date: run \`node build.js\` and commit the result`);
      process.exit(1);
    }
    console.log(`${path.basename(out)} is up to date`);
  }
} else {
  for (const out of OUTS) fs.writeFileSync(out, built);
  console.log(`wrote ${OUTS.map((out) => path.basename(out)).join(' and ')} (${built.split('\n').length} lines)`);
  if (process.argv.includes('--test')) {
    fs.mkdirSync(path.dirname(TEST_OUT), { recursive: true });
    fs.writeFileSync(TEST_OUT, build(['tests/core/module.js']));
    console.log(`wrote ${path.relative(ROOT, TEST_OUT)}`);
  }
}
