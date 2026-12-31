import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { macCatalog, runMacAction } from './mac.mjs';

function fixture(t) {
  const home = fs.mkdtempSync(new URL('./.mock-home-', import.meta.url));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  const downloads = path.join(home, 'Downloads');
  fs.mkdirSync(downloads);
  t.mock.method(os, 'homedir', () => home);
  t.mock.method(os, 'platform', () => 'darwin');
  t.mock.method(fs, 'statSync', target => ({
    isDirectory: () => target === '/Applications/Google Chrome.app',
  }));
  const open = t.mock.method(childProcess, 'execFile', (_cmd, _args, _opts, callback) => callback(null));
  return {home, downloads, open};
}

test('catalog describes installed apps and folders without exposing local paths', t => {
  const {home} = fixture(t);
  const entries = macCatalog();
  assert.deepEqual(entries.map(item => item.id), ['chrome', 'downloads', 'save-note']);
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry).sort(), ['description','group','id','label']);
  }
  entries[0].id = 'bogus';
  assert.equal(macCatalog()[0].id, 'chrome');
  fs.renameSync(path.join(home, 'Downloads'), path.join(home, 'Desktop'));
  fs.symlinkSync('Desktop', path.join(home, 'Downloads'));
  assert.deepEqual(macCatalog().map(item => item.id), ['chrome', 'desktop']);
});

test('use exactly the installed app or folder as the sole open argument', async t => {
  const {downloads, open} = fixture(t);
  assert.deepEqual(await runMacAction('chrome'), {message: 'Opened Google Chrome.'});
  await runMacAction('downloads', '');
  assert.deepEqual(open.mock.calls.map(call => call.arguments.slice(0, 3)), [
    ['/usr/bin/open', ['/Applications/Google Chrome.app'], {timeout: 10_000, shell: false}],
    ['/usr/bin/open', [downloads], {timeout: 10_000, shell: false}],
  ]);
});

test('unknown actions, paths, app arguments and non-macOS hosts cannot invoke open', async t => {
  const {open} = fixture(t);
  for (const id of ['safari', '__proto__', 'constructor', '../../x', 'https://example.org', ['chrome'], null]) {
    await assert.rejects(runMacAction(id), /unavailable/);
  }
  await assert.rejects(runMacAction('chrome', '--args'), /does not take text/);
  t.mock.method(os, 'platform', () => 'linux');
  assert.deepEqual(macCatalog(), []);
  await assert.rejects(runMacAction('chrome'), /unavailable/);
  assert.equal(open.mock.callCount(), 0);
});

test('replace open errors with a plain message', async t => {
  const {open} = fixture(t);
  open.mock.mockImplementation((_cmd, _args, _opts, callback) => callback(new Error('private details')));
  await assert.rejects(runMacAction('chrome'), {message: 'macOS could not open Google Chrome.'});
});

test('save UTF-8 text verbatim in one new private file without launching another app', async t => {
  const {downloads, open} = fixture(t);
  const text = '  🌅 Café\n../../example.txt\n$(echo hello)\n';
  const result = await runMacAction('save-note', text);
  const files = fs.readdirSync(downloads);
  assert.equal(files.length, 1);
  assert.match(files[0], /^Skydive Note [0-9TZ.-]+\.txt$/);
  assert.ok(result.message.includes(files[0]));
  const file = path.join(downloads, files[0]);
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  assert.equal(fs.lstatSync(file).mode & 0o777, 0o600);
  assert.equal(open.mock.callCount(), 0);
});

test('reject blank, binary and oversized notes before writing', async t => {
  const {downloads} = fixture(t);
  for (const text of [undefined, 12, [], '  \n ', 'foo\0bar', 'é'.repeat(50_001)]) {
    await assert.rejects(runMacAction('save-note', text), /plain text|UTF-8/);
  }
  assert.deepEqual(fs.readdirSync(downloads), []);
});

test('an existing file wins even if created immediately before writing', async t => {
  const {downloads} = fixture(t);
  const writeFile = fs.promises.writeFile;
  t.mock.method(fs.promises, 'writeFile', async (filename, text, options) => {
    assert.equal(path.dirname(filename), downloads);
    fs.writeFileSync(filename, 'original', {flag: 'wx'});
    return writeFile(filename, text, options);
  });
  await assert.rejects(runMacAction('save-note', 'replacement'), /already exists/);
  const [filename] = fs.readdirSync(downloads);
  assert.equal(fs.readFileSync(path.join(downloads, filename), 'utf8'), 'original');
});
