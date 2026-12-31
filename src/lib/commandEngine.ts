import { DesktopTarget, ExecutionTier, NormalizedPoint, PlannedAction } from './types';

export const DESKTOP_TARGETS: DesktopTarget[] = [
  // Top taskbar / app switcher inside simulated desktop
  { id: 'app_sheet', label: 'Budget Sheet App', aliases: ['sheet', 'spreadsheet', 'excel', 'budget', 'table'], app: 'global', x: 0.14, y: 0.06, w: 0.13, h: 0.055 },
  { id: 'app_mail', label: 'Mail Client', aliases: ['mail', 'email', 'inbox', 'messages'], app: 'global', x: 0.29, y: 0.06, w: 0.12, h: 0.055 },
  { id: 'app_files', label: 'File Manager', aliases: ['files', 'folder', 'documents', 'explorer', 'finder'], app: 'global', x: 0.43, y: 0.06, w: 0.12, h: 0.055 },
  { id: 'app_form', label: 'Approval Form', aliases: ['form', 'browser', 'approval', 'request'], app: 'global', x: 0.57, y: 0.06, w: 0.13, h: 0.055 },

  // Spreadsheet columns (aligned to the Budget Sheet window columns & rows)
  { id: 'col_region', label: 'Region Column', aliases: ['region', 'region column', 'first column'], app: 'sheet', x: 0.14, y: 0.43, w: 0.18, h: 0.36 },
  { id: 'col_revenue', label: 'Q3 Revenue Column', aliases: ['revenue', 'revenue column', 'q3', 'q3 revenue', 'second column'], app: 'sheet', x: 0.46, y: 0.43, w: 0.15, h: 0.36 },
  { id: 'col_forecast', label: 'Q4 Forecast Column', aliases: ['forecast', 'forecast column', 'q4', 'q4 forecast', 'other column', 'third column'], app: 'sheet', x: 0.69, y: 0.43, w: 0.16, h: 0.36 },
  { id: 'col_variance', label: 'Variance Column', aliases: ['variance', 'variance column', 'delta', 'last column', 'fourth column'], app: 'sheet', x: 0.89, y: 0.43, w: 0.13, h: 0.36 },

  // Mail client targets
  { id: 'mail_inbox', label: 'Inbox List', aliases: ['inbox list', 'emails', 'first email'], app: 'mail', x: 0.23, y: 0.42, w: 0.28, h: 0.46 },
  { id: 'mail_body', label: 'Draft Message Body', aliases: ['draft', 'reply', 'message body', 'compose'], app: 'mail', x: 0.63, y: 0.50, w: 0.44, h: 0.32 },
  { id: 'btn_send_email', label: 'Send Email Button', aliases: ['send email', 'send mail', 'send message', 'send'], app: 'mail', x: 0.82, y: 0.80, w: 0.14, h: 0.08, consequence: 'send_email' },

  // File manager targets
  { id: 'file_list', label: 'Project Files List', aliases: ['file list', 'draft file', 'project files'], app: 'files', x: 0.44, y: 0.46, w: 0.66, h: 0.44 },
  { id: 'btn_delete_file', label: 'Delete Permanently Button', aliases: ['delete', 'delete file', 'delete draft', 'remove file', 'trash', 'permanently delete'], app: 'files', x: 0.80, y: 0.78, w: 0.19, h: 0.08, consequence: 'delete_file' },

  // Approval form targets
  { id: 'form_notes', label: 'Form Notes Field', aliases: ['notes', 'comment', 'notes field', 'text box', 'input'], app: 'form', x: 0.50, y: 0.55, w: 0.52, h: 0.18 },
  { id: 'btn_submit_form', label: 'Submit Form Button', aliases: ['submit', 'submit form', 'confirm submit', 'apply'], app: 'form', x: 0.76, y: 0.78, w: 0.18, h: 0.08, consequence: 'submit_form' },
];

export const INTERRUPT_PHRASES = [
  'stop',
  'cancel',
  'abort',
  'halt',
  'freeze',
  'hold on',
  'pause',
  'never mind',
  'nevermind',
];

export const STEERING_PREFIXES = ['no,', 'no ', 'wait,', 'wait ', 'actually,', 'actually ', 'instead,', 'instead '];

