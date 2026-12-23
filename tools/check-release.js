'use strict';
/* Runs every check a release needs. Exits with 1 if any of them fails.
   Usage: node tools/check-release.js [tag]
   With a tag (v3.1.173) it also verifies that the tag matches the app version. */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const APP = 'webos/fidelity';
const SERVICE = 'webos/services/com.webosflux.xuptertv.fidelity.service';
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const scripts = (dir) =>
  fs.readdirSync(path.join(root, dir)).filter((n) => n.endsWith('.js')).map((n) => dir + '/' + n);

function run(command, args, shell) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', shell: !!shell, maxBuffer: 64 * 1024 * 1024 });
  return { ok: result.status === 0, out: (result.stdout || '') + (result.stderr || '') + (result.error || '') };
}

function versions(tag) {
  const manifest = JSON.parse(read('version.json'));
  const version = manifest.version;
  const app = /APP_VERSION = "([^"]+)"/.exec(read(APP + '/js/app.js'));
  const html = read(APP + '/index.html').match(/\bv=?\d+\.\d+\.\d+/g) || [];
  const found = {
    'appinfo.json': JSON.parse(read(APP + '/appinfo.json')).version,
    'service package.json': JSON.parse(read(SERVICE + '/package.json')).version,
    'app.js': app && app[1],
  };
  html.forEach((text) => { found['index.html ' + text] = text.replace(/^v=?/, ''); });
  if (tag) found.tag = tag.replace(/^v/, '');
  const problems = Object.keys(found).filter((k) => found[k] !== version).map((k) => k + ' = ' + found[k]);
  if (manifest.ipkUrl.indexOf('/v' + version + '/') === -1) problems.push('ipkUrl = ' + manifest.ipkUrl);
  if (!manifest.builds || !manifest.builds[version]) problems.push('builds has no entry for ' + version);
  return { ok: !problems.length, out: 'version.json = ' + version + '\n' + problems.join('\n') };
}

const checks = [
  ['Versions match', () => versions(process.argv[2])],
  ['ES5 syntax (old TVs)', () => run('npx', ['--yes', 'acorn@8', '--ecma5', '--silent'].concat(scripts(SERVICE), scripts(APP + '/js')), true)],
  ['Project rules', () => run(process.execPath, ['scratch/verify_agents_rule.js'])],
  ['Tests', () => run(process.execPath, ['--test'].concat(
    fs.readdirSync(path.join(root, 'tests')).filter((n) => n.endsWith('.test.js')).map((n) => 'tests/' + n)))],
];

let failed = 0;
checks.forEach(([name, check]) => {
  const started = Date.now();
  const result = check();
  console.log((result.ok ? 'PASS  ' : 'FAIL  ') + name + ' (' + ((Date.now() - started) / 1000).toFixed(1) + ' s)');
  if (!result.ok) {
    failed++;
    console.log(result.out.slice(-6000));
  }
});
process.exit(failed ? 1 : 0);
