import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync, statSync} from 'node:fs';

// Keep the packaging allowlist in sync with release.yml. Every tracked runtime
// file must ship, including newly added imports and source-data modules.
const roots = ['module.json', 'scripts', 'templates', 'styles', 'data/catalogs', 'data/macros', 'assets', 'lang', 'packs'];
// Archive also applies the directory attribute to everything under scripts/audits.
const tracked = execFileSync('git', ['ls-files', '-z', '--', ...roots], {encoding: 'utf8'})
  .split('\0').filter(file => !file.startsWith('scripts/audits/')).join('\0');
const attributes = execFileSync('git', ['check-attr', '--cached', '-z', '--stdin', 'export-ignore'],
  {input: tracked, encoding: 'utf8'}).split('\0');
const expected = [];
for (let i = 0; i + 2 < attributes.length; i += 3) {
  const file = attributes[i];
  if (attributes[i + 2] !== 'set') expected.push(file);
  else if (file.startsWith('packs/')) {
    assert.equal(statSync(file).size, 0, `Export-ignored compendium file is nonempty: ${file}`);
  }
}
const entries = new Set(readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter(Boolean));
const files = [...entries].filter(entry => !entry.endsWith('/'));
const missing = expected.filter(file => !entries.has(file));
const unexpected = files.filter(file => !expected.includes(file));
assert.equal(missing.length, 0, `Runtime files missing from archive: ${missing.join(', ')}`);
assert.equal(unexpected.length, 0, `Unexpected files in archive: ${unexpected.join(', ')}`);
assert.ok(files.includes('module.json') && files.includes('scripts/main.js'));
console.log(`Validated archive coverage: ${files.length} tracked runtime files.`);