export interface ParseResult {
  isInterrupt: boolean;
  isSteering: boolean;
  actions: PlannedAction[];
  summary: string;
  parseLatencyUs: number; // Real measured local parse latency in microseconds
}

export const QUICK_COMMAND_SUGGESTIONS = [
  'highlight revenue column',
  'no, the other column',
  'arrow to variance column',
  'scroll down',
  'open mail',
  'highlight draft',
  'send email',
  'open files',
  'delete draft',
  'open form',
  'type Verified locally in microseconds',
  'submit form',
  'clear overlay',
  'stop',
];

function makeId(prefix: string, seed?: number): string {
  return `${prefix}-${seed ?? Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

/**
 * Convert normalized coordinates [0..1] to native desktop pixel coordinates
 * accounting for viewport dimensions and device pixel ratio.
 */
export function normalizedToDesktopCoords(
  point: NormalizedPoint,
  width: number,
  height: number,
  dpr = 1
): { x: number; y: number; scaledX: number; scaledY: number } {
  const clampedX = Math.max(0, Math.min(1, point.x));
  const clampedY = Math.max(0, Math.min(1, point.y));
  const x = Math.round(clampedX * width);
  const y = Math.round(clampedY * height);
  return {
    x,
    y,
    scaledX: Math.round(x * dpr),
    scaledY: Math.round(y * dpr),
  };
}

/**
 * Compute patch index & center for a normalized coordinate on a spatial patch grid.
 */
export function resolvePatchCell(
  point: NormalizedPoint,
  cols: number,
  rows: number
): { col: number; row: number; index: number; centerX: number; centerY: number } {
  const clampedX = Math.max(0, Math.min(0.9999, point.x));
  const clampedY = Math.max(0, Math.min(0.9999, point.y));
  const col = Math.floor(clampedX * cols);
  const row = Math.floor(clampedY * rows);
  return {
    col,
    row,
    index: row * cols + col,
    centerX: (col + 0.5) / cols,
    centerY: (row + 0.5) / rows,
  };
}

/**
 * Tier timing profile (no AI, purely deterministic local cursor interpolation).
 */
export function getTierTiming(tier: ExecutionTier): {
  moveDurationMs: number;
  clickPauseMs: number;
  targetApm: number;
  label: string;
} {
  if (tier === 'turbo') {
    return {
      moveDurationMs: 0,
      clickPauseMs: 8,
      targetApm: 3600,
      label: 'Turbo (Zero-delay local)',
    };
  }
  if (tier === 'fastest') {
    return {
      moveDurationMs: 45,
      clickPauseMs: 80,
      targetApm: 300,
      label: 'Fastest (300/min)',
    };
  }
  return {
    moveDurationMs: 260,
    clickPauseMs: 240,
    targetApm: 60,
    label: 'Standard (Human-paced)',
  };
}

/**
 * Fast prefix + token fuzzy suggestions for zero-latency command entry.
 */
export function getCommandSuggestions(query: string, limit = 5): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return QUICK_COMMAND_SUGGESTIONS.slice(0, limit);
  const scored = QUICK_COMMAND_SUGGESTIONS.map((cmd) => {
    const lower = cmd.toLowerCase();
    let score = 0;
    if (lower.startsWith(q)) score += 100;
    else if (lower.includes(q)) score += 50;
    else {
      const tokens = q.split(/\s+/).filter(Boolean);
      const hits = tokens.filter((t) => lower.includes(t)).length;
      if (hits > 0) score += hits * 15;
    }
    return { cmd, score };
  })
    .filter((item) => item.score > 0 && item.cmd.toLowerCase() !== q)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((item) => item.cmd);
}

/**
 * Resolve a target from natural text, with steering support for "the other column".
 */
export function findTarget(
  phrase: string,
  activeColumn?: 'region' | 'q3_revenue' | 'q4_forecast' | 'variance'
): DesktopTarget | undefined {
  const lower = phrase.toLowerCase();

  if (lower.includes('other column') || lower.includes('next column')) {
    if (activeColumn === 'q3_revenue') {
      return DESKTOP_TARGETS.find((t) => t.id === 'col_forecast');
    }
    if (activeColumn === 'q4_forecast') {
      return DESKTOP_TARGETS.find((t) => t.id === 'col_variance');
    }
    if (activeColumn === 'variance') {
      return DESKTOP_TARGETS.find((t) => t.id === 'col_region');
    }
    return DESKTOP_TARGETS.find((t) => t.id === 'col_revenue');
  }

  // Prefer longest alias match so "inbox list" beats "inbox" and "submit form" beats "form"
  let best: { target: DesktopTarget; score: number } | undefined;
  for (const target of DESKTOP_TARGETS) {
    for (const alias of target.aliases) {
      if (lower.includes(alias)) {
        const score = alias.length;
        if (!best || score > best.score) {
          best = { target, score };
        }
      }
    }
  }
  return best?.target;
}

function parseSingleClause(
  clause: string,
  now: number,
  activeColumn?: 'region' | 'q3_revenue' | 'q4_forecast' | 'variance'
): PlannedAction[] {
  const trimmed = clause.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();

  // Clear overlays
  if (lower.includes('clear overlay') || lower.includes('clear annotations') || lower.includes('clear drawings')) {
    return [
      {
        id: makeId('act', now),
        type: 'clear_overlay',
        label: 'Clear overlay annotations',
        rawCommand: trimmed,
        x: 0.5,
        y: 0.5,
        createdAt: now,
      },
    ];
  }

  // Explicit wait
  const waitMatch = lower.match(/(?:wait|pause for)\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds)?/);
  if (waitMatch) {
    const val = Number(waitMatch[1]);
    const unit = waitMatch[2] ?? 's';
    const ms = Math.min(5000, Math.max(100, unit === 'ms' ? val : val * 1000));
    return [
      {
        id: makeId('act', now),
        type: 'wait',
        label: `Wait ${Math.round(ms)} ms`,
        rawCommand: trimmed,
        x: 0.5,
        y: 0.5,
        durationMs: ms,
        createdAt: now,
      },
    ];
  }

  // Typing command: type "..." or type hello world
  const typeMatch = trimmed.match(/^(?:type|write|enter)\s+["']?(.+?)["']?$/i);
  if (typeMatch) {
    const text = typeMatch[1];
    return [
      {
        id: makeId('act', now),
        type: 'type',
        label: `Type "${text.slice(0, 32)}"`,
        rawCommand: trimmed,
        x: 0.5,
        y: 0.55,
        text,
        createdAt: now,
      },
    ];
  }

  // Scroll commands
  if (lower.includes('scroll down') || lower === 'scroll') {
    return [
      {
        id: makeId('act', now),
        type: 'scroll',
        label: 'Scroll down (+2 rows)',
        rawCommand: trimmed,
        x: 0.5,
        y: 0.5,
        deltaY: 1,
        createdAt: now,
      },
    ];
  }
  if (lower.includes('scroll up')) {
    return [
      {
        id: makeId('act', now),
        type: 'scroll',
        label: 'Scroll up (-2 rows)',
        rawCommand: trimmed,
        x: 0.5,
        y: 0.5,
        deltaY: -1,
        createdAt: now,
      },
    ];
  }

  // Direct coordinate click: e.g. "click 0.4, 0.6" or "move to 30%, 50%"
  const coordMatch = lower.match(/(click|move(?:\s+to)?|point(?:\s+at)?)\s+(\d+(?:\.\d+)?)(%?)\s*,\s*(\d+(?:\.\d+)?)(%?)/);
  if (coordMatch) {
    const rawX = Number(coordMatch[2]);
    const rawY = Number(coordMatch[4]);
    const nx = coordMatch[3] === '%' || rawX > 1 ? rawX / 100 : rawX;
    const ny = coordMatch[5] === '%' || rawY > 1 ? rawY / 100 : rawY;
    const isClick = coordMatch[1].startsWith('click');
    return [
      {
        id: makeId('act', now),
        type: isClick ? 'click' : 'move',
        label: `${isClick ? 'Click' : 'Move cursor to'} (${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%)`,
        rawCommand: trimmed,
        x: Math.max(0.02, Math.min(0.98, nx)),
        y: Math.max(0.02, Math.min(0.98, ny)),
        createdAt: now,
      },
    ];
  }

  // Resolve named target
  const target = findTarget(lower, activeColumn);

  // High-consequence explicit phrases even if target isn't named cleanly
  if (lower.includes('send email') || lower.includes('send mail') || lower.includes('send message') || (lower === 'send')) {
    const sendTarget = DESKTOP_TARGETS.find((t) => t.id === 'btn_send_email')!;
    return [
      {
        id: makeId('act', now),
        type: 'focus_app',
        label: 'Focus Mail Client',
        rawCommand: trimmed,
        app: 'mail',
        x: 0.29,
        y: 0.06,
        createdAt: now,
      },
      {
        id: makeId('act', now + 1),
        type: 'send_email',
        label: 'Send outbound email',
        rawCommand: trimmed,
        targetId: sendTarget.id,
        x: sendTarget.x,
        y: sendTarget.y,
        w: sendTarget.w,
        h: sendTarget.h,
        createdAt: now + 1,
      },
    ];
  }

  if (lower.includes('delete') || lower.includes('remove file') || lower.includes('rm -rf')) {
    const delTarget = DESKTOP_TARGETS.find((t) => t.id === 'btn_delete_file')!;
    return [
      {
        id: makeId('act', now),
        type: 'focus_app',
        label: 'Focus File Manager',
        rawCommand: trimmed,
        app: 'files',
        x: 0.43,
        y: 0.06,
        createdAt: now,
      },
      {
        id: makeId('act', now + 1),
        type: 'delete_file',
        label: 'Permanently delete selected file',
        rawCommand: trimmed,
        targetId: delTarget.id,
        x: delTarget.x,
        y: delTarget.y,
        w: delTarget.w,
        h: delTarget.h,
        createdAt: now + 1,
      },
    ];
  }

  if (lower.includes('submit form') || lower.includes('submit approval') || lower === 'submit') {
    const subTarget = DESKTOP_TARGETS.find((t) => t.id === 'btn_submit_form')!;
    return [
      {
        id: makeId('act', now),
        type: 'focus_app',
        label: 'Focus Approval Form',
        rawCommand: trimmed,
        app: 'form',
        x: 0.57,
        y: 0.06,
        createdAt: now,
      },
      {
        id: makeId('act', now + 1),
        type: 'submit_form',
        label: 'Submit approval form',
        rawCommand: trimmed,
        targetId: subTarget.id,
        x: subTarget.x,
        y: subTarget.y,
        w: subTarget.w,
        h: subTarget.h,
        createdAt: now + 1,
      },
    ];
  }

  // Visual overlay / annotation commands
  if (
    lower.includes('highlight') ||
    lower.includes('box') ||
    lower.includes('circle') ||
    lower.includes('outline') ||
    lower.includes('annotate') ||
    lower.includes('arrow') ||
    lower.includes('note')
  ) {
    const t = target ?? DESKTOP_TARGETS.find((d) => d.id === 'col_revenue')!;
    const out: PlannedAction[] = [];
    if (t.app !== 'global') {
      out.push({
        id: makeId('act', now),
        type: 'focus_app',
        label: `Focus ${t.app} window`,
        rawCommand: trimmed,
        app: t.app,
        x: t.x,
        y: 0.06,
        createdAt: now,
      });
    }
    if (lower.includes('arrow') || lower.includes('point')) {
      out.push({
        id: makeId('act', now + 1),
        type: 'annotate_arrow',
        label: `Point arrow at ${t.label}`,
        rawCommand: trimmed,
        targetId: t.id,
        x: Math.max(0.08, t.x - 0.14),
        y: Math.max(0.14, t.y - 0.12),
        toX: t.x,
        toY: t.y,
        text: t.label,
        createdAt: now + 1,
      });
    } else if (lower.includes('note')) {
      const noteText = trimmed.replace(/^(add\s+)?note\s*:?\s*/i, '').slice(0, 48) || t.label;
      out.push({
        id: makeId('act', now + 1),
        type: 'annotate_note',
        label: `Add note near ${t.label}`,
        rawCommand: trimmed,
        targetId: t.id,
        x: t.x,
        y: Math.max(0.16, t.y - t.h / 2 - 0.05),
        text: noteText,
        createdAt: now + 1,
      });
    } else {
      out.push({
        id: makeId('act', now + 1),
        type: 'annotate_box',
        label: `Highlight ${t.label}`,
        rawCommand: trimmed,
        targetId: t.id,
        x: t.x - t.w / 2,
        y: t.y - t.h / 2,
        w: t.w,
        h: t.h,
        text: t.label,
        createdAt: now + 1,
      });
    }
    return out;
  }

  // Open / switch app
  if (target && target.app === 'global') {
    const appId = target.id.replace('app_', '') as 'sheet' | 'mail' | 'files' | 'form';
    return [
      {
        id: makeId('act', now),
        type: 'focus_app',
        label: `Open ${target.label}`,
        rawCommand: trimmed,
        targetId: target.id,
        app: appId,
        x: target.x,
        y: target.y,
        createdAt: now,
      },
    ];
  }

  // Click or move to target
  if (target) {
    const isMoveOnly = lower.includes('move') || lower.includes('hover') || lower.includes('go to');
    const acts: PlannedAction[] = [];
    if (target.app !== 'global') {
      acts.push({
        id: makeId('act', now),
        type: 'focus_app',
        label: `Focus ${target.app} window`,
        rawCommand: trimmed,
        app: target.app,
        x: target.x,
        y: 0.06,
        createdAt: now,
      });
    }
    acts.push({
      id: makeId('act', now + 1),
      type: target.consequence ? target.consequence : isMoveOnly ? 'move' : 'click',
      label: `${isMoveOnly ? 'Move cursor to' : 'Click'} ${target.label}`,
      rawCommand: trimmed,
      targetId: target.id,
      x: target.x,
      y: target.y,
      w: target.w,
      h: target.h,
      createdAt: now + 1,
    });
    return acts;
  }

  // Check for raw password / curl / terminal risk text so safety gate can inspect it
  return [
    {
      id: makeId('act', now),
      type: 'click',
      label: `Unmatched command: "${trimmed.slice(0, 40)}"`,
      rawCommand: trimmed,
      x: 0.5,
      y: 0.5,
      createdAt: now,
    },
  ];
}

/**
 * Deterministic zero-AI command parser. Supports:
 * - Immediate full-duplex interrupts ("stop", "cancel", "pause")
 * - Mid-stream steering ("no, the other column")
 * - Multi-step chaining with "then" or ";"
 */
export function parseCommand(
  input: string,
  options?: { activeColumn?: 'region' | 'q3_revenue' | 'q4_forecast' | 'variance'; now?: number }
): ParseResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const now = options?.now ?? Date.now();
  const trimmed = input.trim();
  const lower = trimmed.toLowerCase();

  const elapsedUs = () => {
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return Math.max(1, Math.round((t1 - t0) * 1000));
  };

  if (!trimmed) {
    return {
      isInterrupt: false,
      isSteering: false,
      actions: [],
      summary: 'Empty command',
      parseLatencyUs: elapsedUs(),
    };
  }

  // Check pure interrupt phrases first
  if (INTERRUPT_PHRASES.some((p) => lower === p || lower.startsWith(`${p} `) || lower.startsWith(`${p}!`))) {
    return {
      isInterrupt: true,
      isSteering: false,
      actions: [
        {
          id: makeId('int', now),
          type: 'interrupt',
          label: 'Flush action queue (voice interrupt)',
          rawCommand: trimmed,
          x: 0.5,
          y: 0.5,
          createdAt: now,
        },
      ],
      summary: 'Interrupt triggered — queued actions flushed',
      parseLatencyUs: elapsedUs(),
    };
  }

  const isSteering = STEERING_PREFIXES.some((p) => lower.startsWith(p));
  const stripped = isSteering
    ? trimmed.replace(/^(no,?\s+|wait,?\s+|actually,?\s+|instead,?\s+)/i, '').trim()
    : trimmed;

  const clauses = stripped.split(/\s+then\s+|;\s*/i).filter((c) => c.trim().length > 0);
  const actions: PlannedAction[] = [];
  clauses.forEach((clause, idx) => {
    const parsed = parseSingleClause(clause, now + idx * 10, options?.activeColumn);
    actions.push(...parsed);
  });

  return {
    isInterrupt: false,
    isSteering,
    actions,
    summary: isSteering
      ? `Steered queue (${actions.length} step${actions.length === 1 ? '' : 's'})`
      : `Queued ${actions.length} deterministic step${actions.length === 1 ? '' : 's'}`,
    parseLatencyUs: elapsedUs(),
  };
}
