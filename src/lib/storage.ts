import { DemoDesktopState, SafetyIncident, SafetyRule, WorkflowMacro } from './types';
import { DEFAULT_SAFETY_RULES } from './safetyGate';

const STORAGE_KEYS = {
  macros: 'skydive_local_macros_v1',
  rules: 'skydive_local_rules_v1',
  incidents: 'skydive_local_incidents_v1',
};

export const INITIAL_DEMO_DESKTOP: DemoDesktopState = {
  activeApp: 'sheet',
  selectedColumn: 'q3_revenue',
  sheetScroll: 0,
  sheetRows: [
    { id: 'r1', region: 'North America', q3Revenue: '$1,420,800', q4Forecast: '$1,580,000', variance: '+11.2%' },
    { id: 'r2', region: 'Europe West', q3Revenue: '$984,300', q4Forecast: '$1,045,000', variance: '+6.2%' },
    { id: 'r3', region: 'Asia Pacific', q3Revenue: '$742,150', q4Forecast: '$890,500', variance: '+20.0%' },
    { id: 'r4', region: 'Nordics', q3Revenue: '$412,900', q4Forecast: '$435,000', variance: '+5.4%' },
    { id: 'r5', region: 'Latin America', q3Revenue: '$298,400', q4Forecast: '$348,000', variance: '+16.6%' },
    { id: 'r6', region: 'Middle East', q3Revenue: '$215,000', q4Forecast: '$240,000', variance: '+11.6%' },
  ],
  emails: [
    {
      id: 'm1',
      from: 'finance@northstar.example',
      subject: 'Q4 variance sign-off',
      preview: 'Please review the forecast column before sending the board summary.',
      time: '09:42',
      read: false,
    },
    {
      id: 'm2',
      from: 'ops@northstar.example',
      subject: 'Hardware lab schedule',
      preview: 'Bench 3 is available Thursday afternoon for local capture tests.',
      time: '08:15',
      read: true,
    },
    {
      id: 'm3',
      from: 'legal@northstar.example',
      subject: 'Retention policy update',
      preview: 'Confirm local-only text logs stay under 30 days on workstations.',
      time: 'Yesterday',
      read: true,
    },
  ],
  selectedEmailId: 'm1',
  draftTo: 'board-review@northstar.example',
  draftSubject: 'Re: Q4 variance sign-off',
  draftBody: 'Updated figures verified in Q4 Forecast column. Ready to send.',
  sentCount: 0,
  files: [
    { id: 'f1', name: 'q4_forecast_draft_v3.xlsx', size: '2.4 MB', updated: 'Today, 09:20', kind: 'sheet', selected: true },
    { id: 'f2', name: 'onboarding_checklist.pdf', size: '680 KB', updated: 'Yesterday', kind: 'document' },
    { id: 'f3', name: 'screen_overlay_notes.txt', size: '18 KB', updated: 'Dec 28', kind: 'document' },
    { id: 'f4', name: 'backup_archive_2026.zip', size: '41.2 MB', updated: 'Dec 22', kind: 'archive' },
  ],
  selectedFileId: 'f1',
  deletedCount: 0,
  formName: 'Alex Mercer',
  formDepartment: 'Operations',
  formNotes: 'Local workstation test approved without cloud upload.',
  formSubmittedCount: 0,
  lastStatusNote: 'Ready for local commands',
};

export const DEFAULT_MACROS: WorkflowMacro[] = [
  {
    id: 'macro_rev_audit',
    name: 'Highlight Revenue & Forecast',
    description: 'Highlights Q3 Revenue, waits briefly, then switches to Q4 Forecast with a pointer arrow.',
    category: 'spreadsheet',
    commands: ['highlight revenue column', 'wait 1s', 'highlight other column', 'arrow to variance column'],
    createdAt: Date.now() - 86400000 * 3,
  },
  {
    id: 'macro_email_gate',
    name: 'Draft Review & Send Gate',
    description: 'Opens Mail, points at the draft body, and pauses on the deterministic Send Email gate.',
    category: 'email',
    commands: ['open mail', 'highlight draft', 'send email'],
    createdAt: Date.now() - 86400000 * 2,
  },
  {
    id: 'macro_delete_gate',
    name: 'Safe File Cleanup Check',
    description: 'Opens File Manager and triggers the permanent deletion confirmation gate.',
    category: 'files',
    commands: ['open files', 'delete draft'],
    createdAt: Date.now() - 86400000,
  },
  {
    id: 'macro_form_submit',
    name: 'Approval Form Fill & Gate',
    description: 'Switches to Approval Form, enters a local review note, and stops at Submit Form.',
    category: 'annotation',
    commands: ['open form', 'type Verified locally with zero API keys', 'submit form'],
    createdAt: Date.now() - 3600000 * 6,
  },
];

function safeRead<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadMacros(): WorkflowMacro[] {
  return safeRead<WorkflowMacro[]>(STORAGE_KEYS.macros, DEFAULT_MACROS);
}

export function saveMacros(macros: WorkflowMacro[]): void {
  safeWrite(STORAGE_KEYS.macros, macros);
}

export function loadSafetyRules(): SafetyRule[] {
  return safeRead<SafetyRule[]>(STORAGE_KEYS.rules, DEFAULT_SAFETY_RULES);
}

export function saveSafetyRules(rules: SafetyRule[]): void {
  safeWrite(STORAGE_KEYS.rules, rules);
}

export function loadSafetyIncidents(): SafetyIncident[] {
  return safeRead<SafetyIncident[]>(STORAGE_KEYS.incidents, []);
}

export function saveSafetyIncidents(incidents: SafetyIncident[]): void {
  safeWrite(STORAGE_KEYS.incidents, incidents.slice(0, 100));
}
