import {
  BrainMemory,
  BrainTrace,
  DemoAppId,
  DemoDesktopState,
  PlannedAction,
} from './types';
import { DESKTOP_TARGETS, INTERRUPT_PHRASES, STEERING_PREFIXES } from './commandEngine';

export interface BrainResult {
  isInterrupt: boolean;
  isSteering: boolean;
  actions: PlannedAction[];
  memoryUpdate: BrainMemory;
  trace: BrainTrace;
  answer: string;
  parseLatencyUs: number;
}

type ColumnKey = 'region' | 'q3_revenue' | 'q4_forecast' | 'variance';

const COLUMN_META: Record<
  ColumnKey,
  { label: string; targetId: string; x: number; w: number; numeric: boolean }
> = {
  region: { label: 'Region', targetId: 'col_region', x: 0.14, w: 0.18, numeric: false },
  q3_revenue: { label: 'Q3 Revenue', targetId: 'col_revenue', x: 0.47, w: 0.16, numeric: true },
  q4_forecast: { label: 'Q4 Forecast', targetId: 'col_forecast', x: 0.70, w: 0.16, numeric: true },
  variance: { label: 'Variance', targetId: 'col_variance', x: 0.90, w: 0.12, numeric: true },
};

// Domain vocabulary used for instant typo correction (zero AI, < 0.05 ms)
const VOCABULARY = [
  'highlight',
  'circle',
  'arrow',
  'point',
  'compare',
  'revenue',
  'forecast',
  'variance',
  'region',
  'column',
  'budget',
  'sheet',
  'spreadsheet',
  'highest',
  'lowest',
  'largest',
  'smallest',
  'biggest',
  'best',
  'worst',
  'total',
  'average',
  'mean',
  'sort',
  'rank',
  'order',
  'ascending',
  'descending',
  'find',
  'search',
  'locate',
  'mail',
  'email',
  'inbox',
  'reply',
  'draft',
  'send',
  'files',
  'file',
  'folder',
  'backup',
  'delete',
  'remove',
  'trash',
  'form',
  'approval',
  'submit',
  'fill',
  'reviewer',
  'department',
  'notes',
  'scroll',
  'clear',
  'overlay',
  'undo',
  'reset',
  'restore',
  'finance',
  'legal',
  'north',
  'america',
  'europe',
  'asia',
  'pacific',
  'nordics',
  'latin',
  'middle',
  'east',
  'checklist',
  'archive',
];

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'is',
  'are',
  'of',
  'in',
  'to',
  'on',
  'for',
  'at',
  'by',
  'me',
  'my',
  'with',
  'what',
  'which',
  'who',
  'can',
  'you',
  'please',
  'show',
  'tell',
  'give',
]);

function nowPerf(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function makeId(prefix: string, seed: number): string {
  return `${prefix}-${seed}-${Math.floor(Math.random() * 100000)}`;
}

/**
 * Compact Damerau-Levenshtein distance for real-time typo correction.
 */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 2) return 99;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

/**
 * Corrects likely typos against the local desktop & command vocabulary while leaving
 * quoted strings, numbers, emails, and short stop words untouched.
 */
export function correctTypos(raw: string): {
  corrected: string;
  corrections: Array<{ from: string; to: string }>;
} {
  const corrections: Array<{ from: string; to: string }> = [];
  const lower = raw.toLowerCase();

  // Preserve text after explicit freeform markers so user notes/messages aren't altered
  const preserveMatch = raw.match(/^(.*?\b(?:saying|type|write|enter|notes?|message)\b\s*[:=]?\s*)(.+)$/i);
  const head = preserveMatch ? preserveMatch[1] : raw;
  const tail = preserveMatch ? preserveMatch[2] : '';

  const fixedHead = head
    .split(/(\s+|[,;!?])/)
    .map((tok) => {
      if (!/^[a-z]{4,}$/i.test(tok)) return tok;
      const w = tok.toLowerCase();
      if (STOP_WORDS.has(w) || VOCABULARY.includes(w)) return tok;
      let best: { word: string; dist: number } | null = null;
      const maxDist = w.length >= 6 ? 2 : 1;
      for (const candidate of VOCABULARY) {
        if (Math.abs(candidate.length - w.length) > maxDist) continue;
        const d = editDistance(w, candidate);
        if (d > 0 && d <= maxDist && (!best || d < best.dist)) {
          best = { word: candidate, dist: d };
        }
      }
      if (best) {
        corrections.push({ from: tok, to: best.word });
        return best.word;
      }
      return tok;
    })
    .join('');

  if (lower.includes('saying') || preserveMatch) {
    return { corrected: `${fixedHead}${tail}`, corrections };
  }
  return { corrected: fixedHead, corrections };
}

function parseMoney(value: string): number {
  return Number(value.replace(/[$,%\s+]/g, '')) || 0;
}

function formatMoney(num: number): string {
  return `$${Math.round(num).toLocaleString('en-US')}`;
}

function formatPercent(num: number): string {
  const sign = num >= 0 ? '+' : '';
  return `${sign}${num.toFixed(1)}%`;
}

/**
 * Compute row normalized Y coordinate inside the Budget Sheet viewport.
 */
function rowNormalizedY(rowIndex: number): number {
  // Header ends around y=0.28, each row occupies ~0.062 height across 6 rows + total
  return Math.min(0.76, Math.max(0.28, 0.315 + rowIndex * 0.064));
}

function getColumnKeyFromText(text: string): ColumnKey | undefined {
  const l = text.toLowerCase();
  if (/\b(?:variance|growth|delta|change|margin)\b/.test(l)) return 'variance';
  if (/\b(?:forecast|q4|projected|projection|next quarter)\b/.test(l)) return 'q4_forecast';
  if (/\b(?:revenue|q3|sales|income|rev)\b/.test(l)) return 'q3_revenue';
  if (/\b(?:region|country|area|territory|market|name)\b/.test(l)) return 'region';
  return undefined;
}

