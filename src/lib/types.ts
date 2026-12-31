export type ExecutionTier = 'standard' | 'fastest' | 'turbo';

export type CaptureSource = 'demo' | 'screen';

export type OverlayTool = 'select' | 'box' | 'arrow' | 'note';

export type ActionType =
  | 'move'
  | 'click'
  | 'double_click'
  | 'scroll'
  | 'type'
  | 'key'
  | 'annotate_box'
  | 'annotate_arrow'
  | 'annotate_note'
  | 'clear_overlay'
  | 'focus_app'
  | 'sort_sheet'
  | 'select_row'
  | 'select_column'
  | 'select_email'
  | 'compose_reply'
  | 'select_file'
  | 'fill_form'
  | 'add_row'
  | 'transform_sheet'
  | 'filter_rows'
  | 'create_file'
  | 'rename_file'
  | 'mark_emails_read'
  | 'set_tier'
  | 'set_grid'
  | 'undo'
  | 'redo'
  | 'reset_desktop'
  | 'send_email'
  | 'submit_form'
  | 'delete_file'
  | 'wait'
  | 'interrupt';

export type RiskLevel = 'low' | 'medium' | 'high';

export type GateDecision = 'allow' | 'confirm' | 'block';

export type AppView = 'assistant' | 'mac' | 'settings' | 'workspace' | 'connect' | 'benchmarks' | 'workflows' | 'safety';

export type ControlMode = 'execute' | 'guide';

export type DemoAppId = 'sheet' | 'mail' | 'files' | 'form';

export interface NormalizedPoint {
  x: number; // 0..1
  y: number; // 0..1
}

export interface DesktopTarget {
  id: string;
  label: string;
  aliases: string[];
  app: DemoAppId | 'global';
  x: number; // normalized center X
  y: number; // normalized center Y
  w: number; // normalized width
  h: number; // normalized height
  consequence?: 'send_email' | 'submit_form' | 'delete_file';
}

export interface BrainMemory {
  lastApp?: DemoAppId;
  lastColumn?: 'region' | 'q3_revenue' | 'q4_forecast' | 'variance';
  lastRowId?: string;
  lastRowLabel?: string;
  lastFileId?: string;
  lastFileName?: string;
  lastEmailId?: string;
  lastEmailSender?: string;
  lastIntent?: string;
  lastRawCommand?: string;
  lastSortDir?: 'asc' | 'desc';
  lastExtremum?: 'high' | 'low';
  lastMetric?: 'sum' | 'avg';
}

export interface BrainTrace {
  rawInput: string;
  normalizedInput: string;
  typoCorrections: Array<{ from: string; to: string }>;
  intent: string;
  confidence: number; // 0..1
  entities: string[];
  screenNodesScanned: number;
  coreferenceResolved?: string;
  answer: string;
  parseUs: number;
  groundUs: number;
  totalUs: number;
  timestamp: number;
}

export interface PlannedAction {
  id: string;
  type: ActionType;
  label: string;
  rawCommand: string;
  targetId?: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  toX?: number;
  toY?: number;
  deltaY?: number;
  text?: string;
  key?: string;
  app?: DemoAppId;
  column?: 'region' | 'q3_revenue' | 'q4_forecast' | 'variance';
  sortDir?: 'asc' | 'desc';
  rowId?: string;
  emailId?: string;
  replyTo?: string;
  replySubject?: string;
  replyBody?: string;
  fileId?: string;
  formFields?: {
    formName?: string;
    formDepartment?: string;
    formNotes?: string;
  };
  newRow?: {
    id: string;
    region: string;
    q3Revenue: string;
    q4Forecast: string;
    variance: string;
  };
  transform?: {
    column: 'q3_revenue' | 'q4_forecast';
    mode: 'percent' | 'delta' | 'multiply';
    value: number;
    rowId?: string;
  };
  filterRowIds?: string[] | null;
  newFile?: {
    name: string;
    size: string;
    kind: 'document' | 'sheet' | 'archive' | 'image';
  };
  renameTo?: string;
  targetTier?: ExecutionTier;
  targetGrid?: 'off' | '8x6' | '12x8' | '16x10';
  durationMs?: number;
  createdAt: number;
}

export interface SafetyRule {
  id: string;
  name: string;
  description: string;
  category: 'destructive' | 'outbound' | 'submission' | 'credentials' | 'system' | 'sequence';
  enabled: boolean;
  tier: 1 | 2;
  action: 'confirm' | 'block';
  keywords: string[];
}

export interface SafetyEvaluation {
  tier1Passed: boolean;
  tier1LatencyMs: number;
  tier1MatchedRule?: SafetyRule;
  tier1Reason: string;
  tier2Triggered: boolean;
  tier2Passed: boolean;
  tier2LatencyMs: number;
  tier2Reason?: string;
  decision: GateDecision;
  risk: RiskLevel;
  requiresConfirmation: boolean;
}

export interface ActionLogEntry {
  id: string;
  timestamp: number;
  type: ActionType | 'system';
  label: string;
  rawCommand: string;
  coords?: { nx: number; ny: number; px: number; py: number };
  tier1Status: 'pass' | 'flagged' | 'blocked';
  tier2Status: 'skipped' | 'pass' | 'blocked' | 'confirmed';
  latencyMs: number;
  outcome: 'executed' | 'interrupted' | 'blocked' | 'pending' | 'approved' | 'rejected';
  note?: string;
}

export interface SafetyIncident {
  id: string;
  timestamp: number;
  command: string;
  actionLabel: string;
  tier: 1 | 2;
  ruleName: string;
  reason: string;
  decision: GateDecision | 'approved_by_user' | 'cancelled_by_user';
  screenSummary: string;
}

export interface OverlayAnnotation {
  id: string;
  kind: 'box' | 'arrow' | 'note';
  x: number;
  y: number;
  w: number;
  h: number;
  toX?: number;
  toY?: number;
  text?: string;
  source: 'agent' | 'user';
  createdAt: number;
}

export interface WorkflowMacro {
  id: string;
  name: string;
  description: string;
  category: 'spreadsheet' | 'email' | 'files' | 'annotation' | 'custom';
  commands: string[];
  createdAt: number;
  lastRunAt?: number;
}

export interface DemoFileItem {
  id: string;
  name: string;
  size: string;
  updated: string;
  kind: 'document' | 'sheet' | 'archive' | 'image';
  selected?: boolean;
}

export interface DemoEmailItem {
  id: string;
  from: string;
  subject: string;
  preview: string;
  time: string;
  read: boolean;
}

export interface DemoDesktopState {
  activeApp: DemoAppId;
  selectedColumn: 'region' | 'q3_revenue' | 'q4_forecast' | 'variance';
  highlightedRowId?: string;
  filteredRowIds?: string[] | null;
  sheetScroll: number;
  sheetRows: Array<{
    id: string;
    region: string;
    q3Revenue: string;
    q4Forecast: string;
    variance: string;
  }>;
  emails: DemoEmailItem[];
  selectedEmailId: string;
  draftTo: string;
  draftSubject: string;
  draftBody: string;
  sentCount: number;
  files: DemoFileItem[];
  selectedFileId: string;
  deletedCount: number;
  formName: string;
  formDepartment: string;
  formNotes: string;
  formSubmittedCount: number;
  lastStatusNote: string;
}

export interface WebRtcStats {
  connectionState: 'idle' | 'connecting' | 'connected' | 'local-canvas' | 'error';
  fps: number;
  width: number;
  height: number;
  bitrateKbps: number;
  rttMs: number;
  codec: string;
  packetsLost: number;
  framesEncoded: number;
}
