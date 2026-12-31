import test from 'node:test';
import assert from 'node:assert/strict';
import { runAliveEngine } from './aliveEngine';
import { runLiveBenchmarkSuite } from './benchmarkSuite';
import { INITIAL_DEMO_DESKTOP } from './storage';

test('aliveEngine handles tiny 1-word cues naturally', () => {
  const asia = runAliveEngine('asia', INITIAL_DEMO_DESKTOP, {});
  assert.equal(asia.trace.intent, 'inspect_row');
  assert.ok(asia.answer.includes('Asia Pacific'));

  const zip = runAliveEngine('zip', INITIAL_DEMO_DESKTOP, {});
  assert.equal(zip.trace.intent, 'search_file');
  assert.equal(zip.memoryUpdate.lastFileId, 'f4');

  const ops = runAliveEngine('ops', INITIAL_DEMO_DESKTOP, {});
  assert.equal(ops.trace.intent, 'search_email');
  assert.ok(ops.answer.includes('ops@northstar.example'));
});

test('aliveEngine supports greetings, small talk, calculator, and honest out-of-scope reply', () => {
  const hi = runAliveEngine('yo', INITIAL_DEMO_DESKTOP, {});
  assert.equal(hi.trace.intent, 'greeting');
  assert.ok(hi.answer.includes('$4,073,550'));

  const calc = runAliveEngine('450 + 125', INITIAL_DEMO_DESKTOP, {});
  assert.equal(calc.trace.intent, 'calculator');
  assert.ok(calc.answer.includes('575'));

  const weird = runAliveEngine('write a poem about cheese', INITIAL_DEMO_DESKTOP, {});
  assert.equal(weird.trace.intent, 'out_of_scope');
  assert.ok(weird.answer.includes('no LLM'));
});

test('aliveEngine handles live row creation, arithmetic transforms, and threshold filters', () => {
  const add = runAliveEngine('add Japan 500k 600k', INITIAL_DEMO_DESKTOP, {});
  assert.equal(add.trace.intent, 'add_row');
  const addAct = add.actions.find((a) => a.type === 'add_row')!;
  assert.equal(addAct.newRow?.q3Revenue, '$500,000');
  assert.equal(addAct.newRow?.variance, '+20.0%');

  const bump = runAliveEngine('bump q4 by 10%', INITIAL_DEMO_DESKTOP, {});
  assert.equal(bump.trace.intent, 'transform_sheet');
  assert.equal(bump.actions.find((a) => a.type === 'transform_sheet')?.transform?.value, 10);

  const filter = runAliveEngine('over 15%', INITIAL_DEMO_DESKTOP, {});
  assert.equal(filter.trace.intent, 'filter_rows');
  assert.equal(filter.actions.find((a) => a.type === 'filter_rows')?.filterRowIds?.length, 2);

  const top3 = runAliveEngine('top 3', INITIAL_DEMO_DESKTOP, {});
  assert.equal(top3.actions.find((a) => a.type === 'filter_rows')?.filterRowIds?.length, 3);
});

test('aliveEngine handles conversational ellipsis ("and q4?", "flip it", "again")', () => {
  const first = runAliveEngine('highest variance', INITIAL_DEMO_DESKTOP, {});
  const follow = runAliveEngine('and q4?', INITIAL_DEMO_DESKTOP, first.memoryUpdate);
  assert.equal(follow.trace.intent, 'find_extremum');
  assert.ok(follow.answer.includes('North America'));

  const sorted = runAliveEngine('sort by variance highest first', INITIAL_DEMO_DESKTOP, {});
  const flip = runAliveEngine('flip it', INITIAL_DEMO_DESKTOP, sorted.memoryUpdate);
  assert.equal(flip.actions.find((a) => a.type === 'sort_sheet')?.sortDir, 'asc');

  const again = runAliveEngine('again', INITIAL_DEMO_DESKTOP, first.memoryUpdate);
  assert.ok(again.answer.includes('Repeated'));
});

test('aliveEngine supports compound multi-step pipelines, file creation, and quick messaging', () => {
  const comp = runAliveEngine('sort by variance then top 2 then mark all read', INITIAL_DEMO_DESKTOP, {});
  assert.equal(comp.trace.intent, 'compound_plan');
  assert.ok(comp.actions.some((a) => a.type === 'sort_sheet'));
  assert.ok(comp.actions.some((a) => a.type === 'filter_rows'));
  assert.ok(comp.actions.some((a) => a.type === 'mark_emails_read'));

  const create = runAliveEngine('create roadmap.md', INITIAL_DEMO_DESKTOP, {});
  assert.equal(create.actions.find((a) => a.type === 'create_file')?.newFile?.name, 'roadmap.md');

  const msg = runAliveEngine('msg ops on my way', INITIAL_DEMO_DESKTOP, {});
  assert.equal(msg.actions.find((a) => a.type === 'compose_reply')?.replyBody, 'on my way');
});

test('all 10 live end-to-end benchmark tasks pass 10/10', () => {
  const report = runLiveBenchmarkSuite();
  const failed = report.results.filter((r) => !r.passed);
  assert.equal(report.passedTasks, report.totalTasks, `Failed tasks: ${failed.map((f) => `${f.id}: ${f.detail}`).join(', ')}`);
  assert.ok(report.totalElapsedMs < 50, `Expected suite < 50ms, got ${report.totalElapsedMs}ms`);
});