function getAllMentionedColumns(text: string): ColumnKey[] {
  const l = text.toLowerCase();
  const cols: ColumnKey[] = [];
  if (/\b(?:region|territory|market)\b/.test(l)) cols.push('region');
  if (/\b(?:revenue|q3|sales|income)\b/.test(l)) cols.push('q3_revenue');
  if (/\b(?:forecast|q4|projected)\b/.test(l)) cols.push('q4_forecast');
  if (/\b(?:variance|growth|delta)\b/.test(l)) cols.push('variance');
  return cols;
}

/**
 * Token overlap + substring similarity score for semantic entity matching.
 */
function semanticScore(query: string, candidateText: string): number {
  const qTokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  const cLower = candidateText.toLowerCase();
  if (qTokens.length === 0) return 0;

  let hits = 0;
  for (const tok of qTokens) {
    if (cLower.includes(tok)) {
      hits += 1;
    } else if (tok.length >= 4) {
      const cWords = cLower.split(/[^a-z0-9]+/);
      if (cWords.some((cw) => cw.length >= 4 && editDistance(tok, cw) <= 1)) {
        hits += 0.85;
      }
    }
  }
  return hits / qTokens.length;
}

/**
 * Live count of addressable semantic nodes inside the current desktop screen graph.
 */
export function countScreenGraphNodes(desktop: DemoDesktopState): number {
  return (
    DESKTOP_TARGETS.length +
    desktop.sheetRows.length * 4 +
    desktop.emails.length +
    desktop.files.length +
    3
  );
}

/**
 * Smart autocomplete suggestions aware of live screen entities.
 */
export function getSmartSuggestions(query: string, desktop: DemoDesktopState, limit = 6): string[] {
  const pool = [
    'which region has the highest variance?',
    'compare Q3 revenue and Q4 forecast',
    'what is the total revenue?',
    'sort by variance highest first',
    'find asia pacific and highlight it',
    'reply to finance email saying Approved for Q4',
    'fill form reviewer Sarah Chen department Engineering notes Ready to ship',
    'clean up the backup zip file',
    'no, the other column',
    'undo',
    'delete it',
    'send it',
    ...desktop.files.map((f) => `find ${f.name.split('.')[0].replaceAll('_', ' ')}`),
  ];

  const q = query.trim().toLowerCase();
  if (!q) return pool.slice(0, limit);

  return pool
    .map((cmd) => ({
      cmd,
      score: cmd.toLowerCase().startsWith(q)
        ? 2
        : cmd.toLowerCase().includes(q)
        ? 1.5
        : semanticScore(q, cmd),
    }))
    .filter((x) => x.score > 0.15 && x.cmd.toLowerCase() !== q)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.cmd);
}

/**
 * Grounded Neuro-Symbolic Local OS Engine (Zero API key, Zero AI, Zero Cloud).
 * Reads the live desktop state graph, corrects typos, resolves coreferences
 * ("it", "that", "other column"), computes live analytics (sum/avg/min/max/delta),
 * sorts/searches across all apps, fills multi-field forms, and emits exact coordinates.
 */
