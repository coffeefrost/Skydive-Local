import {
  BrainMemory,
  BrainTrace,
  DemoDesktopState,
  ExecutionTier,
  PlannedAction,
} from './types';
import { BrainResult, correctTypos, countScreenGraphNodes, editDistance, runSemanticBrain } from './semanticBrain';

type ColumnKey = 'region' | 'q3_revenue' | 'q4_forecast' | 'variance';

function nowPerf(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function makeId(prefix: string, seed: number): string {
  return `${prefix}-${seed}-${Math.floor(Math.random() * 100000)}`;
}

export function parseLooseNumber(raw: string): number {
  const cleaned = raw.replace(/[$,\s+]/g, '').toLowerCase();
  const mult = cleaned.endsWith('m')
    ? 1_000_000
    : cleaned.endsWith('k')
    ? 1_000
    : 1;
  const num = parseFloat(cleaned.replace(/[mk%]$/, ''));
  return Number.isFinite(num) ? num * mult : NaN;
}

function fmtMoney(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function fmtPct(n: number): string {
  return `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
}

function rowY(idx: number): number {
  return Math.min(0.76, Math.max(0.28, 0.315 + idx * 0.064));
}

function colFromText(text: string): ColumnKey | undefined {
  const l = text.toLowerCase();
  if (/\b(?:variance|growth|var|delta|pct|percent|margin|rate|change)\b/.test(l)) return 'variance';
  if (/\b(?:forecast|q4|proj|projected|next|future|target)\b/.test(l)) return 'q4_forecast';
  if (/\b(?:revenue|rev|q3|sales|income|earned|curr|current)\b/.test(l)) return 'q3_revenue';
  if (/\b(?:region|country|area|market|name|zone|territory)\b/.test(l)) return 'region';
  return undefined;
}

function colLabel(col: ColumnKey): string {
  return col === 'q3_revenue'
    ? 'Q3 Revenue'
    : col === 'q4_forecast'
    ? 'Q4 Forecast'
    : col === 'variance'
    ? 'Variance'
    : 'Region';
}

type RowMatch = { row: DemoDesktopState['sheetRows'][0]; idx: number; score: number };

function findMatchingRow(text: string, desktop: DemoDesktopState): RowMatch | null {
  const l = text.toLowerCase();
  let best: RowMatch | null = null;
  for (let idx = 0; idx < desktop.sheetRows.length; idx++) {
    const row = desktop.sheetRows[idx];
    const rLow = row.region.toLowerCase();
    let score = 0;
    if (l.includes(rLow)) score = 1.0;
    else {
      const words = rLow.split(/\s+/);
      const hits = words.filter((w) => l.includes(w) || (w.length >= 4 && l.split(/\s+/).some((tw) => tw.length >= 4 && editDistance(tw, w) <= 1))).length;
      if (hits > 0) score = hits / words.length;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { row, idx, score };
    }
  }
  return best && best.score >= 0.5 ? best : null;
}

type FileMatch = { file: DemoDesktopState['files'][0]; score: number };

function findMatchingFile(text: string, desktop: DemoDesktopState): DemoDesktopState['files'][0] | null {
  const l = text.toLowerCase();
  let best: FileMatch | null = null;
  for (const file of desktop.files) {
    const base = file.name.toLowerCase().replace(/[_.]/g, ' ');
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    let score = 0;
    if (l.includes(file.name.toLowerCase())) score = 1;
    else if (ext && new RegExp(`\\b${ext}\\b`).test(l)) score = 0.85;
    else {
      const tokens = base.split(/\s+/).filter((t) => t.length >= 3);
      const hits = tokens.filter((t) => l.includes(t)).length;
      if (hits > 0) score = hits / Math.max(1, tokens.length);
    }
    if (score > 0 && (!best || score > best.score)) best = { file, score };
  }
  return best && best.score >= 0.34 ? best.file : null;
}

function findMatchingEmail(text: string, desktop: DemoDesktopState) {
  const l = text.toLowerCase();
  for (const email of desktop.emails) {
    const senderPrefix = email.from.split('@')[0].toLowerCase();
    if (l.includes(senderPrefix) || l.includes(email.from.toLowerCase())) return email;
    const subjWords = email.subject.toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
    if (subjWords.some((w) => l.includes(w))) return email;
  }
  return null;
}

/**
 * Splits natural compound instructions ("sort by variance then highlight top 2 and mark emails read")
 * without breaking quoted text or message bodies after "saying".
 */
function splitCompound(raw: string): string[] {
  const trimmed = raw.trim();
  // Don't split if user is writing a single email/note/form message
  if (/\b(?:saying|type|write|fill form|notes?)\b/i.test(trimmed) && !/\s+(?:then|;|->|→)\s+/i.test(trimmed)) {
    return [trimmed];
  }
  return trimmed
    .split(/\s+(?:and\s+then|then|->|→)\s+|;\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Alive Engine — Compositional, zero-API-key, zero-AI local desktop intelligence.
 * Handles tiny 1-word cues, casual small talk, live row/file creation, arithmetic transforms,
 * threshold filtering ("over 10%", "top 3"), ellipsis follow-ups ("and q4?"), redo/repeat,
 * and compound multi-step commands in sub-millisecond time.
 */
export function runAliveEngine(
  rawInput: string,
  desktop: DemoDesktopState,
  memory: BrainMemory,
  now = Date.now()
): BrainResult {
  const t0 = nowPerf();
  const trimmed = rawInput.trim();
  const nodes = countScreenGraphNodes(desktop);

  const mk = (
    intent: string,
    confidence: number,
    actions: PlannedAction[],
    answer: string,
    mem: BrainMemory,
    opts?: {
      isInterrupt?: boolean;
      isSteering?: boolean;
      entities?: string[];
      coreferenceResolved?: string;
      corrections?: Array<{ from: string; to: string }>;
      normalized?: string;
    }
  ): BrainResult => {
    const totalUs = Math.max(2, Math.round((nowPerf() - t0) * 1000));
    const parseUs = Math.max(1, Math.round(totalUs * 0.35));
    return {
      isInterrupt: opts?.isInterrupt ?? false,
      isSteering: opts?.isSteering ?? false,
      actions,
      memoryUpdate: { ...mem, lastIntent: intent, lastRawCommand: intent === 'repeat' ? mem.lastRawCommand : trimmed },
      answer,
      parseLatencyUs: totalUs,
      trace: {
        rawInput: trimmed,
        normalizedInput: opts?.normalized ?? trimmed,
        typoCorrections: opts?.corrections ?? [],
        intent,
        confidence,
        entities: opts?.entities ?? [],
        screenNodesScanned: nodes,
        coreferenceResolved: opts?.coreferenceResolved,
        answer,
        parseUs,
        groundUs: Math.max(1, totalUs - parseUs),
        totalUs,
        timestamp: now,
      },
    };
  };

  if (!trimmed) {
    return mk('empty', 0, [], 'Say anything — a region, file, question, math edit, or multi-step command.', memory);
  }

  // Compound multi-clause pipeline
  const clauses = splitCompound(trimmed);
  if (clauses.length > 1) {
    let simDesktop = desktop;
    let simMem = { ...memory };
    const allActions: PlannedAction[] = [];
    const answers: string[] = [];
    for (let i = 0; i < clauses.length; i++) {
      const sub = runAliveSingle(clauses[i], simDesktop, simMem, now + i * 20);
      allActions.push(...sub.actions);
      simMem = sub.memoryUpdate;
      answers.push(sub.answer);
      // Lightweight state update so later clauses see earlier row/file mutations
      for (const act of sub.actions) {
        if (act.type === 'focus_app' && act.app) simDesktop = { ...simDesktop, activeApp: act.app };
        if (act.type === 'select_column' && act.column) simDesktop = { ...simDesktop, selectedColumn: act.column };
        if (act.type === 'select_file' && act.fileId) simDesktop = { ...simDesktop, selectedFileId: act.fileId };
        if (act.type === 'select_email' && act.emailId) simDesktop = { ...simDesktop, selectedEmailId: act.emailId };
        if (act.type === 'add_row' && act.newRow) simDesktop = { ...simDesktop, sheetRows: [...simDesktop.sheetRows, act.newRow] };
        if (act.type === 'create_file' && act.newFile) simDesktop = { ...simDesktop, files: [{ id: `f-${now + i}`, name: act.newFile.name, size: act.newFile.size, updated: 'just now', kind: act.newFile.kind }, ...simDesktop.files] };
      }
    }
    return mk(
      'compound_plan',
      0.94,
      allActions,
      `Executed ${clauses.length} steps: ${answers.join(' ')}`,
      simMem,
      { entities: [`${clauses.length} clauses`] }
    );
  }

  return runAliveSingle(trimmed, desktop, memory, now);
}

function runAliveSingle(
  trimmed: string,
  desktop: DemoDesktopState,
  memory: BrainMemory,
  now: number
): BrainResult {
  const t0 = nowPerf();
  const nodes = countScreenGraphNodes(desktop);
  const lower = trimmed.toLowerCase();

  const mk = (
    intent: string,
    confidence: number,
    actions: PlannedAction[],
    answer: string,
    mem: BrainMemory,
    opts?: {
      isInterrupt?: boolean;
      isSteering?: boolean;
      entities?: string[];
      coreferenceResolved?: string;
      corrections?: Array<{ from: string; to: string }>;
      normalized?: string;
    }
  ): BrainResult => {
    const totalUs = Math.max(2, Math.round((nowPerf() - t0) * 1000));
    const parseUs = Math.max(1, Math.round(totalUs * 0.35));
    return {
      isInterrupt: opts?.isInterrupt ?? false,
      isSteering: opts?.isSteering ?? false,
      actions,
      memoryUpdate: { ...mem, lastIntent: intent, lastRawCommand: intent === 'repeat' ? mem.lastRawCommand : trimmed },
      answer,
      parseLatencyUs: totalUs,
      trace: {
        rawInput: trimmed,
        normalizedInput: opts?.normalized ?? trimmed,
        typoCorrections: opts?.corrections ?? [],
        intent,
        confidence,
        entities: opts?.entities ?? [],
        screenNodesScanned: nodes,
        coreferenceResolved: opts?.coreferenceResolved,
        answer,
        parseUs,
        groundUs: Math.max(1, totalUs - parseUs),
        totalUs,
        timestamp: now,
      },
    };
  };

  // 1. Live Repeat / Redo
  if (/^(?:again|repeat|do it again|do that again|one more time|same thing)\b/.test(lower) && memory.lastRawCommand && memory.lastRawCommand.toLowerCase() !== lower) {
    const replayed = runAliveSingle(memory.lastRawCommand, desktop, memory, now);
    return {
      ...replayed,
      answer: `Repeated "${memory.lastRawCommand}": ${replayed.answer}`,
      trace: { ...replayed.trace, rawInput: trimmed, coreferenceResolved: `"again" → "${memory.lastRawCommand}"` },
    };
  }
  if (/^(?:redo|un-undo|go forward|step forward)\b/.test(lower)) {
    return mk('redo', 0.98, [{ id: makeId('rdo', now), type: 'redo', label: 'Redo change', rawCommand: trimmed, x: 0.5, y: 0.5, createdAt: now }], 'Reapplied the undone change.', memory, { entities: ['history'] });
  }

  // 2. Natural greetings, identity & live status small-talk
  if (/^(?:hi|hey|yo|sup|hello|hola|howdy|gm|good morning|good afternoon|good evening|wassup|what'?s up)[!.? ]*$/i.test(lower)) {
    const unread = desktop.emails.filter((m) => !m.read).length;
    const totalQ3 = desktop.sheetRows.reduce((s, r) => s + parseLooseNumber(r.q3Revenue), 0);
    return mk(
      'greeting',
      0.99,
      [],
      `Online and ready in Turbo mode — Q3 total is ${fmtMoney(totalQ3)}, ${desktop.files.length} files, ${unread} unread email${unread === 1 ? '' : 's'}. Tell me anything to inspect, edit, filter, or automate.`,
      memory,
      { entities: ['status'] }
    );
  }
  if (/\b(?:who are you|what are you|are you ai|help|what can you do|commands|examples)\b/.test(lower)) {
    return mk(
      'capabilities',
      0.98,
      [],
      'I run 100% locally with zero API keys. Try tiny prompts ("asia", "pdf", "top 3"), math edits ("bump q4 by 10%", "add Japan 520k 610k"), filters ("over 10%"), follow-ups ("and q4?", "delete it"), email/file ops ("msg ops on my way", "create notes.txt"), or run all 10 tasks in Benchmarks.',
      memory,
      { entities: ['help'] }
    );
  }
  if (/^(?:thanks|thank you|thx|ty|nice|cool|awesome|sick|dope|fire|great|good job|lol|haha|bet|ok|okay|k)[!.? ]*$/i.test(lower)) {
    return mk('ack', 0.96, [], 'Got it. Ready for the next move — try "and q4?", "flip it", "top 3", or "add Canada 500k 620k".', memory);
  }
  if (/^(?:write|compose|tell|make)\s+(?:me\s+)?(?:a\s+)?(?:poem|story|essay|song|joke|haiku|rap)\b/i.test(lower)) {
    return mk(
      'out_of_scope',
      0.9,
      [],
      `I run 100% locally with no LLM or API key, so I can't do open-ended creative writing—but I can control your desktop instantly. Try "add Japan 520k 610k", "bump q4 by 10%", "over 15%", or "msg ops running late".`,
      memory
    );
  }

  // 3. Speed Tier & Grid Controls ("faster", "slow down", "turbo", "grid on")
  if (/^(?:turbo|max speed|instant|full speed|go fast|faster|speed up)$/.test(lower) || /\b(?:switch to|set|use|enable)\s+(?:turbo|fastest|standard)\b/.test(lower)) {
    const targetTier: ExecutionTier = /\bstandard|human|slow\b/.test(lower)
      ? 'standard'
      : /\bfastest\b/.test(lower)
      ? 'fastest'
      : 'turbo';
    return mk('set_tier', 0.98, [{ id: makeId('tr', now), type: 'set_tier', label: `Switch to ${targetTier} tier`, rawCommand: trimmed, targetTier, x: 0.5, y: 0.06, createdAt: now }], `Switched execution tier to ${targetTier}.`, memory, { entities: [targetTier] });
  }
  if (/^(?:slower|slow down|human pace|standard)$/.test(lower)) {
    return mk('set_tier', 0.97, [{ id: makeId('tr', now), type: 'set_tier', label: 'Switch to standard tier', rawCommand: trimmed, targetTier: 'standard', x: 0.5, y: 0.06, createdAt: now }], 'Slowed down to human-paced Standard speed.', memory, { entities: ['standard'] });
  }
  if (/\b(?:grid|patch grid)\b/.test(lower)) {
    const off = /\b(?:off|hide|none|clear|disable)\b/.test(lower);
    const grid: 'off' | '8x6' | '12x8' | '16x10' = off
      ? 'off'
      : lower.includes('16')
      ? '16x10'
      : lower.includes('8x6')
      ? '8x6'
      : '12x8';
    return mk('set_grid', 0.96, [{ id: makeId('grd', now), type: 'set_grid', label: `Patch grid ${grid}`, rawCommand: trimmed, targetGrid: grid, x: 0.5, y: 0.5, createdAt: now }], grid === 'off' ? 'Turned spatial patch grid off.' : `Enabled ${grid} spatial patch grid.`, memory, { entities: [grid] });
  }

  // 4. Conversational Ellipsis Follow-ups ("and q4?", "what about revenue?", "how about lowest?")
  if (/^(?:and|now|what about|how about)\s+(.+?)[? ]*$/i.test(lower)) {
    const tail = lower.replace(/^(?:and|now|what about|how about)\s+/i, '').replace(/\?$/, '').trim();
    const col = colFromText(tail);
    if (/\b(?:lowest|worst|min|smallest|bottom)\b/.test(tail)) {
      const targetCol = col ?? memory.lastColumn ?? 'variance';
      return runAliveSingle(`lowest ${colLabel(targetCol)}`, desktop, memory, now);
    }
    if (/\b(?:highest|best|max|biggest|top)\b/.test(tail)) {
      const targetCol = col ?? memory.lastColumn ?? 'variance';
      return runAliveSingle(`highest ${colLabel(targetCol)}`, desktop, memory, now);
    }
    if (col) {
      if (memory.lastIntent === 'find_extremum') {
        return runAliveSingle(`${memory.lastExtremum === 'low' ? 'lowest' : 'highest'} ${colLabel(col)}`, desktop, memory, now);
      }
      if (memory.lastIntent === 'compute_metric') {
        return runAliveSingle(`${memory.lastMetric === 'avg' ? 'average' : 'total'} ${colLabel(col)}`, desktop, memory, now);
      }
      if (memory.lastIntent === 'sort_sheet') {
        return runAliveSingle(`sort by ${colLabel(col)} ${memory.lastSortDir === 'asc' ? 'ascending' : 'descending'}`, desktop, memory, now);
      }
      return runAliveSingle(`highlight ${colLabel(col)}`, desktop, memory, now);
    }
  }

  // 5. Flip / Reverse current sort
  if (/^(?:flip|flip it|reverse|reverse it|invert|opposite|switch order|other way)\b/.test(lower)) {
    const col = memory.lastColumn ?? desktop.selectedColumn;
    const nextDir: 'asc' | 'desc' = memory.lastSortDir === 'desc' ? 'asc' : 'desc';
    return mk(
      'sort_sheet',
      0.95,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
        { id: makeId('srt', now + 1), type: 'sort_sheet', label: `Sort ${colLabel(col)} (${nextDir})`, rawCommand: trimmed, column: col, sortDir: nextDir, x: 0.5, y: 0.28, createdAt: now + 1 },
      ],
      `Flipped ${colLabel(col)} sort to ${nextDir === 'desc' ? 'highest first' : 'lowest first'}.`,
      { ...memory, lastApp: 'sheet', lastColumn: col, lastSortDir: nextDir },
      { entities: [colLabel(col), nextDir], coreferenceResolved: '"it" → current sort order' }
    );
  }

  // 6. Add / Insert New Spreadsheet Row ("add Japan 520k 610k" or "new region Canada 400000 500000")
  const addRowMatch = trimmed.match(/^(?:add|insert|new|create)\s+(?:a\s+)?(?:row|region|entry)?\s*(?:for\s+|called\s+)?([A-Za-z][A-Za-z ]{1,24}?)\s+([$]?\d[\d.,]*[mk]?)\s+([$]?\d[\d.,]*[mk]?)$/i);
  if (addRowMatch) {
    const region = addRowMatch[1].trim();
    const q3 = parseLooseNumber(addRowMatch[2]);
    const q4 = parseLooseNumber(addRowMatch[3]);
    if (Number.isFinite(q3) && Number.isFinite(q4)) {
      const pct = q3 > 0 ? ((q4 - q3) / q3) * 100 : 0;
      const newRow = {
        id: `r-${Date.now()}`,
        region,
        q3Revenue: fmtMoney(q3),
        q4Forecast: fmtMoney(q4),
        variance: fmtPct(pct),
      };
      return mk(
        'add_row',
        0.96,
        [
          { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
          { id: makeId('ar', now + 1), type: 'add_row', label: `Add row ${region}`, rawCommand: trimmed, newRow, x: 0.5, y: 0.65, createdAt: now + 1 },
        ],
        `Added ${region} (Q3 ${newRow.q3Revenue} · Q4 ${newRow.q4Forecast} · Variance ${newRow.variance}).`,
        { ...memory, lastApp: 'sheet', lastRowId: newRow.id, lastRowLabel: region },
        { entities: [region, newRow.q3Revenue, newRow.q4Forecast] }
      );
    }
  }

  // 7. Arithmetic Transforms ("bump q4 by 10%", "increase asia pacific forecast by 50k", "cut nordics revenue by 5%", "double latin america")
  const doubleMatch = lower.match(/\b(?:double|2x|triple|3x|halve)\b\s+(.+)/);
  if (doubleMatch) {
    const factor = /\btriple|3x\b/.test(lower) ? 3 : /\bhalve\b/.test(lower) ? 0.5 : 2;
    const matchedRow = findMatchingRow(doubleMatch[1], desktop);
    const col: 'q3_revenue' | 'q4_forecast' = colFromText(lower) === 'q3_revenue' ? 'q3_revenue' : 'q4_forecast';
    return mk(
      'transform_sheet',
      0.94,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
        {
          id: makeId('tx', now + 1),
          type: 'transform_sheet',
          label: `Multiply ${matchedRow ? matchedRow.row.region : 'all'} ${colLabel(col)} ×${factor}`,
          rawCommand: trimmed,
          transform: { column: col, mode: 'multiply', value: factor, rowId: matchedRow?.row.id },
          x: 0.65,
          y: 0.45,
          createdAt: now + 1,
        },
      ],
      `Scaled ${matchedRow ? matchedRow.row.region : 'all rows'} ${colLabel(col)} by ×${factor} and recalculated variance.`,
      { ...memory, lastApp: 'sheet', lastColumn: col, lastRowLabel: matchedRow?.row.region ?? memory.lastRowLabel },
      { entities: [colLabel(col), `×${factor}`] }
    );
  }

  const arithMatch = lower.match(/\b(bump|increase|raise|grow|add|boost|cut|decrease|drop|reduce|lower|subtract)\b\s+(.+?)\s+(?:by\s+)?([$]?\d[\d.,]*[mk%]?)$/);
  if (arithMatch) {
    const isDown = /cut|decrease|drop|reduce|lower|subtract/.test(arithMatch[1]);
    const rawTarget = arithMatch[2];
    const rawAmt = arithMatch[3];
    const isPct = rawAmt.endsWith('%');
    const numeric = parseLooseNumber(rawAmt);
    if (Number.isFinite(numeric)) {
      const signed = isDown ? -numeric : numeric;
      const col: 'q3_revenue' | 'q4_forecast' = colFromText(rawTarget) === 'q3_revenue' ? 'q3_revenue' : 'q4_forecast';
      const matchedRow = findMatchingRow(rawTarget, desktop);
      return mk(
        'transform_sheet',
        0.95,
        [
          { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
          {
            id: makeId('tx', now + 1),
            type: 'transform_sheet',
            label: `${isDown ? 'Decrease' : 'Increase'} ${matchedRow ? matchedRow.row.region : 'all'} ${colLabel(col)} by ${rawAmt}`,
            rawCommand: trimmed,
            transform: { column: col, mode: isPct ? 'percent' : 'delta', value: signed, rowId: matchedRow?.row.id },
            x: col === 'q3_revenue' ? 0.47 : 0.70,
            y: matchedRow ? rowY(matchedRow.idx) : 0.45,
            createdAt: now + 1,
          },
        ],
        `${isDown ? 'Reduced' : 'Boosted'} ${matchedRow ? matchedRow.row.region : 'all rows'} ${colLabel(col)} by ${isDown ? '-' : '+'}${rawAmt} and updated variance.`,
        { ...memory, lastApp: 'sheet', lastColumn: col, lastRowLabel: matchedRow?.row.region ?? memory.lastRowLabel },
        { entities: [matchedRow?.row.region ?? 'All rows', colLabel(col), `${isDown ? '-' : '+'}${rawAmt}`] }
      );
    }
  }

  // 8. Live Filtering & Top-N ("top 3", "bottom 2", "over 10%", "above 500k", "under 400k", "show all")
  if (/^(?:show all|clear filter|unfilter|all rows|reset filter)$/.test(lower)) {
    return mk(
      'filter_rows',
      0.97,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
        { id: makeId('flt', now + 1), type: 'filter_rows', label: 'Clear row filter', rawCommand: trimmed, filterRowIds: null, x: 0.5, y: 0.3, createdAt: now + 1 },
      ],
      `Showing all ${desktop.sheetRows.length} regions.`,
      { ...memory, lastApp: 'sheet' }
    );
  }

  const topNMatch = lower.match(/\b(top|best|highest|bottom|worst|lowest)\s+(\d+)\b/);
  if (topNMatch) {
    const isBottom = /bottom|worst|lowest/.test(topNMatch[1]);
    const n = Math.max(1, Math.min(desktop.sheetRows.length, Number(topNMatch[2])));
    const col: ColumnKey = colFromText(lower) ?? (isBottom ? 'variance' : 'q3_revenue');
    const ranked = [...desktop.sheetRows].sort((a, b) => {
      const av = parseLooseNumber(col === 'q4_forecast' ? a.q4Forecast : col === 'variance' ? a.variance : a.q3Revenue);
      const bv = parseLooseNumber(col === 'q4_forecast' ? b.q4Forecast : col === 'variance' ? b.variance : b.q3Revenue);
      return isBottom ? av - bv : bv - av;
    });
    const picked = ranked.slice(0, n);
    return mk(
      'filter_rows',
      0.96,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
        { id: makeId('flt', now + 1), type: 'filter_rows', label: `Filter ${isBottom ? 'bottom' : 'top'} ${n} by ${colLabel(col)}`, rawCommand: trimmed, filterRowIds: picked.map((r) => r.id), x: 0.5, y: 0.4, createdAt: now + 1 },
      ],
      `${isBottom ? 'Bottom' : 'Top'} ${n} by ${colLabel(col)}: ${picked.map((r) => `${r.region} (${col === 'q4_forecast' ? r.q4Forecast : col === 'variance' ? r.variance : r.q3Revenue})`).join(', ')}.`,
      { ...memory, lastApp: 'sheet', lastColumn: col, lastRowId: picked[0]?.id, lastRowLabel: picked[0]?.region },
      { entities: picked.map((p) => p.region) }
    );
  }

  const threshMatch = lower.match(/\b(over|above|greater than|more than|>|under|below|less than|<)\s*([$]?\d[\d.,]*[mk%]?)/);
  if (threshMatch) {
    const isUnder = /under|below|less than|</.test(threshMatch[1]);
    const rawNum = threshMatch[2];
    const isPct = rawNum.endsWith('%');
    const val = parseLooseNumber(rawNum);
    if (Number.isFinite(val)) {
      const col: ColumnKey = isPct ? 'variance' : colFromText(lower) ?? 'q3_revenue';
      const matches = desktop.sheetRows.filter((r) => {
        const rv = parseLooseNumber(col === 'variance' ? r.variance : col === 'q4_forecast' ? r.q4Forecast : r.q3Revenue);
        return isUnder ? rv < val : rv > val;
      });
      return mk(
        'filter_rows',
        0.95,
        [
          { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
          { id: makeId('flt', now + 1), type: 'filter_rows', label: `Filter ${colLabel(col)} ${isUnder ? '<' : '>'} ${rawNum}`, rawCommand: trimmed, filterRowIds: matches.map((r) => r.id), x: 0.5, y: 0.4, createdAt: now + 1 },
        ],
        matches.length > 0
          ? `Found ${matches.length} region${matches.length === 1 ? '' : 's'} with ${colLabel(col)} ${isUnder ? 'under' : 'over'} ${rawNum}: ${matches.map((m) => m.region).join(', ')}.`
          : `No regions match ${colLabel(col)} ${isUnder ? 'under' : 'over'} ${rawNum}.`,
        { ...memory, lastApp: 'sheet', lastColumn: col },
        { entities: [colLabel(col), `${isUnder ? '<' : '>'}${rawNum}`] }
      );
    }
  }

  // 9. File Creation & Rename ("create notes.txt", "new file report.pdf", "rename checklist to launch.pdf")
  const createFileMatch = trimmed.match(/^(?:create|make|new|touch)\s+(?:a\s+)?(?:file\s+)?(?:called\s+|named\s+)?([A-Za-z0-9_.-]+\.(?:txt|md|pdf|xlsx|csv|zip|png|jpg))$/i);
  if (createFileMatch) {
    const name = createFileMatch[1];
    const ext = name.split('.').pop()?.toLowerCase() ?? 'txt';
    const kind = ext === 'xlsx' || ext === 'csv' ? 'sheet' : ext === 'zip' ? 'archive' : ext === 'png' || ext === 'jpg' ? 'image' : 'document';
    return mk(
      'create_file',
      0.97,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus File Manager', rawCommand: 'focus files', app: 'files', x: 0.43, y: 0.06, createdAt: now },
        { id: makeId('cf', now + 1), type: 'create_file', label: `Create ${name}`, rawCommand: trimmed, newFile: { name, size: '12 KB', kind }, x: 0.44, y: 0.4, createdAt: now + 1 },
      ],
      `Created "${name}" in File Manager.`,
      { ...memory, lastApp: 'files', lastFileName: name },
      { entities: [name] }
    );
  }

  const renameMatch = trimmed.match(/^rename\s+(.+?)\s+to\s+([A-Za-z0-9_.-]+)$/i);
  if (renameMatch) {
    const targetFile = findMatchingFile(renameMatch[1], desktop) ?? desktop.files.find((f) => f.id === (memory.lastFileId ?? desktop.selectedFileId));
    if (targetFile) {
      return mk(
        'rename_file',
        0.95,
        [
          { id: makeId('fcs', now), type: 'focus_app', label: 'Focus File Manager', rawCommand: 'focus files', app: 'files', x: 0.43, y: 0.06, createdAt: now },
          { id: makeId('rn', now + 1), type: 'rename_file', label: `Rename ${targetFile.name} → ${renameMatch[2]}`, rawCommand: trimmed, fileId: targetFile.id, renameTo: renameMatch[2], x: 0.44, y: 0.4, createdAt: now + 1 },
        ],
        `Renamed "${targetFile.name}" to "${renameMatch[2]}".`,
        { ...memory, lastApp: 'files', lastFileId: targetFile.id, lastFileName: renameMatch[2] },
        { entities: [targetFile.name, renameMatch[2]] }
      );
    }
  }

  // 10. Quick Email Helpers ("unread", "mark all read", "how many emails", "msg ops running late")
  if (/\b(?:mark all read|mark read|read all)\b/.test(lower)) {
    return mk(
      'mark_emails_read',
      0.97,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Mail Client', rawCommand: 'focus mail', app: 'mail', x: 0.29, y: 0.06, createdAt: now },
        { id: makeId('mr', now + 1), type: 'mark_emails_read', label: 'Mark all emails read', rawCommand: trimmed, x: 0.23, y: 0.4, createdAt: now + 1 },
      ],
      'Marked all inbox messages as read.',
      { ...memory, lastApp: 'mail' }
    );
  }
  if (/\b(?:how many emails|inbox count|unread|what'?s in my inbox|check mail|check email)\b/.test(lower)) {
    const unread = desktop.emails.filter((e) => !e.read);
    return mk(
      'inspect_inbox',
      0.96,
      [{ id: makeId('fcs', now), type: 'focus_app', label: 'Focus Mail Client', rawCommand: 'focus mail', app: 'mail', x: 0.29, y: 0.06, createdAt: now }],
      `${desktop.emails.length} messages in inbox (${unread.length} unread): ${desktop.emails.map((e) => `${e.from.split('@')[0]} — "${e.subject}"`).join(' · ')}.`,
      { ...memory, lastApp: 'mail' },
      { entities: [`${unread.length} unread`] }
    );
  }
  if (/\b(?:how many files|list files|what files|show my files)\b/.test(lower)) {
    return mk(
      'inspect_files',
      0.96,
      [{ id: makeId('fcs', now), type: 'focus_app', label: 'Focus File Manager', rawCommand: 'focus files', app: 'files', x: 0.43, y: 0.06, createdAt: now }],
      `${desktop.files.length} files stored locally: ${desktop.files.map((f) => `${f.name} (${f.size})`).join(', ')}.`,
      { ...memory, lastApp: 'files' },
      { entities: [`${desktop.files.length} files`] }
    );
  }
  const quickMsgMatch = trimmed.match(/^(?:msg|message|ping|dm|email|text)\s+(finance|ops|legal|\S+@\S+)\s+(.+)$/i);
  if (quickMsgMatch) {
    const target = quickMsgMatch[1];
    const body = quickMsgMatch[2].replace(/^saying\s+/i, '').trim();
    const matched = findMatchingEmail(target, desktop) ?? desktop.emails[0];
    const to = target.includes('@') ? target : matched.from;
    return mk(
      'compose_reply',
      0.94,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Mail Client', rawCommand: 'focus mail', app: 'mail', x: 0.29, y: 0.06, createdAt: now },
        { id: makeId('dr', now + 1), type: 'compose_reply', label: `Draft message to ${to}`, rawCommand: trimmed, emailId: matched.id, replyTo: to, replySubject: `Re: ${matched.subject}`, replyBody: body, x: 0.65, y: 0.5, createdAt: now + 1 },
      ],
      `Drafted message to ${to}: "${body}". Say "send it" to dispatch through the Email Gate.`,
      { ...memory, lastApp: 'mail', lastEmailId: matched.id, lastEmailSender: to },
      { entities: [to] }
    );
  }

  // 11. Questions about a specific region ("how much is asia pacific?", "tell me about nordics", "why is asia so high")
  const regionHit = findMatchingRow(lower, desktop);
  if (regionHit && (trimmed.split(/\s+/).length <= 3 || /\b(?:how much|tell me|about|why|what|stats|show|info|zoom|focus|look at|check)\b/.test(lower))) {
    const r = regionHit.row;
    const ry = rowY(regionHit.idx);
    return mk(
      'inspect_row',
      0.95,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
        { id: makeId('sr', now + 1), type: 'select_row', label: `Focus ${r.region}`, rawCommand: trimmed, rowId: r.id, x: 0.5, y: ry, createdAt: now + 1 },
        { id: makeId('arr', now + 2), type: 'annotate_arrow', label: `Point at ${r.region}`, rawCommand: trimmed, x: 0.22, y: Math.max(0.24, ry - 0.05), toX: 0.39, toY: ry, createdAt: now + 2 },
      ],
      `${r.region}: Q3 Revenue ${r.q3Revenue} · Q4 Forecast ${r.q4Forecast} · Variance ${r.variance}.`,
      { ...memory, lastApp: 'sheet', lastRowId: r.id, lastRowLabel: r.region },
      { entities: [r.region, r.variance] }
    );
  }

  // 12. Tiny 1–2 word direct entity jumps ("zip", "pdf", "backup", "finance", "legal", "ops")
  const hasAnalyticsOrColKeyword = /\b(?:highest|lowest|largest|smallest|biggest|best|worst|max|min|total|sum|avg|average|mean|variance|revenue|forecast|sort|compare|top|bottom|highlight|clear|undo|redo)\b/.test(lower);
  if (!hasAnalyticsOrColKeyword && trimmed.split(/\s+/).length <= 2) {
    const fileHit = findMatchingFile(lower, desktop);
    if (fileHit) {
      return mk(
        'search_file',
        0.92,
        [
          { id: makeId('fcs', now), type: 'focus_app', label: 'Focus File Manager', rawCommand: 'focus files', app: 'files', x: 0.43, y: 0.06, createdAt: now },
          { id: makeId('sf', now + 1), type: 'select_file', label: `Select ${fileHit.name}`, rawCommand: trimmed, fileId: fileHit.id, x: 0.44, y: 0.42, createdAt: now + 1 },
        ],
        `Selected "${fileHit.name}" (${fileHit.size}, updated ${fileHit.updated}). Say "delete it" or "rename it to ...".`,
        { ...memory, lastApp: 'files', lastFileId: fileHit.id, lastFileName: fileHit.name },
        { entities: [fileHit.name] }
      );
    }
    const emailHit = findMatchingEmail(lower, desktop);
    if (emailHit) {
      return mk(
        'search_email',
        0.92,
        [
          { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Mail Client', rawCommand: 'focus mail', app: 'mail', x: 0.29, y: 0.06, createdAt: now },
          { id: makeId('se', now + 1), type: 'select_email', label: `Open ${emailHit.subject}`, rawCommand: trimmed, emailId: emailHit.id, x: 0.23, y: 0.35, createdAt: now + 1 },
        ],
        `Opened "${emailHit.subject}" from ${emailHit.from}: "${emailHit.preview}"`,
        { ...memory, lastApp: 'mail', lastEmailId: emailHit.id, lastEmailSender: emailHit.from },
        { entities: [emailHit.from] }
      );
    }
  }

  // 13. Inline Arithmetic Calculator ("what is 15% of 4073550", "450 + 120", "12 * 30")
  const mathMatch = lower.match(/^(?:what is |calc |calculate )?(\d+(?:\.\d+)?)\s*([+\-*/])\s*(\d+(?:\.\d+)?)\s*\??$/);
  if (mathMatch) {
    const a = Number(mathMatch[1]);
    const op = mathMatch[2];
    const b = Number(mathMatch[3]);
    const res = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : b !== 0 ? a / b : NaN;
    return mk('calculator', 0.99, [], `${a} ${op} ${b} = ${Number.isFinite(res) ? Number(res.toFixed(4)).toLocaleString('en-US') : 'undefined'}.`, memory, { entities: [String(res)] });
  }

  // 14. Delegate rich analytics, typo correction, reply drafting, form filling, safety & coreferences to semanticBrain
  const base = runSemanticBrain(trimmed, desktop, memory, now);
  if (base.trace.intent !== 'clarify') {
    const extraMem: BrainMemory = { ...base.memoryUpdate, lastRawCommand: trimmed };
    if (base.trace.intent === 'find_extremum') {
      extraMem.lastExtremum = /\b(?:lowest|smallest|min|worst|weakest)\b/.test(lower) ? 'low' : 'high';
    }
    if (base.trace.intent === 'compute_metric') {
      extraMem.lastMetric = /\b(?:average|avg|mean)\b/.test(lower) ? 'avg' : 'sum';
    }
    if (base.trace.intent === 'sort_sheet') {
      const sa = base.actions.find((a) => a.type === 'sort_sheet');
      if (sa?.sortDir) extraMem.lastSortDir = sa.sortDir;
    }
    return { ...base, memoryUpdate: extraMem };
  }

  // 15. Natural honest fallback with typo-checked suggestion (no robotic "Unmatched" wall)
  const { corrected, corrections } = correctTypos(trimmed);
  if (corrections.length > 0 && corrected.toLowerCase() !== lower) {
    const retry = runSemanticBrain(corrected, desktop, memory, now);
    if (retry.trace.intent !== 'clarify') {
      return {
        ...retry,
        trace: { ...retry.trace, rawInput: trimmed, typoCorrections: corrections },
      };
    }
  }

  return mk(
    'out_of_scope',
    0.3,
    [],
    `I'm a local zero-AI engine — I don't have open-web chat, so "${trimmed.slice(0, 36)}" isn't a workspace command yet. Try live actions like "bump q4 by 10%", "top 3", "add Japan 520k 610k", "create notes.txt", or "msg ops running late".`,
    memory,
    { corrections, normalized: corrected }
  );
}
