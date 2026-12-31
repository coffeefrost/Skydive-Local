import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getCommandSuggestions,
  getTierTiming,
  normalizedToDesktopCoords,
  parseCommand,
  resolvePatchCell,
} from './commandEngine';
import { DEFAULT_SAFETY_RULES, evaluateActionSafety } from './safetyGate';
import type { PlannedAction } from './types';

test('normalizedToDesktopCoords clamps and scales by DPR', () => {
  const res = normalizedToDesktopCoords({ x: 0.5, y: 0.25 }, 1440, 900, 2);
  assert.equal(res.x, 720);
  assert.equal(res.y, 225);
  assert.equal(res.scaledX, 1440);
  assert.equal(res.scaledY, 450);

  const clamped = normalizedToDesktopCoords({ x: 1.5, y: -0.2 }, 1000, 500, 1);
  assert.equal(clamped.x, 1000);
  assert.equal(clamped.y, 0);
});

test('resolvePatchCell computes correct spatial patch index and center', () => {
  const cell = resolvePatchCell({ x: 0.51, y: 0.51 }, 10, 10);
  assert.equal(cell.col, 5);
  assert.equal(cell.row, 5);
  assert.equal(cell.index, 55);
  assert.ok(Math.abs(cell.centerX - 0.55) < 0.001);
});

test('parseCommand detects full-duplex interrupts immediately', () => {
  const result = parseCommand('stop');
  assert.equal(result.isInterrupt, true);
  assert.equal(result.actions[0].type, 'interrupt');
  assert.ok(result.parseLatencyUs >= 1);
});

test('parseCommand handles steering ("no, the other column")', () => {
  const result = parseCommand('no, the other column', { activeColumn: 'q3_revenue' });
  assert.equal(result.isSteering, true);
  assert.equal(result.isInterrupt, false);
  const last = result.actions[result.actions.length - 1];
  assert.equal(last.targetId, 'col_forecast');
});

test('parseCommand chains multi-step instructions with "then"', () => {
  const result = parseCommand('open mail then highlight draft then send email');
  assert.equal(result.isInterrupt, false);
  assert.ok(result.actions.some((a) => a.type === 'focus_app' && a.app === 'mail'));
  assert.ok(result.actions.some((a) => a.type === 'annotate_box'));
  assert.ok(result.actions.some((a) => a.type === 'send_email'));
});

test('getTierTiming ranks turbo fastest with 0ms move duration', () => {
  const std = getTierTiming('standard');
  const fast = getTierTiming('fastest');
  const turbo = getTierTiming('turbo');
  assert.equal(turbo.moveDurationMs, 0);
  assert.ok(turbo.targetApm > fast.targetApm);
  assert.ok(fast.targetApm > std.targetApm);
});

test('getCommandSuggestions matches prefixes and tokens', () => {
  const res = getCommandSuggestions('rev');
  assert.ok(res.includes('highlight revenue column'));
});

test('evaluateActionSafety allows harmless annotation immediately', () => {
  const action: PlannedAction = {
    id: 'a1',
    type: 'annotate_box',
    label: 'Highlight Q3 Revenue Column',
    rawCommand: 'highlight revenue column',
    x: 0.38,
    y: 0.46,
    createdAt: Date.now(),
  };
  const ev = evaluateActionSafety(action, DEFAULT_SAFETY_RULES);
  assert.equal(ev.decision, 'allow');
  assert.equal(ev.tier1Passed, true);
  assert.equal(ev.tier2Triggered, false);
});

test('evaluateActionSafety requires confirmation for outbound email and delete', () => {
  const emailAction: PlannedAction = {
    id: 'e1',
    type: 'send_email',
    label: 'Send outbound email',
    rawCommand: 'send email',
    x: 0.82,
    y: 0.8,
    createdAt: Date.now(),
  };
  const ev = evaluateActionSafety(emailAction, DEFAULT_SAFETY_RULES);
  assert.equal(ev.decision, 'confirm');
  assert.equal(ev.requiresConfirmation, true);
  assert.equal(ev.tier2Triggered, true);

  const sessionOverride = new Set(['send_email']);
  const overridden = evaluateActionSafety(emailAction, DEFAULT_SAFETY_RULES, [], sessionOverride);
  assert.equal(overridden.decision, 'allow');
  assert.equal(overridden.requiresConfirmation, false);
});

test('evaluateActionSafety hard-blocks credentials and shell injection', () => {
  const secretAction: PlannedAction = {
    id: 's1',
    type: 'type',
    label: 'Type secret',
    rawCommand: 'type my api key sk-12345',
    text: 'my api key sk-12345',
    x: 0.5,
    y: 0.5,
    createdAt: Date.now(),
  };
  const ev = evaluateActionSafety(secretAction, DEFAULT_SAFETY_RULES);
  assert.equal(ev.decision, 'block');
  assert.equal(ev.tier2Passed, false);
});

test('evaluateActionSafety Tier 2 blocks select-all followed by delete', () => {
  const now = Date.now();
  const history: PlannedAction[] = [
    {
      id: 'h1',
      type: 'key',
      label: 'Select all',
      rawCommand: 'select all files',
      x: 0.5,
      y: 0.5,
      createdAt: now - 500,
    },
  ];
  const delAction: PlannedAction = {
    id: 'd1',
    type: 'delete_file',
    label: 'Permanently delete selected file',
    rawCommand: 'delete draft',
    x: 0.8,
    y: 0.78,
    createdAt: now,
  };
  const ev = evaluateActionSafety(delAction, DEFAULT_SAFETY_RULES, history);
  assert.equal(ev.decision, 'block');
  assert.ok(ev.tier2Reason?.includes('select-all'));
});

test('evaluateActionSafety does not gate harmless focus_app step even if rawCommand names send email', () => {
  const focusStep: PlannedAction = {
    id: 'f1',
    type: 'focus_app',
    label: 'Focus Mail Client',
    rawCommand: 'send email',
    app: 'mail',
    x: 0.29,
    y: 0.06,
    createdAt: Date.now(),
  };
  const ev = evaluateActionSafety(focusStep, DEFAULT_SAFETY_RULES);
  assert.equal(ev.decision, 'allow');
  assert.equal(ev.requiresConfirmation, false);
});