export function runSemanticBrain(
  rawInput: string,
  desktop: DemoDesktopState,
  memory: BrainMemory,
  now = Date.now()
): BrainResult {
  const tStart = nowPerf();
  const trimmed = rawInput.trim();
  const nodesScanned = countScreenGraphNodes(desktop);

  if (!trimmed) {
    return {
      isInterrupt: false,
      isSteering: false,
      actions: [],
      memoryUpdate: memory,
      answer: 'Type or speak a command to control or query your desktop.',
      parseLatencyUs: 1,
      trace: {
        rawInput,
        normalizedInput: '',
        typoCorrections: [],
        intent: 'empty',
        confidence: 0,
        entities: [],
        screenNodesScanned: nodesScanned,
        answer: 'Empty input',
        parseUs: 1,
        groundUs: 0,
        totalUs: 1,
        timestamp: now,
      },
    };
  }

  // 1. Typo normalization
  const { corrected, corrections } = correctTypos(trimmed);
  const lower = corrected.toLowerCase();
  const parseDone = nowPerf();
  const parseUs = Math.max(1, Math.round((parseDone - tStart) * 1000));

  const finalize = (
    intent: string,
    confidence: number,
    actions: PlannedAction[],
    answer: string,
    memoryUpdate: BrainMemory,
    opts?: {
      isInterrupt?: boolean;
      isSteering?: boolean;
      entities?: string[];
      coreferenceResolved?: string;
    }
  ): BrainResult => {
    const tEnd = nowPerf();
    const totalUs = Math.max(2, Math.round((tEnd - tStart) * 1000));
    const groundUs = Math.max(1, totalUs - parseUs);
    return {
      isInterrupt: opts?.isInterrupt ?? false,
      isSteering: opts?.isSteering ?? false,
      actions,
      memoryUpdate,
      answer,
      parseLatencyUs: totalUs,
      trace: {
        rawInput: trimmed,
        normalizedInput: corrected,
        typoCorrections: corrections,
        intent,
        confidence,
        entities: opts?.entities ?? [],
        screenNodesScanned: nodesScanned,
        coreferenceResolved: opts?.coreferenceResolved,
        answer,
        parseUs,
        groundUs,
        totalUs,
        timestamp: now,
      },
    };
  };

  // 2. Full-duplex interrupt check
  if (INTERRUPT_PHRASES.some((p) => lower === p || lower.startsWith(`${p} `) || lower.startsWith(`${p}!`))) {
    return finalize(
      'interrupt',
      1.0,
      [
        {
          id: makeId('int', now),
          type: 'interrupt',
          label: 'Flush action queue (interrupt)',
          rawCommand: trimmed,
          x: 0.5,
          y: 0.5,
          createdAt: now,
        },
      ],
      'Interrupted immediately and cleared all queued actions.',
      { ...memory, lastIntent: 'interrupt' },
      { isInterrupt: true, entities: ['queue'] }
    );
  }

  // 3. Steering prefix stripping ("no, the other column")
  const isSteering = STEERING_PREFIXES.some((p) => lower.startsWith(p));
  const cleanLower = isSteering
    ? lower.replace(/^(no,?\s+|wait,?\s+|actually,?\s+|instead,?\s+)/i, '').trim()
    : lower;
  const cleanText = isSteering
    ? corrected.replace(/^(no,?\s+|wait,?\s+|actually,?\s+|instead,?\s+)/i, '').trim()
    : corrected;

  // 4. Undo / Reset desktop state
  if (/\b(?:undo|revert|go back|step back)\b/.test(cleanLower)) {
    return finalize(
      'undo',
      0.98,
      [
        {
          id: makeId('undo', now),
          type: 'undo',
          label: 'Undo last desktop change',
          rawCommand: trimmed,
          x: 0.5,
          y: 0.5,
          createdAt: now,
        },
      ],
      'Reverted desktop to the previous snapshot.',
      { ...memory, lastIntent: 'undo' },
      { isSteering, entities: ['history'] }
    );
  }

  if (/\b(?:reset|restore desktop|restore files|start over)\b/.test(cleanLower)) {
    return finalize(
      'reset_desktop',
      0.97,
      [
        {
          id: makeId('rst', now),
          type: 'reset_desktop',
          label: 'Restore initial workspace',
          rawCommand: trimmed,
          x: 0.5,
          y: 0.5,
          createdAt: now,
        },
      ],
      'Restored all spreadsheet rows, emails, files, and form fields.',
      { lastApp: 'sheet', lastColumn: 'q3_revenue', lastIntent: 'reset_desktop' },
      { isSteering, entities: ['workspace'] }
    );
  }

  // 5. Clear overlays
  if (/\b(?:clear|erase|wipe|hide)\b/.test(cleanLower) && /\b(?:overlay|annotation|annotations|drawing|drawings|boxes|arrows|notes)\b/.test(cleanLower)) {
    return finalize(
      'clear_overlay',
      0.97,
      [
        {
          id: makeId('clr', now),
          type: 'clear_overlay',
          label: 'Clear overlay canvas',
          rawCommand: trimmed,
          x: 0.5,
          y: 0.5,
          createdAt: now,
        },
      ],
      'Cleared all annotations from the transparent overlay layer.',
      { ...memory, lastIntent: 'clear_overlay' },
      { isSteering, entities: ['overlay'] }
    );
  }

  // 6. Coreference resolution ("send it", "delete it", "other column")
  if (/\b(?:send it|send that|ship it|dispatch it)\b/.test(cleanLower) && (memory.lastApp === 'mail' || desktop.activeApp === 'mail')) {
    return finalize(
      'send_email',
      0.96,
      [
        {
          id: makeId('snd', now),
          type: 'send_email',
          label: 'Send outbound email',
          rawCommand: trimmed,
          targetId: 'btn_send_email',
          x: 0.82,
          y: 0.8,
          w: 0.14,
          h: 0.08,
          createdAt: now,
        },
      ],
      `Paused at the Outbound Email Gate before sending to ${desktop.draftTo}.`,
      { ...memory, lastApp: 'mail', lastIntent: 'send_email' },
      { isSteering, entities: [desktop.draftTo], coreferenceResolved: '"it" → current email draft' }
    );
  }

  if (/\b(?:delete it|remove it|trash it|erase it|delete that|remove that|delete that file)\b/.test(cleanLower)) {
    const targetFile =
      desktop.files.find((f) => f.id === (memory.lastFileId ?? desktop.selectedFileId)) ?? desktop.files[0];
    if (targetFile) {
      return finalize(
        'delete_file',
        0.96,
        [
          {
            id: makeId('fcs', now),
            type: 'focus_app',
            label: 'Focus File Manager',
            rawCommand: 'focus files',
            app: 'files',
            x: 0.43,
            y: 0.06,
            createdAt: now,
          },
          {
            id: makeId('sel', now + 1),
            type: 'select_file',
            label: `Select ${targetFile.name}`,
            rawCommand: trimmed,
            fileId: targetFile.id,
            x: 0.44,
            y: 0.42,
            createdAt: now + 1,
          },
          {
            id: makeId('del', now + 2),
            type: 'delete_file',
            label: `Delete ${targetFile.name}`,
            rawCommand: trimmed,
            fileId: targetFile.id,
            targetId: 'btn_delete_file',
            x: 0.8,
            y: 0.78,
            w: 0.19,
            h: 0.08,
            createdAt: now + 2,
          },
        ],
        `Paused at the Deletion Gate before removing ${targetFile.name} (${targetFile.size}).`,
        { ...memory, lastApp: 'files', lastFileId: targetFile.id, lastFileName: targetFile.name, lastIntent: 'delete_file' },
        { isSteering, entities: [targetFile.name], coreferenceResolved: `"it/that" → ${targetFile.name}` }
      );
    }
  }

  if (/\b(?:other column|next column|switch column)\b/.test(cleanLower)) {
    const order: ColumnKey[] = ['region', 'q3_revenue', 'q4_forecast', 'variance'];
    const cur = memory.lastColumn ?? desktop.selectedColumn;
    const nextCol = order[(order.indexOf(cur) + 1) % order.length];
    const meta = COLUMN_META[nextCol];
    return finalize(
      'steer_column',
      0.95,
      [
        {
          id: makeId('fcs', now),
          type: 'focus_app',
          label: 'Focus Budget Sheet',
          rawCommand: 'focus sheet',
          app: 'sheet',
          x: 0.14,
          y: 0.06,
          createdAt: now,
        },
        {
          id: makeId('sc', now + 1),
          type: 'select_column',
          label: `Select ${meta.label} column`,
          rawCommand: trimmed,
          column: nextCol,
          x: meta.x,
          y: 0.43,
          createdAt: now + 1,
        },
        {
          id: makeId('box', now + 2),
          type: 'annotate_box',
          label: `Highlight ${meta.label}`,
          rawCommand: trimmed,
          targetId: meta.targetId,
          x: meta.x - meta.w / 2,
          y: 0.25,
          w: meta.w,
          h: 0.36,
          createdAt: now + 2,
        },
      ],
      `Steered focus from ${COLUMN_META[cur].label} to ${meta.label}.`,
      { ...memory, lastApp: 'sheet', lastColumn: nextCol, lastIntent: 'steer_column' },
      { isSteering: true, entities: [meta.label], coreferenceResolved: `"other column" → ${meta.label}` }
    );
  }

  // 7. Analytical Reasoning — Compare two columns (e.g. "compare Q3 revenue and Q4 forecast")
  if (/\b(?:compare|diff|difference|versus|vs)\b/.test(cleanLower)) {
    const cols = getAllMentionedColumns(cleanLower);
    const c1 = cols[0] ?? 'q3_revenue';
    const c2 = cols[1] ?? (c1 === 'q3_revenue' ? 'q4_forecast' : 'q3_revenue');
    const m1 = COLUMN_META[c1];
    const m2 = COLUMN_META[c2];

    let insight = `Comparing ${m1.label} and ${m2.label}.`;
    if (m1.numeric && m2.numeric) {
      const sum1 = desktop.sheetRows.reduce((s, r) => {
        const val = c1 === 'q3_revenue' ? r.q3Revenue : c1 === 'q4_forecast' ? r.q4Forecast : r.variance;
        return s + parseMoney(val);
      }, 0);
      const sum2 = desktop.sheetRows.reduce((s, r) => {
        const val = c2 === 'q3_revenue' ? r.q3Revenue : c2 === 'q4_forecast' ? r.q4Forecast : r.variance;
        return s + parseMoney(val);
      }, 0);
      if (c1 !== 'variance' && c2 !== 'variance') {
        const diff = sum2 - sum1;
        const pct = sum1 > 0 ? (diff / sum1) * 100 : 0;
        insight = `${m2.label} (${formatMoney(sum2)}) vs ${m1.label} (${formatMoney(sum1)}): ${diff >= 0 ? '+' : ''}${formatMoney(diff)} (${formatPercent(pct)}).`;
      } else {
        insight = `${m1.label} total ${formatMoney(sum1)} vs ${m2.label} total ${formatMoney(sum2)}.`;
      }
    }

    return finalize(
      'compare_columns',
      0.95,
      [
        {
          id: makeId('fcs', now),
          type: 'focus_app',
          label: 'Focus Budget Sheet',
          rawCommand: 'focus sheet',
          app: 'sheet',
          x: 0.14,
          y: 0.06,
          createdAt: now,
        },
        {
          id: makeId('b1', now + 1),
          type: 'annotate_box',
          label: `Highlight ${m1.label}`,
          rawCommand: trimmed,
          x: m1.x - m1.w / 2,
          y: 0.25,
          w: m1.w,
          h: 0.41,
          createdAt: now + 1,
        },
        {
          id: makeId('b2', now + 2),
          type: 'annotate_box',
          label: `Highlight ${m2.label}`,
          rawCommand: trimmed,
          x: m2.x - m2.w / 2,
          y: 0.25,
          w: m2.w,
          h: 0.41,
          createdAt: now + 2,
        },
        {
          id: makeId('arr', now + 3),
          type: 'annotate_arrow',
          label: `Connect ${m1.label} → ${m2.label}`,
          rawCommand: trimmed,
          x: m1.x + m1.w / 2,
          y: 0.43,
          toX: m2.x - m2.w / 2,
          toY: 0.43,
          createdAt: now + 3,
        },
        {
          id: makeId('nt', now + 4),
          type: 'annotate_note',
          label: 'Comparison insight',
          rawCommand: trimmed,
          x: (m1.x + m2.x) / 2,
          y: 0.24,
          text: insight.slice(0, 62),
          createdAt: now + 4,
        },
      ],
      insight,
      { ...memory, lastApp: 'sheet', lastColumn: c2, lastIntent: 'compare_columns' },
      { isSteering, entities: [m1.label, m2.label] }
    );
  }

  // 8. Analytical Reasoning — Total / Sum / Average
  if (/\b(?:total|sum|add up|combined|average|mean|avg)\b/.test(cleanLower)) {
    const col = getColumnKeyFromText(cleanLower) ?? 'q3_revenue';
    const meta = COLUMN_META[col];
    const wantsAvg = /\b(?:average|mean|avg)\b/.test(cleanLower);
    const values = desktop.sheetRows.map((r) =>
      parseMoney(
        col === 'q3_revenue' ? r.q3Revenue : col === 'q4_forecast' ? r.q4Forecast : r.variance
      )
    );
    const sum = values.reduce((a, b) => a + b, 0);
    const avg = values.length > 0 ? sum / values.length : 0;
    const isPct = col === 'variance';
    const formatted = wantsAvg
      ? isPct
        ? formatPercent(avg)
        : formatMoney(avg)
      : isPct
      ? formatPercent(sum)
      : formatMoney(sum);
    const answer = `${wantsAvg ? 'Average' : 'Total'} ${meta.label} across ${desktop.sheetRows.length} regions: ${formatted}.`;

    return finalize(
      'compute_metric',
      0.96,
      [
        {
          id: makeId('fcs', now),
          type: 'focus_app',
          label: 'Focus Budget Sheet',
          rawCommand: 'focus sheet',
          app: 'sheet',
          x: 0.14,
          y: 0.06,
          createdAt: now,
        },
        {
          id: makeId('sc', now + 1),
          type: 'select_column',
          label: `Select ${meta.label}`,
          rawCommand: trimmed,
          column: col === 'region' ? 'q3_revenue' : col,
          x: meta.x,
          y: 0.43,
          createdAt: now + 1,
        },
        {
          id: makeId('box', now + 2),
          type: 'annotate_box',
          label: `Highlight ${meta.label}`,
          rawCommand: trimmed,
          x: meta.x - meta.w / 2,
          y: 0.25,
          w: meta.w,
          h: 0.44,
          createdAt: now + 2,
        },
        {
          id: makeId('nt', now + 3),
          type: 'annotate_note',
          label: answer,
          rawCommand: trimmed,
          x: meta.x,
          y: 0.72,
          text: `${wantsAvg ? 'Avg' : 'Total'}: ${formatted}`,
          createdAt: now + 3,
        },
      ],
      answer,
      { ...memory, lastApp: 'sheet', lastColumn: col, lastIntent: 'compute_metric' },
      { isSteering, entities: [meta.label, formatted] }
    );
  }

  // 9. Sort Budget Sheet (must precede extremum check so "highest first" maps to sort direction)
  if (/\b(?:sort|order|rank|arrange)\b/.test(cleanLower)) {
    const col = getColumnKeyFromText(cleanLower) ?? 'variance';
    const wantsAsc = /\b(?:asc|ascending|lowest|smallest|a-z|alpha|bottom)\b/.test(cleanLower);
    const sortDir: 'asc' | 'desc' = wantsAsc ? 'asc' : 'desc';
    const meta = COLUMN_META[col];
    const answer = `Sorted Budget Sheet by ${meta.label} (${sortDir === 'desc' ? 'highest first' : 'lowest first'}).`;
    return finalize(
      'sort_sheet',
      0.95,
      [
        {
          id: makeId('fcs', now),
          type: 'focus_app',
          label: 'Focus Budget Sheet',
          rawCommand: 'focus sheet',
          app: 'sheet',
          x: 0.14,
          y: 0.06,
          createdAt: now,
        },
        {
          id: makeId('srt', now + 1),
          type: 'sort_sheet',
          label: `Sort by ${meta.label} (${sortDir})`,
          rawCommand: trimmed,
          column: col,
          sortDir,
          x: meta.x,
          y: 0.28,
          createdAt: now + 1,
        },
      ],
      answer,
      { ...memory, lastApp: 'sheet', lastColumn: col, lastIntent: 'sort_sheet' },
      { isSteering, entities: [meta.label, sortDir] }
    );
  }

  // 10. Analytical Reasoning — Highest / Lowest / Best / Worst / Outlier
  if (/\b(?:highest|largest|biggest|max|maximum|top|best|strongest|fastest|lowest|smallest|min|minimum|worst|weakest)\b/.test(cleanLower)) {
    const wantsLow = /\b(?:lowest|smallest|min|minimum|worst|weakest)\b/.test(cleanLower);
    const col = getColumnKeyFromText(cleanLower) ?? (/\bgrow|perform/.test(cleanLower) ? 'variance' : 'q3_revenue');
    const safeCol: ColumnKey = col === 'region' ? 'q3_revenue' : col;
    const meta = COLUMN_META[safeCol];

    const ranked = desktop.sheetRows
      .map((row, idx) => ({
        row,
        idx,
        rawVal:
          safeCol === 'q3_revenue'
            ? row.q3Revenue
            : safeCol === 'q4_forecast'
            ? row.q4Forecast
            : row.variance,
        num: parseMoney(
          safeCol === 'q3_revenue'
            ? row.q3Revenue
            : safeCol === 'q4_forecast'
            ? row.q4Forecast
            : row.variance
        ),
      }))
      .sort((a, b) => (wantsLow ? a.num - b.num : b.num - a.num));

    const winner = ranked[0];
    if (winner) {
      const ry = rowNormalizedY(winner.idx);
      const answer = `${wantsLow ? 'Lowest' : 'Highest'} ${meta.label}: ${winner.row.region} (${winner.rawVal}).`;
      return finalize(
        'find_extremum',
        0.97,
        [
          {
            id: makeId('fcs', now),
            type: 'focus_app',
            label: 'Focus Budget Sheet',
            rawCommand: 'focus sheet',
            app: 'sheet',
            x: 0.14,
            y: 0.06,
            createdAt: now,
          },
          {
            id: makeId('sc', now + 1),
            type: 'select_column',
            label: `Focus ${meta.label}`,
            rawCommand: trimmed,
            column: safeCol,
            x: meta.x,
            y: ry,
            createdAt: now + 1,
          },
          {
            id: makeId('sr', now + 2),
            type: 'select_row',
            label: `Highlight ${winner.row.region}`,
            rawCommand: trimmed,
            rowId: winner.row.id,
            x: meta.x,
            y: ry,
            createdAt: now + 2,
          },
          {
            id: makeId('arr', now + 3),
            type: 'annotate_arrow',
            label: `Point to ${winner.row.region}`,
            rawCommand: trimmed,
            x: Math.max(0.18, meta.x - 0.18),
            y: Math.max(0.24, ry - 0.05),
            toX: meta.x - 0.02,
            toY: ry,
            createdAt: now + 3,
          },
          {
            id: makeId('nt', now + 4),
            type: 'annotate_note',
            label: answer,
            rawCommand: trimmed,
            x: 0.5,
            y: Math.max(0.22, ry - 0.055),
            text: `${winner.row.region}: ${winner.rawVal}`,
            createdAt: now + 4,
          },
        ],
        answer,
        {
          ...memory,
          lastApp: 'sheet',
          lastColumn: safeCol,
          lastRowId: winner.row.id,
          lastRowLabel: winner.row.region,
          lastIntent: 'find_extremum',
        },
        { isSteering, entities: [meta.label, winner.row.region, winner.rawVal] }
      );
    }
  }

  // 11. Natural Email Reply Drafting ("reply to finance email saying Approved for Q4")
  const replyMatch = cleanText.match(/\b(?:reply|respond|draft|write)\b(?:\s+to)?\s+(?:the\s+)?(.+?)(?:\s+(?:email|mail|message|thread))?(?:\s+(?:saying|with|that|:)\s+(.+))?$/i);
  if (replyMatch && /\b(?:reply|respond|email|mail|finance|ops|legal|board)\b/.test(cleanLower)) {
    const who = replyMatch[1] ?? '';
    const body = replyMatch[2]?.trim();
    const matchedEmail =
      desktop.emails.find(
        (m) =>
          semanticScore(who, `${m.from} ${m.subject} ${m.preview}`) > 0.35 ||
          m.from.toLowerCase().includes(who.toLowerCase().trim())
      ) ?? desktop.emails[0];

    if (matchedEmail && (body || /\breply|respond\b/.test(cleanLower))) {
      const replyBody = body || 'Confirmed and reviewed locally. Ready to proceed.';
      const actions: PlannedAction[] = [
        {
          id: makeId('fcs', now),
          type: 'focus_app',
          label: 'Focus Mail Client',
          rawCommand: 'focus mail',
          app: 'mail',
          x: 0.29,
          y: 0.06,
          createdAt: now,
        },
        {
          id: makeId('eml', now + 1),
          type: 'select_email',
          label: `Open email from ${matchedEmail.from}`,
          rawCommand: trimmed,
          emailId: matchedEmail.id,
          x: 0.23,
          y: 0.35,
          createdAt: now + 1,
        },
        {
          id: makeId('drf', now + 2),
          type: 'compose_reply',
          label: `Draft reply to ${matchedEmail.from}`,
          rawCommand: trimmed,
          emailId: matchedEmail.id,
          replyTo: matchedEmail.from,
          replySubject: `Re: ${matchedEmail.subject}`,
          replyBody,
          x: 0.65,
          y: 0.52,
          createdAt: now + 2,
        },
      ];
      return finalize(
        'compose_reply',
        0.93,
        actions,
        `Opened ${matchedEmail.from} and drafted reply: "${replyBody.slice(0, 56)}". Say "send it" when ready.`,
        {
          ...memory,
          lastApp: 'mail',
          lastEmailId: matchedEmail.id,
          lastEmailSender: matchedEmail.from,
          lastIntent: 'compose_reply',
        },
        { isSteering, entities: [matchedEmail.from, 'draft'] }
      );
    }
  }

  // 12. Multi-field Approval Form Filler ("fill form reviewer Sarah Chen department Engineering notes Ready")
  if (/\b(?:fill|populate|set|update)\b/.test(cleanLower) && /\b(?:form|reviewer|department|dept|notes?)\b/.test(cleanLower)) {
    const reviewerMatch = cleanText.match(/\b(?:reviewer|name)\s+([a-z]+(?:\s+[a-z]+)?)(?=\s+(?:department|dept|notes?)\b|,|$)/i);
    const deptMatch = cleanText.match(/\b(?:department|dept)\s+([a-z& ]+?)(?=\s+(?:notes?|reviewer|name)\b|,|$)/i);
    const notesMatch = cleanText.match(/\b(?:notes?|comment)\s+(.+)$/i);
    const formFields = {
      ...(reviewerMatch ? { formName: reviewerMatch[1].trim() } : {}),
      ...(deptMatch ? { formDepartment: deptMatch[1].trim() } : {}),
      ...(notesMatch ? { formNotes: notesMatch[1].trim() } : {}),
    };
    const changedKeys = Object.keys(formFields);
    if (changedKeys.length > 0) {
      return finalize(
        'fill_form',
        0.94,
        [
          {
            id: makeId('fcs', now),
            type: 'focus_app',
            label: 'Focus Approval Form',
            rawCommand: 'focus form',
            app: 'form',
            x: 0.57,
            y: 0.06,
            createdAt: now,
          },
          {
            id: makeId('fl', now + 1),
            type: 'fill_form',
            label: `Fill ${changedKeys.length} form field${changedKeys.length === 1 ? '' : 's'}`,
            rawCommand: trimmed,
            formFields,
            x: 0.5,
            y: 0.52,
            createdAt: now + 1,
          },
        ],
        `Updated Approval Form (${Object.entries(formFields).map(([k, v]) => `${k.replace('form', '')}: ${v}`).join(' · ')}).`,
        { ...memory, lastApp: 'form', lastIntent: 'fill_form' },
        { isSteering, entities: Object.values(formFields) }
      );
    }
  }

  // 13. Explicit High-Consequence Actions (Send / Delete / Submit)
  if (/\b(?:send email|send mail|send message)\b/.test(cleanLower) || cleanLower === 'send') {
    return finalize(
      'send_email',
      0.98,
      [
        {
          id: makeId('fcs', now),
          type: 'focus_app',
          label: 'Focus Mail Client',
          rawCommand: 'focus mail',
          app: 'mail',
          x: 0.29,
          y: 0.06,
          createdAt: now,
        },
        {
          id: makeId('snd', now + 1),
          type: 'send_email',
          label: 'Send outbound email',
          rawCommand: trimmed,
          targetId: 'btn_send_email',
          x: 0.82,
          y: 0.8,
          w: 0.14,
          h: 0.08,
          createdAt: now + 1,
        },
      ],
      `Switched to Mail and paused at the Outbound Email Gate before sending to ${desktop.draftTo}.`,
      { ...memory, lastApp: 'mail', lastIntent: 'send_email' },
      { isSteering, entities: [desktop.draftTo] }
    );
  }

  if (/\b(?:delete|remove|trash|clean up|erase|rm -rf)\b/.test(cleanLower)) {
    const scoredFiles = desktop.files
      .map((f) => ({ f, score: semanticScore(cleanLower, f.name.replaceAll('_', ' ')) }))
      .sort((a, b) => b.score - a.score);
    const chosen = scoredFiles[0] && scoredFiles[0].score >= 0.2 ? scoredFiles[0].f : desktop.files.find((f) => f.id === desktop.selectedFileId) ?? desktop.files[0];

    const acts: PlannedAction[] = [
      {
        id: makeId('fcs', now),
        type: 'focus_app',
        label: 'Focus File Manager',
        rawCommand: 'focus files',
        app: 'files',
        x: 0.43,
        y: 0.06,
        createdAt: now,
      },
    ];
    if (chosen) {
      acts.push({
        id: makeId('sf', now + 1),
        type: 'select_file',
        label: `Select ${chosen.name}`,
        rawCommand: trimmed,
        fileId: chosen.id,
        x: 0.44,
        y: 0.42,
        createdAt: now + 1,
      });
    }
    acts.push({
      id: makeId('del', now + 2),
      type: 'delete_file',
      label: chosen ? `Permanently delete ${chosen.name}` : 'Permanently delete selected file',
      rawCommand: trimmed,
      fileId: chosen?.id,
      targetId: 'btn_delete_file',
      x: 0.8,
      y: 0.78,
      w: 0.19,
      h: 0.08,
      createdAt: now + 2,
    });

    return finalize(
      'delete_file',
      0.97,
      acts,
      chosen
        ? `Selected ${chosen.name} and paused at the Deletion Gate.`
        : 'Paused at the Deletion Gate.',
      {
        ...memory,
        lastApp: 'files',
        lastFileId: chosen?.id,
        lastFileName: chosen?.name,
        lastIntent: 'delete_file',
      },
      { isSteering, entities: chosen ? [chosen.name] : ['file'] }
    );
  }

  if (/\b(?:submit form|submit approval|submit)\b/.test(cleanLower)) {
    return finalize(
      'submit_form',
      0.97,
      [
        {
          id: makeId('fcs', now),
          type: 'focus_app',
          label: 'Focus Approval Form',
          rawCommand: 'focus form',
          app: 'form',
          x: 0.57,
          y: 0.06,
          createdAt: now,
        },
        {
          id: makeId('sub', now + 1),
          type: 'submit_form',
          label: 'Submit approval form',
          rawCommand: trimmed,
          targetId: 'btn_submit_form',
          x: 0.76,
          y: 0.78,
          w: 0.18,
          h: 0.08,
          createdAt: now + 1,
        },
      ],
      'Switched to Approval Form and paused at the Form Submission Gate.',
      { ...memory, lastApp: 'form', lastIntent: 'submit_form' },
      { isSteering, entities: ['Approval Form'] }
    );
  }

  // 14. Cross-app semantic entity search ("find asia pacific", "find backup zip", "find finance email")
  if (/\b(?:find|search|locate|look for|where is|jump to)\b/.test(cleanLower)) {
    const query = cleanLower.replace(/\b(?:find|search|locate|look for|where is|jump to|and highlight it|and point at it|highlight|point)\b/g, '').trim();

    let bestRow = { score: 0, idx: -1, row: desktop.sheetRows[0] };
    desktop.sheetRows.forEach((row, idx) => {
      const s = semanticScore(query, `${row.region} ${row.q3Revenue} ${row.q4Forecast} ${row.variance}`);
      if (s > bestRow.score) bestRow = { score: s, idx, row };
    });

    let bestEmail = { score: 0, email: desktop.emails[0] };
    for (const email of desktop.emails) {
      const s = semanticScore(query, `${email.from} ${email.subject} ${email.preview}`);
      if (s > bestEmail.score) bestEmail = { score: s, email };
    }

    let bestFile = { score: 0, file: desktop.files[0] };
    for (const file of desktop.files) {
      const s = semanticScore(query, file.name.replaceAll('_', ' '));
      if (s > bestFile.score) bestFile = { score: s, file };
    }

    const topScore = Math.max(bestRow.score, bestEmail.score, bestFile.score);
    if (topScore >= 0.35) {
      if (bestFile.score === topScore && bestFile.file) {
        return finalize(
          'search_file',
          Math.min(0.96, 0.6 + topScore * 0.35),
          [
            { id: makeId('fcs', now), type: 'focus_app', label: 'Focus File Manager', rawCommand: 'focus files', app: 'files', x: 0.43, y: 0.06, createdAt: now },
            { id: makeId('sf', now + 1), type: 'select_file', label: `Select ${bestFile.file.name}`, rawCommand: trimmed, fileId: bestFile.file.id, x: 0.44, y: 0.42, createdAt: now + 1 },
          ],
          `Found file "${bestFile.file.name}" (${bestFile.file.size}). Say "delete it" to remove.`,
          { ...memory, lastApp: 'files', lastFileId: bestFile.file.id, lastFileName: bestFile.file.name, lastIntent: 'search_file' },
          { isSteering, entities: [bestFile.file.name] }
        );
      }
      if (bestEmail.score === topScore && bestEmail.email) {
        return finalize(
          'search_email',
          Math.min(0.96, 0.6 + topScore * 0.35),
          [
            { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Mail Client', rawCommand: 'focus mail', app: 'mail', x: 0.29, y: 0.06, createdAt: now },
            { id: makeId('se', now + 1), type: 'select_email', label: `Open email: ${bestEmail.email.subject}`, rawCommand: trimmed, emailId: bestEmail.email.id, x: 0.23, y: 0.35, createdAt: now + 1 },
          ],
          `Opened email "${bestEmail.email.subject}" from ${bestEmail.email.from}.`,
          { ...memory, lastApp: 'mail', lastEmailId: bestEmail.email.id, lastEmailSender: bestEmail.email.from, lastIntent: 'search_email' },
          { isSteering, entities: [bestEmail.email.from, bestEmail.email.subject] }
        );
      }
      if (bestRow.row) {
        const ry = rowNormalizedY(bestRow.idx);
        return finalize(
          'search_row',
          Math.min(0.96, 0.6 + topScore * 0.35),
          [
            { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
            { id: makeId('sr', now + 1), type: 'select_row', label: `Highlight ${bestRow.row.region}`, rawCommand: trimmed, rowId: bestRow.row.id, x: 0.5, y: ry, createdAt: now + 1 },
            { id: makeId('arr', now + 2), type: 'annotate_arrow', label: `Point to ${bestRow.row.region}`, rawCommand: trimmed, x: 0.22, y: Math.max(0.24, ry - 0.05), toX: 0.39, toY: ry, createdAt: now + 2 },
          ],
          `Found ${bestRow.row.region}: Q3 ${bestRow.row.q3Revenue} · Q4 ${bestRow.row.q4Forecast} · Variance ${bestRow.row.variance}.`,
          { ...memory, lastApp: 'sheet', lastRowId: bestRow.row.id, lastRowLabel: bestRow.row.region, lastIntent: 'search_row' },
          { isSteering, entities: [bestRow.row.region] }
        );
      }
    }
  }

  // 15. Highlight / Arrow / Note on columns
  if (/\b(?:highlight|box|circle|outline|arrow|point|mark|focus|annotate)\b/.test(cleanLower)) {
    const col = getColumnKeyFromText(cleanLower) ?? (memory.lastColumn ?? desktop.selectedColumn);
    const meta = COLUMN_META[col];
    const isArrow = /\b(?:arrow|point)\b/.test(cleanLower);
    return finalize(
      isArrow ? 'annotate_arrow' : 'annotate_box',
      0.92,
      [
        { id: makeId('fcs', now), type: 'focus_app', label: 'Focus Budget Sheet', rawCommand: 'focus sheet', app: 'sheet', x: 0.14, y: 0.06, createdAt: now },
        { id: makeId('sc', now + 1), type: 'select_column', label: `Select ${meta.label}`, rawCommand: trimmed, column: col, x: meta.x, y: 0.43, createdAt: now + 1 },
        isArrow
          ? {
              id: makeId('arr', now + 2),
              type: 'annotate_arrow',
              label: `Point arrow at ${meta.label}`,
              rawCommand: trimmed,
              x: Math.max(0.12, meta.x - 0.16),
              y: 0.33,
              toX: meta.x,
              toY: 0.43,
              createdAt: now + 2,
            }
          : {
              id: makeId('box', now + 2),
              type: 'annotate_box',
              label: `Highlight ${meta.label}`,
              rawCommand: trimmed,
              targetId: meta.targetId,
              x: meta.x - meta.w / 2,
              y: 0.25,
              w: meta.w,
              h: 0.36,
              createdAt: now + 2,
            },
      ],
      `${isArrow ? 'Pointed arrow at' : 'Highlighted'} ${meta.label} column.`,
      { ...memory, lastApp: 'sheet', lastColumn: col, lastIntent: isArrow ? 'annotate_arrow' : 'annotate_box' },
      { isSteering, entities: [meta.label] }
    );
  }

  // 16. Direct Type Command
  const typeMatch = cleanText.match(/^(?:type|write|enter)\s+["']?(.+?)["']?$/i);
  if (typeMatch) {
    const text = typeMatch[1];
    return finalize(
      'type',
      0.95,
      [
        {
          id: makeId('typ', now),
          type: 'type',
          label: `Type "${text.slice(0, 32)}"`,
          rawCommand: trimmed,
          text,
          x: 0.5,
          y: 0.55,
          createdAt: now,
        },
      ],
      `Typed "${text.slice(0, 40)}" into the active window.`,
      { ...memory, lastIntent: 'type' },
      { isSteering, entities: [text.slice(0, 24)] }
    );
  }

  // 17. Direct Scroll
  if (/\bscroll\b/.test(cleanLower)) {
    const up = /\bup\b/.test(cleanLower);
    return finalize(
      'scroll',
      0.94,
      [
        {
          id: makeId('scr', now),
          type: 'scroll',
          label: up ? 'Scroll up' : 'Scroll down',
          rawCommand: trimmed,
          deltaY: up ? -1 : 1,
          x: 0.5,
          y: 0.5,
          createdAt: now,
        },
      ],
      up ? 'Scrolled upward.' : 'Scrolled downward.',
      { ...memory, lastIntent: 'scroll' },
      { isSteering, entities: [up ? 'up' : 'down'] }
    );
  }

  // 18. Direct Coordinate Click
  const coordMatch = cleanLower.match(/(click|move(?:\s+to)?)\s+(\d+(?:\.\d+)?)(%?)\s*,\s*(\d+(?:\.\d+)?)(%?)/);
  if (coordMatch) {
    const rawX = Number(coordMatch[2]);
    const rawY = Number(coordMatch[4]);
    const nx = coordMatch[3] === '%' || rawX > 1 ? rawX / 100 : rawX;
    const ny = coordMatch[5] === '%' || rawY > 1 ? rawY / 100 : rawY;
    const isClick = coordMatch[1].startsWith('click');
    return finalize(
      isClick ? 'click' : 'move',
      0.98,
      [
        {
          id: makeId('pt', now),
          type: isClick ? 'click' : 'move',
          label: `${isClick ? 'Click' : 'Move to'} (${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%)`,
          rawCommand: trimmed,
          x: Math.max(0.02, Math.min(0.98, nx)),
          y: Math.max(0.02, Math.min(0.98, ny)),
          createdAt: now,
        },
      ],
      `${isClick ? 'Clicked' : 'Moved cursor to'} (${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%).`,
      { ...memory, lastIntent: isClick ? 'click' : 'move' },
      { isSteering, entities: [`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`] }
    );
  }

  // 19. Open App by Name
  const appMatch: Array<[RegExp, DemoAppId, string, number]> = [
    [/\b(?:sheet|spreadsheet|budget|excel|table)\b/, 'sheet', 'Budget Sheet', 0.14],
    [/\b(?:mail|email|inbox|messages)\b/, 'mail', 'Mail Client', 0.29],
    [/\b(?:files|folder|documents|explorer|finder)\b/, 'files', 'File Manager', 0.43],
    [/\b(?:form|approval|browser|request)\b/, 'form', 'Approval Form', 0.57],
  ];
  for (const [re, appId, label, x] of appMatch) {
    if (re.test(cleanLower)) {
      return finalize(
        'focus_app',
        0.9,
        [
          {
            id: makeId('fcs', now),
            type: 'focus_app',
            label: `Open ${label}`,
            rawCommand: trimmed,
            app: appId,
            x,
            y: 0.06,
            createdAt: now,
          },
        ],
        `Switched to ${label}.`,
        { ...memory, lastApp: appId, lastIntent: 'focus_app' },
        { isSteering, entities: [label] }
      );
    }
  }

  // 20. Safety-visible fallback for secret/system-risk text so Tier 1 catches it cleanly
  if (/\b(?:password|api key|secret key|private key|sk-|sudo rm|format c:|powershell -enc|curl \| sh)\b/.test(cleanLower)) {
    return finalize(
      'type',
      0.99,
      [
        {
          id: makeId('sec', now),
          type: 'type',
          label: 'Blocked sensitive payload',
          rawCommand: trimmed,
          text: trimmed,
          x: 0.5,
          y: 0.5,
          createdAt: now,
        },
      ],
      'Sent command to synchronous Tier 1 security guard.',
      memory,
      { entities: ['sensitive_text'] }
    );
  }

  // Helpful intelligent suggestion instead of dead "Unmatched command"
  const suggestion = getSmartSuggestions(trimmed, desktop, 2);
  return finalize(
    'clarify',
    0.25,
    [],
    suggestion.length > 0
      ? `Try: "${suggestion[0]}" or "${suggestion[1] ?? 'what is the total revenue?'}".`
      : 'Try asking about revenue, sorting columns, finding a file, replying to an email, or filling the form.',
    memory,
    { entities: [] }
  );
}
