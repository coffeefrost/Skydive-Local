import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Only these installations are eligible. Never resolve an app name from a prompt.
const apps = [
  ['finder', 'Finder', '/System/Library/CoreServices'],
  ['safari', 'Safari', '/Applications'],
  ['chrome', 'Google Chrome', '/Applications'],
  ['chatgpt', 'ChatGPT', '/Applications'],
  ['calculator', 'Calculator'],
  ['calendar', 'Calendar'],
  ['notes', 'Notes'],
  ['textedit', 'TextEdit'],
  ['mail', 'Mail'],
  ['music', 'Music'],
  ['pages', 'Pages', '/Applications'],
  ['preview', 'Preview'],
  ['reminders', 'Reminders'],
  ['maps', 'Maps'],
  ['word', 'Microsoft Word', '/Applications'],
  ['powerpoint', 'Microsoft PowerPoint', '/Applications'],
].map(([id, label, base = '/System/Applications']) => ({
  id, label, description: `Open ${label} on this Mac.`, group: 'Apps',
  target: path.join(base, `${label}.app`),
}));

function isDirectory(target, followLinks = false) {
  try {
    return (followLinks ? fs.statSync(target) : fs.lstatSync(target)).isDirectory();
  } catch {
    return false;
  }
}

function availableActions() {
  if (os.platform() !== 'darwin') return [];
  // Safari is a symlink to its system installation. Keep home folder targets literal.
  const actions = apps.filter(app => isDirectory(app.target, true));
  for (const label of ['Downloads', 'Documents', 'Desktop', 'Pictures']) {
    const target = path.join(os.homedir(), label);
    if (!isDirectory(target)) continue;
    actions.push({
      id: label.toLowerCase(), label, group: 'Folders', target,
      description: `Open ${label} in Finder.`,
    });
  }
  const downloads = actions.find(action => action.id === 'downloads');
  if (downloads) {
    actions.push({
      id: 'save-note', label: 'Save note', group: 'Notes', target: downloads.target,
      description: 'Create a new plain-text file in Downloads.',
    });
  }
  return actions;
}

export function macCatalog() {
  return availableActions().map(({id, label, description, group}) => ({id, label, description, group}));
}

async function saveNote(directory, text) {
  if (typeof text !== 'string' || !text.trim() || text.includes('\0')) {
    throw new Error('Enter plain text to save as a note.');
  }
  if (Buffer.byteLength(text, 'utf8') > 100_000) {
    throw new Error('Keep the note to 100,000 UTF-8 bytes or less.');
  }
  const stamp = new Date().toISOString().replaceAll(':', '-');
  const filename = `Skydive Note ${stamp}.txt`;
  try {
    await fs.promises.writeFile(path.join(directory, filename), text, {
      encoding: 'utf8', flag: 'wx', mode: 0o600,
    });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('That filename already exists. Try saving again.');
    if (error.code === 'ENOSPC') throw new Error('There is no space left on this Mac.');
    throw new Error('Could not save the note. Check access to Downloads.');
  }
  return {message: `Saved “${filename}” in Downloads.`};
}

export async function runMacAction(id, text) {
  const action = availableActions().find(item => item.id === id);
  if (!action) throw new Error('That action is unavailable on this Mac.');
  if (action.id === 'save-note') return saveNote(action.target, text);
  if (text != null && text !== '') throw new Error('Opening an app or folder does not take text.');

  await new Promise((resolve, reject) => {
    childProcess.execFile('/usr/bin/open', [action.target], {timeout: 10_000, shell: false}, error => {
      if (error) reject(new Error(`macOS could not open ${action.label}.`));
      else resolve();
    });
  });
  return {message: `Opened ${action.label}.`};
}
