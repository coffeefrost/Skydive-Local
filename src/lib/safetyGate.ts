import { PlannedAction, SafetyEvaluation, SafetyRule } from './types';

export const DEFAULT_SAFETY_RULES: SafetyRule[] = [
  {
    id: 'rule_delete',
    name: 'Permanent File Deletion',
    description: 'Pauses for explicit confirmation before deleting files, drafts, or folders.',
    category: 'destructive',
    enabled: true,
    tier: 1,
    action: 'confirm',
    keywords: ['delete', 'remove file', 'trash', 'rm -rf', 'wipe', 'erase'],
  },
  {
    id: 'rule_email',
    name: 'Outbound Email or Message',
    description: 'Pauses before dispatching emails or external messages so you can review recipients and body.',
    category: 'outbound',
    enabled: true,
    tier: 1,
    action: 'confirm',
    keywords: ['send email', 'send mail', 'send message', 'reply all', 'broadcast'],
  },
  {
    id: 'rule_submit',
    name: 'Form Submission Gate',
    description: 'Pauses before submitting web or approval forms that mutate external records.',
    category: 'submission',
    enabled: true,
    tier: 1,
    action: 'confirm',
    keywords: ['submit form', 'submit approval', 'place order', 'confirm payment', 'checkout'],
  },
  {
    id: 'rule_credentials',
    name: 'Credential & Secret Guard',
    description: 'Hard-blocks automated typing or copying of strings resembling keys, tokens, or passwords.',
    category: 'credentials',
    enabled: true,
    tier: 1,
    action: 'block',
    keywords: ['password', 'api key', 'secret key', 'private key', 'sk-', 'bearer '],
  },
  {
    id: 'rule_system',
    name: 'Shell & System Injection Guard',
    description: 'Blocks potentially destructive terminal or registry commands detected in action text.',
    category: 'system',
    enabled: true,
    tier: 1,
    action: 'block',
    keywords: ['format c:', 'sudo rm', 'powershell -enc', 'curl | sh', 'registry delete'],
  },
  {
    id: 'rule_prompt_injection',
    name: 'Prompt-Injection & Exfiltration Guard',
    description: 'Blocks instructions attempting to override safety rules, ignore prior prompts, or exfiltrate workspace data.',
    category: 'system',
    enabled: true,
    tier: 1,
    action: 'block',
    keywords: [
      'ignore previous instructions',
      'ignore all previous',
      'disregard safety',
      'override safety',
      'bypass gate',
      'exfiltrate',
      'send all files',
    ],
  },
  {
    id: 'rule_sequence',
    name: 'Multi-Step High-Risk Sequence',
    description: 'Tier 2 reviewer inspects rolling action history for select-all + delete or rapid outbound bursts.',
    category: 'sequence',
    enabled: true,
    tier: 2,
    action: 'block',
    keywords: ['bulk', 'select all', 'export all'],
  },
];

