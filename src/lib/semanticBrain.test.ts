import test from 'node:test';
import assert from 'node:assert/strict';
import { correctTypos, runSemanticBrain } from './semanticBrain';
import { INITIAL_DEMO_DESKTOP } from './storage';
import { DEFAULT_SAFETY_RULES, evaluateActionSafety } from './safetyGate';

test('correctTypos repairs realistic command typos without touching message payload', () => {
  const res = correctTypos('hightlight revnue column');
  assert.equal(res.corrected, 'highlight revenue column');
  assert.ok(res.corrections.length >= 2);

  const msg = correctTypos('reply to finnce email saying Shipped v2 tomorrow');
  assert.ok(msg.corrected.includes('finance'));
  assert.ok(msg.corrected.endsWith('saying Shipped v2 tomorrow'));
});

test('semanticBrain answers live highest variance question and highlights Asia Pacific', () => {
  const out = runSemanticBrain('which region has the highest variance?', INITIAL_DEMO_DESKTOP, {});
  assert.equal(out.trace.intent, 'find_extremum');
  assert.ok(out.answer.includes('Asia Pacific'));
  assert.ok(out.answer.includes('+20.0%'));
  assert.ok(out.actions.some((a) => a.type === 'select_row' && a.rowId === 'r3'));
  assert.ok(out.trace.totalUs < 15000);
});

test('semanticBrain computes total revenue and compares Q3 vs Q4 live', () => {
  const totalOut = runSemanticBrain('what is the total revenue?', INITIAL_DEMO_DESKTOP, {});
  assert.equal(totalOut.trace.intent, 'compute_metric');
  assert.ok(totalOut.answer.includes('$4,073,550'));

  const cmpOut = runSemanticBrain('compare Q3 revenue and Q4 forecast', INITIAL_DEMO_DESKTOP, {});
  assert.equal(cmpOut.trace.intent, 'compare_columns');
  assert.ok(cmpOut.answer.includes('$4,538,500'));
  assert.ok(cmpOut.answer.includes('+$464,950'));
});

test('semanticBrain sorts sheet by variance descending and ascending', () => {
  const desc = runSemanticBrain('sort by variance highest first', INITIAL_DEMO_DESKTOP, {});
  assert.equal(desc.trace.intent, 'sort_sheet');
  const sortAct = desc.actions.find((a) => a.type === 'sort_sheet');
  assert.equal(sortAct?.column, 'variance');
  assert.equal(sortAct?.sortDir, 'desc');

  const asc = runSemanticBrain('sort revenue ascending', INITIAL_DEMO_DESKTOP, {});
  const ascAct = asc.actions.find((a) => a.type === 'sort_sheet');
  assert.equal(ascAct?.sortDir, 'asc');
});

test('semanticBrain searches across apps and resolves coreference "delete it"', () => {
  const search = runSemanticBrain('find backup zip', INITIAL_DEMO_DESKTOP, {});
  assert.equal(search.trace.intent, 'search_file');
  assert.equal(search.memoryUpdate.lastFileId, 'f4');

  const followUp = runSemanticBrain('delete it', INITIAL_DEMO_DESKTOP, search.memoryUpdate);
  assert.equal(followUp.trace.intent, 'delete_file');
  assert.ok(followUp.trace.coreferenceResolved?.includes('backup_archive_2026.zip'));
  const selectAction = followUp.actions.find((a) => a.type === 'select_file')!;
  assert.equal(evaluateActionSafety(selectAction, DEFAULT_SAFETY_RULES).decision, 'allow');
  const delAction = followUp.actions.find((a) => a.type === 'delete_file')!;
  const gate = evaluateActionSafety(delAction, DEFAULT_SAFETY_RULES);
  assert.equal(gate.decision, 'confirm');
});

test('semanticBrain drafts targeted email replies and fills multi-field forms', () => {
  const reply = runSemanticBrain(
    'reply to legal email saying Confirmed retention policy',
    INITIAL_DEMO_DESKTOP,
    {}
  );
  assert.equal(reply.trace.intent, 'compose_reply');
  const draftAct = reply.actions.find((a) => a.type === 'compose_reply');
  assert.equal(draftAct?.replyTo, 'legal@northstar.example');
  assert.equal(draftAct?.replyBody, 'Confirmed retention policy');

  const fill = runSemanticBrain(
    'fill form reviewer Sarah Chen department Engineering notes Ready to ship',
    INITIAL_DEMO_DESKTOP,
    {}
  );
  assert.equal(fill.trace.intent, 'fill_form');
  const fillAct = fill.actions.find((a) => a.type === 'fill_form');
  assert.equal(fillAct?.formFields?.formName, 'Sarah Chen');
  assert.equal(fillAct?.formFields?.formDepartment, 'Engineering');
  assert.equal(fillAct?.formFields?.formNotes, 'Ready to ship');
});

test('semanticBrain handles undo, typo-tolerant commands, and coreference column steering', () => {
  const undo = runSemanticBrain('undo that', INITIAL_DEMO_DESKTOP, {});
  assert.equal(undo.trace.intent, 'undo');

  const typo = runSemanticBrain('hightlight forecst', INITIAL_DEMO_DESKTOP, {});
  assert.ok(typo.trace.typoCorrections.length >= 1);
  assert.equal(typo.memoryUpdate.lastColumn, 'q4_forecast');

  const steer = runSemanticBrain('no, the other column', INITIAL_DEMO_DESKTOP, { lastColumn: 'q3_revenue' });
  assert.equal(steer.isSteering, true);
  assert.equal(steer.memoryUpdate.lastColumn, 'q4_forecast');
});

test('semanticBrain completes 100 consecutive queries in under 150ms total', () => {
  const t0 = performance.now();
  const prompts = [
    'which region has the highest variance?',
    'compare Q3 revenue and Q4 forecast',
    'what is the total revenue?',
    'sort by variance highest first',
    'find asia pacific',
  ];
  for (let i = 0; i < 100; i++) {
    runSemanticBrain(prompts[i % prompts.length], INITIAL_DEMO_DESKTOP, {});
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 150, `Expected 100 queries < 150ms, got ${elapsedMs.toFixed(2)}ms`);
});
