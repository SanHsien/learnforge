import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const packages = JSON.parse(readFileSync('package-lock.json')).packages;
const included = new Set(['tesseract.js', 'mammoth', 'pdfjs-dist']);
for (const name of included) {
  for (const dep of Object.keys(packages['node_modules/' + name].dependencies ?? {})) {
    // Browser bundles omit the Node fetch implementation and npm postinstall.
    if (!['node-fetch', 'opencollective-postinstall'].includes(dep)) included.add(dep);
  }
}
const lines = ['Browser dependency notices (including supporting packages).',
  'JSZip uses the MIT option reproduced in ThirdParty.txt.'];
for (const name of [...included].sort()) {
  const dir = 'node_modules/' + name;
  const {version, license} = packages[dir];
  assert.equal(JSON.parse(readFileSync(dir + '/package.json')).version, version);
  lines.push('\n----- ' + name + ' ' + version + ' (' + license + ') -----');
  if (name === 'jszip') continue;
  const files = readdirSync(dir).filter(file => /^(licen[sc]e|copying|notice)([-.]|$)/i.test(file));
  if (name === 'isarray') files.push('README.md');
  assert.ok(files.length, 'Missing notice for ' + name);
  for (const file of files) {
    let text = readFileSync(dir + '/' + file, 'utf8');
    if (name === 'isarray') {
      assert.ok(text.includes('(MIT)'));
      text = text.slice(text.indexOf('(MIT)'));
    }
    lines.push(text.trim().replace(/[ \t]*\r?$/gm, ''));
  }
}
const output = lines.join('\n') + '\n';
const target = 'windows/notices/Browser.txt';
if (process.argv.includes('--write')) writeFileSync(target, output);
else assert.ok(readFileSync(target, 'utf8').replaceAll('\r\n', '\n') === output,
  'Review browser dependencies and regenerate notices via node windows/browser-notices.mjs --write');
console.log(included.size + ' browser packages');