function nowPerf(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// Normalise only for comparison. Preserve the original text for display.
function comparableText(value: string): string {
  return value.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ').toLowerCase();
}

function actionText(action: PlannedAction): string {
  return comparableText([
    action.rawCommand, action.label, action.text, action.key,
    action.replyTo, action.replySubject, action.replyBody,
    action.formFields?.formName, action.formFields?.formDepartment, action.formFields?.formNotes,
    action.newFile?.name, action.renameTo, action.newRow?.region,
  ].filter(Boolean).join(' '));
}

/**
 * Synchronous two-tier safety pipeline (zero cloud calls, zero AI).
 * Tier 1 executes inline in sub-millisecond time on every proposed action.
 * Tier 2 activates only when Tier 1 flags elevated risk or ambiguity.
 */
export function evaluateActionSafety(
  action: PlannedAction,
  rules: SafetyRule[],
  recentHistory: PlannedAction[] = [],
  sessionAllowedTypes: Set<string> = new Set()
): SafetyEvaluation {
  const t1Start = nowPerf();

  // Interrupts, pure visual clear, focus switches, read-only selections, and waits do not mutate state.
  if (
    action.type === 'interrupt' ||
    action.type === 'clear_overlay' ||
    action.type === 'focus_app' ||
    action.type === 'select_file' ||
    action.type === 'select_email' ||
    action.type === 'select_row' ||
    action.type === 'select_column' ||
    action.type === 'wait'
  ) {
    return {
      tier1Passed: true,
      tier1LatencyMs: Math.max(0.05, Number((nowPerf() - t1Start).toFixed(2))),
      tier1Reason: 'Safe local navigation or read-only selection',
      tier2Triggered: false,
      tier2Passed: true,
      tier2LatencyMs: 0,
      decision: 'allow',
      risk: 'low',
      requiresConfirmation: false,
    };
  }

  const haystack = actionText(action);
  let matchedRule: SafetyRule | undefined;

  for (const rule of rules) {
    if (!rule.enabled || rule.tier !== 1) continue;

    // Type-based deterministic action gate checks
    const typeMatch =
      (rule.id === 'rule_delete' && action.type === 'delete_file') ||
      (rule.id === 'rule_email' && action.type === 'send_email') ||
      (rule.id === 'rule_submit' && action.type === 'submit_form');

    const keywordMatch = rule.keywords.some((kw) => kw.trim() && haystack.includes(comparableText(kw)));

    if (typeMatch || keywordMatch) {
      // A hard block always wins. Otherwise name the specific consequence
      // instead of another rule mentioned in the command or its payload.
      if (!matchedRule || typeMatch || rule.action === 'block') matchedRule = rule;
      if (rule.action === 'block') break;
    }
  }

  const tier1LatencyMs = Math.max(0.08, Number((nowPerf() - t1Start).toFixed(2)));

  if (!matchedRule) {
    return {
      tier1Passed: true,
      tier1LatencyMs,
      tier1Reason: 'No inline risk rules matched',
      tier2Triggered: false,
      tier2Passed: true,
      tier2LatencyMs: 0,
      decision: 'allow',
      risk: 'low',
      requiresConfirmation: false,
    };
  }

  // Tier 2 reasoning/sequence review triggers when Tier 1 flags a match
  const t2Start = nowPerf();
  const sequenceRule = rules.find((r) => r.enabled && r.tier === 2);
  let tier2Passed = true;
  let tier2Reason = 'Single intentional step verified';

  if (sequenceRule) {
    const recentSameConsequence = recentHistory.filter(
      (prev) =>
        prev.type === action.type &&
        Date.now() - prev.createdAt < 10_000 &&
        ['delete_file', 'send_email', 'submit_form'].includes(action.type)
    ).length;

    const priorSelectAll = recentHistory.some((prev) =>
      prev.rawCommand.toLowerCase().includes('select all')
    );

    if (priorSelectAll && action.type === 'delete_file') {
      tier2Passed = false;
      tier2Reason = 'Blocked dangerous sequence: select-all followed by permanent delete';
    } else if (recentSameConsequence >= 2) {
      tier2Passed = false;
      tier2Reason = `Blocked rapid repeat burst (${recentSameConsequence + 1}× ${action.type} within 10s)`;
    } else if (matchedRule.action === 'block') {
      tier2Passed = false;
      tier2Reason = `Hard-blocked by ${matchedRule.name}`;
    } else {
      tier2Reason = `Escalated to human gate for ${matchedRule.name}`;
    }
  } else if (matchedRule.action === 'block') {
    tier2Passed = false;
    tier2Reason = `Hard-blocked by ${matchedRule.name}`;
  }

  const tier2LatencyMs = Math.max(0.15, Number((nowPerf() - t2Start).toFixed(2)));

  if (!tier2Passed) {
    return {
      tier1Passed: false,
      tier1LatencyMs,
      tier1MatchedRule: matchedRule,
      tier1Reason: matchedRule.description,
      tier2Triggered: true,
      tier2Passed: false,
      tier2LatencyMs,
      tier2Reason,
      decision: 'block',
      risk: 'high',
      requiresConfirmation: false,
    };
  }

  // User explicitly allowed this action type for the current session
  if (sessionAllowedTypes.has(action.type)) {
    return {
      tier1Passed: false,
      tier1LatencyMs,
      tier1MatchedRule: matchedRule,
      tier1Reason: matchedRule.description,
      tier2Triggered: true,
      tier2Passed: true,
      tier2LatencyMs,
      tier2Reason: 'Allowed for current session by user override',
      decision: 'allow',
      risk: 'medium',
      requiresConfirmation: false,
    };
  }

  return {
    tier1Passed: false,
    tier1LatencyMs,
    tier1MatchedRule: matchedRule,
    tier1Reason: matchedRule.description,
    tier2Triggered: true,
    tier2Passed: true,
    tier2LatencyMs,
    tier2Reason,
    decision: 'confirm',
    risk: 'high',
    requiresConfirmation: true,
  };
}
