import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Circle,
  Eraser,
  Eye,
  Mic,
  MicOff,
  MonitorUp,
  MousePointer2,
  OctagonX,
  RotateCcw,
  SendHorizontal,
  Sparkles,
  Square,
  StickyNote,
  Undo2,
  Zap,
} from 'lucide-react';
import {
  ActionLogEntry,
  AppView,
  BrainMemory,
  BrainTrace,
  CaptureSource,
  ControlMode,
  DemoDesktopState,
  ExecutionTier,
  OverlayAnnotation,
  OverlayTool,
  PlannedAction,
  SafetyEvaluation,
  SafetyIncident,
  SafetyRule,
  WebRtcStats,
  WorkflowMacro,
} from './lib/types';
import {
  getTierTiming,
  normalizedToDesktopCoords,
} from './lib/commandEngine';
import {
  countScreenGraphNodes,
  getSmartSuggestions,
} from './lib/semanticBrain';
import { parseLooseNumber, runAliveEngine } from './lib/aliveEngine';
import { buildResultDiffPrompt, decodePlanFromHash } from './lib/aiBridge';
import { DEFAULT_SAFETY_RULES, evaluateActionSafety } from './lib/safetyGate';
import {
  INITIAL_DEMO_DESKTOP,
  loadMacros,
  loadSafetyIncidents,
  loadSafetyRules,
  saveMacros,
  saveSafetyIncidents,
  saveSafetyRules,
} from './lib/storage';
import { LoopbackSession, startLocalWebRtcLoopback } from './lib/webrtcLoopback';
import { TopBar } from './components/TopBar';
import { DesktopStage } from './components/DesktopStage';
import { ActionGateModal } from './components/ActionGateModal';
import { AiConnectView } from './components/AiConnectView';
import { BenchmarksView } from './components/BenchmarksView';
import { WorkflowsView } from './components/WorkflowsView';
import { SafetyRulesView } from './components/SafetyRulesView';
import { Assistant } from './components/Assistant';
import { Connection, status } from './lib/macClient';

type InspectorTab = 'brain' | 'log' | 'pipeline' | 'batch';

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const SMART_PRESETS = [
  'add Japan 500k 600k',
  'bump q4 by 10%',
  'over 15%',
  'sort by variance',
  'flip it',
  'msg ops running late',
  'create notes.txt',
];

function parseNumericValue(v: string): number {
  return Number(v.replace(/[$,%\s+]/g, '')) || 0;
}

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('assistant');
  const [connection,setConnection] = useState<Connection|null>(null);
  const refreshStatus=useCallback(async()=>{
    try {setConnection(await status())}
    catch(err) {setConnection({connected:false,reason:(err as Error).message,catalog:[]})}
  },[]);
  useEffect(()=>{void refreshStatus()},[refreshStatus]);
  useEffect(()=>{
    const reopen=()=>setActiveView('assistant');
    window.addEventListener('skydive-open',reopen);
    window.scrollTo(0,0);
    return ()=>window.removeEventListener('skydive-open',reopen);
  },[activeView]);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('brain');

  // Session & Media Transport
  const [sessionActive, setSessionActive] = useState(false);
  const [sessionSeconds, setSessionSeconds] = useState(0);
  const [captureSource, setCaptureSource] = useState<CaptureSource>('demo');
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [captureError, setCaptureError] = useState('');
  const [webrtcStats, setWebrtcStats] = useState<WebRtcStats>({
    connectionState: 'idle',
    fps: 0,
    width: 0,
    height: 0,
    bitrateKbps: 0,
    rttMs: 0,
    codec: 'In-Memory',
    packetsLost: 0,
    framesEncoded: 0,
  });

  // Voice Recognition
  const [micActive, setMicActive] = useState(false);
  const [voiceNote, setVoiceNote] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // Command Input & Execution Tier
  const [commandInput, setCommandInput] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [tier, setTier] = useState<ExecutionTier>('turbo');
  const [controlMode, setControlMode] = useState<ControlMode>('execute');
  const [aiGoalDraft, setAiGoalDraft] = useState('');
  const [aiReplyDraft, setAiReplyDraft] = useState('');
  const [lastDiffPrompt, setLastDiffPrompt] = useState('');
  const [lastParseUs, setLastParseUs] = useState(0);
  const [lastGateMs, setLastGateMs] = useState(0);
  const [lastAnswer, setLastAnswer] = useState(
    'Ask a question, fix typos automatically, sort or compare live data, search across apps, or chain follow-ups like "find backup zip" → "delete it".'
  );
  const [lastTrace, setLastTrace] = useState<BrainTrace | null>(null);
  const [brainHistory, setBrainHistory] = useState<BrainTrace[]>([]);
  const [memory, setMemory] = useState<BrainMemory>({ lastApp: 'sheet', lastColumn: 'q3_revenue' });
  const memoryRef = useRef<BrainMemory>(memory);
  memoryRef.current = memory;

  const [batchScript, setBatchScript] = useState(
    'sort by variance highest first\nwhich region has the highest variance?\ncompare Q3 revenue and Q4 forecast\nreply to finance email saying Verified locally'
  );

  // Desktop Stage, Undo Stack & Overlay
  const [desktop, setDesktop] = useState<DemoDesktopState>(INITIAL_DEMO_DESKTOP);
  const desktopRef = useRef(desktop);
  desktopRef.current = desktop;

  const [undoDepth, setUndoDepth] = useState(0);
  const undoStackRef = useRef<DemoDesktopState[]>([]);
  const redoStackRef = useRef<DemoDesktopState[]>([]);

  const pushSnapshot = useCallback((snapshot: DemoDesktopState) => {
    undoStackRef.current = [...undoStackRef.current.slice(-24), snapshot];
    redoStackRef.current = [];
    setUndoDepth(undoStackRef.current.length);
  }, []);

  const [stageSize, setStageSize] = useState({ width: 960, height: 600 });
  const [overlayTool, setOverlayTool] = useState<OverlayTool>('select');
  const [patchGrid, setPatchGrid] = useState<'off' | '8x6' | '12x8' | '16x10'>('off');
  const [annotations, setAnnotations] = useState<OverlayAnnotation[]>([]);
  const [hidPreemptEnabled, setHidPreemptEnabled] = useState(true);
  const [cursor, setCursor] = useState({ x: 0.5, y: 0.5, clicking: false, moveDurationMs: 0 });

  // Recorder (Learn by Watching — zero AI)
  const [isRecording, setIsRecording] = useState(false);
  const [recordedCommands, setRecordedCommands] = useState<string[]>([]);

  // Persisted Libraries
  const [macros, setMacros] = useState<WorkflowMacro[]>(() => loadMacros());
  const [rules, setRules] = useState<SafetyRule[]>(() => loadSafetyRules());
  const [incidents, setIncidents] = useState<SafetyIncident[]>(() => loadSafetyIncidents());

  // Queue, Execution, Gate Modal & Logs
  const [queue, setQueue] = useState<PlannedAction[]>([]);
  const queueRef = useRef<PlannedAction[]>([]);
  queueRef.current = queue;

  const [isExecuting, setIsExecuting] = useState(false);
  const isExecutingRef = useRef(false);
  const [interruptCount, setInterruptCount] = useState(0);
  const [actionsExecuted, setActionsExecuted] = useState(0);
  const [logs, setLogs] = useState<ActionLogEntry[]>([]);
  const [pendingGate, setPendingGate] = useState<{
    action: PlannedAction;
    evaluation: SafetyEvaluation;
  } | null>(null);

  const historyRef = useRef<PlannedAction[]>([]);
  const sessionAllowedTypesRef = useRef<Set<string>>(new Set());
  const timerRef = useRef<number | null>(null);
  const loopbackRef = useRef<LoopbackSession | null>(null);
  const commandInputRef = useRef<HTMLInputElement>(null);
  const lastEscTimeRef = useRef<number>(0);
  const captureEpoch = useRef(0);
  const sharedStream = useRef<MediaStream | null>(null);
  const relayRef = useRef<{
    before: DemoDesktopState;
    steps: Map<PlannedAction, string | null>;
  } | null>(null);

  // Import shared #plan=... URL hash safely into AI Connect for human review (never auto-executes)
  useEffect(() => {
    const decoded = decodePlanFromHash(window.location.hash);
    if (decoded) {
      setAiReplyDraft(decoded);
      setActiveView('connect');
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {
        // ignore sandbox history errors
      }
    }
  }, []);

  // Persist macros, rules, and safety incidents locally
  useEffect(() => saveMacros(macros), [macros]);
  useEffect(() => saveSafetyRules(rules), [rules]);
  useEffect(() => saveSafetyIncidents(incidents), [incidents]);

  const appendLog = useCallback((entry: ActionLogEntry) => {
    setLogs((prev) => [entry, ...prev].slice(0, 80));
  }, []);

  const appendIncident = useCallback((incident: SafetyIncident) => {
    setIncidents((prev) => [incident, ...prev].slice(0, 100));
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Turbo runs several actions before React commits a render. Keep each undo
  // snapshot, safety check and final report in sync with the preceding action.
  const updateDesktop = useCallback((change: (prev: DemoDesktopState) => DemoDesktopState) => {
    desktopRef.current = change(desktopRef.current);
    setDesktop(desktopRef.current);
  }, []);

  const finishRelay = useCallback(() => {
    const run = relayRef.current;
    if (!run) return;
    relayRef.current = null;
    const executed: string[] = [];
    const skipped: string[] = [];
    for (const [action, result] of run.steps) {
      if (result !== null) executed.push(result);
      else skipped.push(action.type);
    }
    setLastDiffPrompt(buildResultDiffPrompt(run.before, desktopRef.current, executed, skipped));
  }, []);

  const clearQueue = useCallback(() => {
    stopTimer();
    finishRelay();
    queueRef.current = [];
    setQueue([]);
    isExecutingRef.current = false;
    setIsExecuting(false);
    setPendingGate(null);
    setCursor((prev) => ({ ...prev, clicking: false }));
  }, [finishRelay, stopTimer]);

  const stopMic = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        if ('abort' in rec && typeof rec.abort === 'function') rec.abort();
        else rec.stop();
      } catch {
        // Some browsers throw if recognition has just ended.
      }
    }
    setMicActive(false);
    setVoiceNote('');
  }, []);

  const stopSession = useCallback(() => {
    // Invalidate picker and WebRTC promises before closing their resources.
    captureEpoch.current += 1;
    sharedStream.current?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    sharedStream.current = null;
    loopbackRef.current?.close();
    loopbackRef.current = null;
    stopMic();
    clearQueue();
    sessionAllowedTypesRef.current.clear();
    historyRef.current = [];
    setSessionActive(false);
    setSessionSeconds(0);
    setScreenStream(null);
    setCaptureSource('demo');
    setIsRecording(false);
    setWebrtcStats((prev) => ({ ...prev, connectionState: 'idle', fps: 0, bitrateKbps: 0 }));
  }, [clearQueue, stopMic]);

  useEffect(() => {
    if (activeView !== 'workspace') stopSession();
  }, [activeView, stopSession]);

  useEffect(() => {
    window.addEventListener('pagehide', stopSession);
    return () => {
      window.removeEventListener('pagehide', stopSession);
      stopSession();
    };
  }, [stopSession]);

  const performUndo = useCallback(() => {
    const prevSnap = undoStackRef.current.pop();
    setUndoDepth(undoStackRef.current.length);
    if (prevSnap) {
      redoStackRef.current = [...redoStackRef.current.slice(-24), desktopRef.current];
      desktopRef.current = prevSnap;
      setDesktop(prevSnap);
      setAnnotations((anns) => anns.filter((a) => a.source === 'user'));
      setLastAnswer('Undid the last desktop change.');
    } else {
      setLastAnswer('Nothing left to undo.');
    }
  }, []);

  const performRedo = useCallback(() => {
    const nextSnap = redoStackRef.current.pop();
    if (nextSnap) {
      undoStackRef.current = [...undoStackRef.current.slice(-24), desktopRef.current];
      setUndoDepth(undoStackRef.current.length);
      desktopRef.current = nextSnap;
      setDesktop(nextSnap);
      setLastAnswer('Reapplied the undone change.');
    } else {
      setLastAnswer('Nothing left to redo.');
    }
  }, []);

  const performReset = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    setUndoDepth(0);
    desktopRef.current = INITIAL_DEMO_DESKTOP;
    setDesktop(INITIAL_DEMO_DESKTOP);
    setAnnotations([]);
    const resetMem: BrainMemory = { lastApp: 'sheet', lastColumn: 'q3_revenue' };
    memoryRef.current = resetMem;
    setMemory(resetMem);
    setLastAnswer('Restored initial workspace state.');
  }, []);

  const triggerInterrupt = useCallback(
    (reason: string, source: 'voice' | 'hid' | 'user' = 'user') => {
      const dropped = queueRef.current.length;
      clearQueue();
      setInterruptCount((c) => c + 1);
      setLastAnswer(`Interrupted: ${reason}${dropped > 0 ? ` (flushed ${dropped} step${dropped === 1 ? '' : 's'})` : ''}.`);
      setDesktop((prev) => ({ ...prev, lastStatusNote: `Interrupted: ${reason}` }));
      appendLog({
        id: `int-${Date.now()}-${Math.random()}`,
        timestamp: Date.now(),
        type: 'interrupt',
        label:
          source === 'hid'
            ? 'HID Hardware Preempt'
            : source === 'voice'
            ? 'Full-Duplex Voice Interrupt'
            : 'Queue Interrupted',
        rawCommand: reason,
        tier1Status: 'pass',
        tier2Status: 'skipped',
        latencyMs: 0.05,
        outcome: 'interrupted',
        note: dropped > 0 ? `Flushed ${dropped} queued step${dropped === 1 ? '' : 's'}` : 'Halted immediately',
      });
    },
    [appendLog, clearQueue]
  );

  // Global double-press Escape (1s) kill switch matching Skydive + '/' quick focus
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeView === 'workspace') {
        const now = Date.now();
        const isDoubleEsc = now - lastEscTimeRef.current <= 1000;
        lastEscTimeRef.current = now;
        if (pendingGate || isExecutingRef.current || queueRef.current.length > 0 || isDoubleEsc) {
          e.preventDefault();
          triggerInterrupt(
            isDoubleEsc ? 'Double-Esc emergency stop (<= 1s)' : 'Escape key hardware interrupt',
            'hid'
          );
          if (isDoubleEsc) {
            stopSession();
          }
        }
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        activeView === 'workspace'
      ) {
        e.preventDefault();
        commandInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, pendingGate, stopSession, triggerInterrupt]);

  // Execute a single approved/allowed deterministic action
  const executeConcreteAction = useCallback(
    (action: PlannedAction, evaluation: SafetyEvaluation, outcome: 'executed' | 'approved' = 'executed') => {
      const timing = getTierTiming(tier);
      const steps = relayRef.current?.steps;
      const desktopCoords = normalizedToDesktopCoords(
        { x: action.x, y: action.y },
        stageSize.width,
        stageSize.height,
        window.devicePixelRatio || 1
      );

      setCursor({
        x: action.x,
        y: action.y,
        clicking:
          controlMode === 'execute' &&
          ['click', 'double_click', 'send_email', 'submit_form', 'delete_file'].includes(action.type),
        moveDurationMs: timing.moveDurationMs,
      });

      // Skydive Guide Mode: point & annotate visually without mutating desktop data
      if (
        controlMode === 'guide' &&
        !['annotate_box', 'annotate_arrow', 'annotate_note', 'clear_overlay', 'focus_app'].includes(action.type)
      ) {
        setAnnotations((prev) => [
          ...prev.slice(-12),
          {
            id: `guide-${action.id}`,
            kind: 'note',
            x: action.x,
            y: Math.max(0.14, Math.min(0.84, action.y)),
            w: 0,
            h: 0,
            text: `Guide: ${action.label}`,
            source: 'agent',
            createdAt: Date.now(),
          },
        ]);
        historyRef.current = [...historyRef.current.slice(-24), action];
        setActionsExecuted((c) => c + 1);
        setLastAnswer(`Guide mode: highlighted "${action.label}" without modifying your data.`);
        if (steps?.has(action)) steps.set(action, `[Guide] ${action.label}`);
        appendLog({
          id: `log-${action.id}`,
          timestamp: Date.now(),
          type: action.type,
          label: `[Guide] ${action.label}`,
          rawCommand: action.rawCommand,
          coords: { nx: action.x, ny: action.y, px: desktopCoords.x, py: desktopCoords.y },
          tier1Status: evaluation.tier1Passed ? 'pass' : 'flagged',
          tier2Status: 'skipped',
          latencyMs: evaluation.tier1LatencyMs,
          outcome: 'executed',
          note: 'Guide mode — pointer & note only',
        });
        return true;
      }

      const state = desktopRef.current;
      if (
        ['delete_file', 'select_file', 'rename_file'].includes(action.type) &&
        !state.files.some((file) => file.id === (action.fileId ?? state.selectedFileId))
      ) {
        const reason = 'The targeted demo file no longer exists. No file was changed.';
        setLastAnswer(reason);
        appendLog({
          id: `stale-${action.id}`,
          timestamp: Date.now(),
          type: action.type,
          label: action.type,
          rawCommand: '[redacted]',
          tier1Status: 'blocked',
          tier2Status: 'skipped',
          latencyMs: evaluation.tier1LatencyMs,
          outcome: 'blocked',
          note: reason,
        });
        return false;
      }

      const mutatesData = [
        'sort_sheet',
        'add_row',
        'transform_sheet',
        'filter_rows',
        'create_file',
        'rename_file',
        'mark_emails_read',
        'compose_reply',
        'fill_form',
        'send_email',
        'delete_file',
        'submit_form',
        'type',
      ].includes(action.type);
      if (mutatesData) {
        pushSnapshot(desktopRef.current);
      }

      if (action.type === 'undo') {
        performUndo();
      } else if (action.type === 'redo') {
        performRedo();
      } else if (action.type === 'reset_desktop') {
        performReset();
      } else if (action.type === 'set_tier' && action.targetTier) {
        setTier(action.targetTier);
      } else if (action.type === 'set_grid' && action.targetGrid) {
        setPatchGrid(action.targetGrid);
      } else if (action.type === 'add_row' && action.newRow) {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'sheet' as const,
            filteredRowIds: null,
            sheetRows: [...prev.sheetRows, action.newRow!],
            highlightedRowId: action.newRow!.id,
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'transform_sheet' && action.transform) {
        const tx = action.transform;
        updateDesktop((prev) => {
          const updated = prev.sheetRows.map((row) => {
            if (tx.rowId && row.id !== tx.rowId) return row;
            let q3 = parseLooseNumber(row.q3Revenue);
            let q4 = parseLooseNumber(row.q4Forecast);
            const applyVal = (cur: number) =>
              tx.mode === 'percent' ? cur * (1 + tx.value / 100) : tx.mode === 'multiply' ? cur * tx.value : cur + tx.value;
            if (tx.column === 'q3_revenue') q3 = applyVal(q3);
            else q4 = applyVal(q4);
            const pct = q3 > 0 ? ((q4 - q3) / q3) * 100 : 0;
            return {
              ...row,
              q3Revenue: `$${Math.round(q3).toLocaleString('en-US')}`,
              q4Forecast: `$${Math.round(q4).toLocaleString('en-US')}`,
              variance: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`,
            };
          });
          const next = {
            ...prev,
            activeApp: 'sheet' as const,
            sheetRows: updated,
            highlightedRowId: tx.rowId ?? prev.highlightedRowId,
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'filter_rows') {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'sheet' as const,
            filteredRowIds: action.filterRowIds ?? null,
            sheetScroll: 0,
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'create_file' && action.newFile) {
        updateDesktop((prev) => {
          const created = {
            id: `f-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            name: action.newFile!.name,
            size: action.newFile!.size,
            updated: 'Just now',
            kind: action.newFile!.kind,
          };
          const next = {
            ...prev,
            activeApp: 'files' as const,
            files: [created, ...prev.files],
            selectedFileId: created.id,
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'rename_file' && action.fileId && action.renameTo) {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'files' as const,
            files: prev.files.map((f) => (f.id === action.fileId ? { ...f, name: action.renameTo! } : f)),
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'mark_emails_read') {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'mail' as const,
            emails: prev.emails.map((e) => ({ ...e, read: true })),
            lastStatusNote: 'Marked all emails read',
          };
          return next;
        });
      } else if (action.type === 'clear_overlay') {
        setAnnotations([]);
        updateDesktop((prev) => ({ ...prev, highlightedRowId: undefined, lastStatusNote: 'Cleared overlay canvas' }));
      } else if (action.type === 'focus_app' && action.app) {
        updateDesktop((prev) => {
          if (prev.activeApp !== action.app) {
            setAnnotations((anns) => anns.filter((a) => a.source === 'user'));
          }
          const next = {
            ...prev,
            activeApp: action.app!,
            highlightedRowId: action.app === 'sheet' ? prev.highlightedRowId : undefined,
            lastStatusNote: `Switched to ${action.app} window`,
          };
          return next;
        });
      } else if (action.type === 'select_column' && action.column) {
        updateDesktop((prev) => {
          const next = { ...prev, selectedColumn: action.column!, highlightedRowId: undefined, lastStatusNote: action.label };
          return next;
        });
      } else if (action.type === 'select_row' && action.rowId) {
        updateDesktop((prev) => {
          const next = { ...prev, activeApp: 'sheet' as const, highlightedRowId: action.rowId, lastStatusNote: action.label };
          return next;
        });
      } else if (action.type === 'sort_sheet' && action.column) {
        const col = action.column;
        const dir = action.sortDir ?? 'desc';
        updateDesktop((prev) => {
          const sorted = [...prev.sheetRows].sort((a, b) => {
            if (col === 'region') {
              return dir === 'asc' ? a.region.localeCompare(b.region) : b.region.localeCompare(a.region);
            }
            const av = parseNumericValue(col === 'q3_revenue' ? a.q3Revenue : col === 'q4_forecast' ? a.q4Forecast : a.variance);
            const bv = parseNumericValue(col === 'q3_revenue' ? b.q3Revenue : col === 'q4_forecast' ? b.q4Forecast : b.variance);
            return dir === 'asc' ? av - bv : bv - av;
          });
          const next = {
            ...prev,
            activeApp: 'sheet' as const,
            selectedColumn: col,
            sheetRows: sorted,
            highlightedRowId: sorted[0]?.id,
            lastStatusNote: `Sorted by ${col.replace('_', ' ')} (${dir})`,
          };
          return next;
        });
      } else if (action.type === 'select_email' && action.emailId) {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'mail' as const,
            selectedEmailId: action.emailId!,
            emails: prev.emails.map((m) => (m.id === action.emailId ? { ...m, read: true } : m)),
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'compose_reply') {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'mail' as const,
            selectedEmailId: action.emailId ?? prev.selectedEmailId,
            draftTo: action.replyTo ?? prev.draftTo,
            draftSubject: action.replySubject ?? prev.draftSubject,
            draftBody: action.replyBody ?? prev.draftBody,
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'select_file' && action.fileId) {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'files' as const,
            selectedFileId: action.fileId!,
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'fill_form' && action.formFields) {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'form' as const,
            formName: action.formFields!.formName ?? prev.formName,
            formDepartment: action.formFields!.formDepartment ?? prev.formDepartment,
            formNotes: action.formFields!.formNotes ?? prev.formNotes,
            lastStatusNote: action.label,
          };
          return next;
        });
      } else if (action.type === 'scroll') {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'sheet' as const,
            sheetScroll: Math.max(0, Math.min(prev.sheetRows.length - 5, prev.sheetScroll + (action.deltaY ?? 1))),
            lastStatusNote: action.deltaY && action.deltaY < 0 ? 'Scrolled up' : 'Scrolled down',
          };
          return next;
        });
      } else if (action.type === 'type' && action.text) {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            formNotes: prev.activeApp === 'form' ? action.text! : prev.formNotes,
            draftBody: prev.activeApp === 'mail' ? action.text! : prev.draftBody,
            lastStatusNote: `Typed "${action.text!.slice(0, 28)}"`,
          };
          return next;
        });
      } else if (action.type === 'annotate_box') {
        setAnnotations((prev) => [
          ...prev.slice(-14),
          {
            id: action.id,
            kind: 'box',
            x: action.x,
            y: action.y,
            w: action.w ?? 0.18,
            h: action.h ?? 0.36,
            text: action.label.replace('Highlight ', ''),
            source: 'agent',
            createdAt: Date.now(),
          },
        ]);
      } else if (action.type === 'annotate_arrow') {
        setAnnotations((prev) => [
          ...prev.slice(-14),
          {
            id: action.id,
            kind: 'arrow',
            x: action.x,
            y: action.y,
            w: 0,
            h: 0,
            toX: action.toX ?? action.x + 0.12,
            toY: action.toY ?? action.y + 0.08,
            source: 'agent',
            createdAt: Date.now(),
          },
        ]);
      } else if (action.type === 'annotate_note') {
        setAnnotations((prev) => [
          ...prev.slice(-14),
          {
            id: action.id,
            kind: 'note',
            x: action.x,
            y: action.y,
            w: 0,
            h: 0,
            text: action.text ?? action.label,
            source: 'agent',
            createdAt: Date.now(),
          },
        ]);
      } else if (action.type === 'send_email') {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'mail' as const,
            sentCount: prev.sentCount + 1,
            lastStatusNote: `Email sent to ${prev.draftTo}`,
          };
          return next;
        });
      } else if (action.type === 'delete_file') {
        updateDesktop((prev) => {
          const target = prev.files.find((f) => f.id === (action.fileId ?? prev.selectedFileId));
          if (!target) return { ...prev, lastStatusNote: 'The selected file no longer exists' };
          const remaining = prev.files.filter((f) => f.id !== target.id);
          const next = {
            ...prev,
            activeApp: 'files' as const,
            files: remaining,
            selectedFileId: remaining[0]?.id ?? '',
            deletedCount: prev.deletedCount + 1,
            lastStatusNote: `Deleted ${target.name}`,
          };
          return next;
        });
      } else if (action.type === 'submit_form') {
        updateDesktop((prev) => {
          const next = {
            ...prev,
            activeApp: 'form' as const,
            formSubmittedCount: prev.formSubmittedCount + 1,
            lastStatusNote: `Approval form submitted (#${prev.formSubmittedCount + 1})`,
          };
          return next;
        });
      }

      historyRef.current = [...historyRef.current.slice(-24), action];
      if (steps?.has(action)) steps.set(action, action.label);
      setActionsExecuted((c) => c + 1);
      setLastGateMs(evaluation.tier1LatencyMs);

      appendLog({
        id: `log-${action.id}`,
        timestamp: Date.now(),
        type: action.type,
        label: action.label,
        rawCommand: action.rawCommand,
        coords: { nx: action.x, ny: action.y, px: desktopCoords.x, py: desktopCoords.y },
        tier1Status: evaluation.tier1Passed ? 'pass' : 'flagged',
        tier2Status: evaluation.tier2Triggered ? (outcome === 'approved' ? 'confirmed' : 'pass') : 'skipped',
        latencyMs: Number((evaluation.tier1LatencyMs + evaluation.tier2LatencyMs).toFixed(2)),
        outcome,
      });

      if (['click', 'double_click', 'send_email', 'submit_form', 'delete_file'].includes(action.type)) {
        window.setTimeout(() => {
          setCursor((prev) => (prev.clicking ? { ...prev, clicking: false } : prev));
        }, 90);
      }
      return true;
    },
    [appendLog, controlMode, performRedo, performReset, performUndo, pushSnapshot, stageSize.height, stageSize.width, tier, updateDesktop]
  );

  // Queue runner loop — SYNCHRONOUS single-tick batch drain in Turbo mode!
  const processNext = useCallback(() => {
    const completeQueue = () => {
      isExecutingRef.current = false;
      setIsExecuting(false);
      timerRef.current = null;
      finishRelay();
    };
    const drainOne = (): boolean => {
      const next = queueRef.current[0];
      if (!next) {
        completeQueue();
        return false;
      }

      isExecutingRef.current = true;
      setIsExecuting(true);
      const rest = queueRef.current.slice(1);
      queueRef.current = rest;
      setQueue(rest);

      const evaluation = evaluateActionSafety(
        next,
        rules,
        historyRef.current,
        sessionAllowedTypesRef.current
      );
      setLastGateMs(evaluation.tier1LatencyMs);

      if (evaluation.decision === 'block') {
        const ruleName = evaluation.tier1MatchedRule?.name ?? 'Safety Policy';
        appendIncident({
          id: `inc-${Date.now()}-${Math.random()}`,
          timestamp: Date.now(),
          command: '[redacted]',
          actionLabel: next.type,
          tier: evaluation.tier2Triggered && !evaluation.tier2Passed ? 2 : 1,
          ruleName,
          reason: evaluation.tier2Reason ?? evaluation.tier1Reason,
          decision: 'block',
          screenSummary: `Active app: ${desktopRef.current.activeApp}`,
        });
        appendLog({
          id: `blk-${next.id}`,
          timestamp: Date.now(),
          type: next.type,
          label: next.type,
          rawCommand: '[redacted]',
          tier1Status: 'blocked',
          tier2Status: evaluation.tier2Triggered ? 'blocked' : 'skipped',
          latencyMs: Number((evaluation.tier1LatencyMs + evaluation.tier2LatencyMs).toFixed(2)),
          outcome: 'blocked',
          note: evaluation.tier2Reason ?? evaluation.tier1Reason,
        });
        setLastAnswer(`Blocked by ${ruleName}: ${evaluation.tier2Reason ?? evaluation.tier1Reason}`);
        updateDesktop((prev) => ({
          ...prev,
          lastStatusNote: `Blocked: ${evaluation.tier2Reason ?? ruleName}`,
        }));
        return true;
      }

      if (evaluation.requiresConfirmation) {
        setPendingGate({ action: next, evaluation });
        updateDesktop((prev) => ({ ...prev, lastStatusNote: `Paused at Action Gate: ${next.label}` }));
        return false;
      }

      executeConcreteAction(next, evaluation, 'executed');

      // Wait step honors its explicit duration even in Fastest/Standard
      if (next.type === 'wait' && tier !== 'turbo') {
        timerRef.current = window.setTimeout(processNext, next.durationMs ?? 300);
        return false;
      }
      return true;
    };

    if (tier === 'turbo') {
      // Zero-delay synchronous burst execution in a single frame
      while (drainOne()) {
        // Continues synchronously until queue empty or safety gate hit
      }
      return;
    }

    if (!drainOne()) return;
    if (queueRef.current.length === 0) {
      completeQueue();
    } else {
      const timing = getTierTiming(tier);
      timerRef.current = window.setTimeout(processNext, Math.max(timing.clickPauseMs, timing.moveDurationMs));
    }
  }, [appendIncident, appendLog, executeConcreteAction, finishRelay, rules, tier, updateDesktop]);

  // Dispatch natural command through the Alive Compositional Engine
  const dispatchCommand = useCallback(
    (rawText: string, source: 'typed' | 'voice' | 'macro' = 'typed') => {
      const result = runAliveEngine(rawText, desktopRef.current, memoryRef.current);
      setLastParseUs(result.parseLatencyUs);
      setLastTrace(result.trace);
      setBrainHistory((prev) => [result.trace, ...prev].slice(0, 12));
      setLastAnswer(result.answer);
      memoryRef.current = result.memoryUpdate;
      setMemory(result.memoryUpdate);

      if (result.isInterrupt) {
        triggerInterrupt(rawText, source === 'voice' ? 'voice' : 'user');
        return;
      }

      if (result.actions.length === 0) return;

      // Full-duplex steering flushes queued pending steps immediately
      if (result.isSteering && !pendingGate) {
        stopTimer();
        finishRelay();
        queueRef.current = result.actions;
        setQueue(result.actions);
        setInterruptCount((c) => c + 1);
      } else {
        const nextQueue = [...queueRef.current, ...result.actions];
        queueRef.current = nextQueue;
        setQueue(nextQueue);
      }

      if (!pendingGate && (!isExecutingRef.current || result.isSteering)) {
        processNext();
      }
    },
    [finishRelay, pendingGate, processNext, stopTimer, triggerInterrupt]
  );

  // Batch execution helper
  const runBatchCommands = useCallback(
    (script: string) => {
      const lines = script
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const allActions: PlannedAction[] = [];
      let totalUs = 0;
      let simMem = { ...memoryRef.current };
      let lastResAnswer = '';
      let lastResTrace: BrainTrace | null = null;
      for (const line of lines) {
        const res = runAliveEngine(line, desktopRef.current, simMem);
        totalUs += res.parseLatencyUs;
        simMem = res.memoryUpdate;
        lastResAnswer = res.answer;
        lastResTrace = res.trace;
        if (!res.isInterrupt) allActions.push(...res.actions);
      }
      setLastParseUs(totalUs);
      memoryRef.current = simMem;
      setMemory(simMem);
      if (lastResTrace) setLastTrace(lastResTrace);
      if (lastResAnswer) setLastAnswer(`Batch parsed (${lines.length} instructions · ${totalUs} µs): ${lastResAnswer}`);
      if (allActions.length === 0) return;
      queueRef.current = [...queueRef.current, ...allActions];
      setQueue(queueRef.current);
      if (!isExecutingRef.current && !pendingGate) {
        processNext();
      }
    },
    [pendingGate, processNext]
  );

  // Execute validated action plan coming from Free AI Relay (ChatGPT / Gemini / Claude)
  const handleExecuteAiPlan = useCallback(
    (actions: PlannedAction[], sourceLabel: string) => {
      if (actions.length === 0) return;
      relayRef.current = {
        before: desktopRef.current,
        steps: new Map(actions.map((action) => [action, null])),
      };
      setLastDiffPrompt('');
      setActiveView('workspace');
      queueRef.current = [...queueRef.current, ...actions];
      setQueue(queueRef.current);
      setLastAnswer(`Running ${actions.length} step${actions.length === 1 ? '' : 's'} from ${sourceLabel} through Safety Gate.`);
      if (!isExecutingRef.current && !pendingGate) {
        processNext();
      }
    },
    [pendingGate, processNext]
  );

  // Modal Gate callbacks
  const handleApproveOnce = () => {
    if (!pendingGate) return;
    const { action, evaluation } = pendingGate;
    setPendingGate(null);
    appendIncident({
      id: `inc-${Date.now()}`,
      timestamp: Date.now(),
      command: action.rawCommand,
      actionLabel: action.label,
      tier: 2,
      ruleName: evaluation.tier1MatchedRule?.name ?? 'Action Gate',
      reason: 'Approved once by user',
      decision: 'approved_by_user',
      screenSummary: `Active app: ${desktopRef.current.activeApp}`,
    });
    if (executeConcreteAction(action, evaluation, 'approved') && controlMode !== 'guide') {
      setLastAnswer(`Approved & executed: ${action.label}.`);
    }
    timerRef.current = window.setTimeout(processNext, 30);
  };

  const handleAllowSession = () => {
    if (!pendingGate) return;
    sessionAllowedTypesRef.current.add(pendingGate.action.type);
    handleApproveOnce();
  };

  const handleCancelAndFlush = () => {
    if (!pendingGate) return;
    const { action, evaluation } = pendingGate;
    appendIncident({
      id: `inc-${Date.now()}`,
      timestamp: Date.now(),
      command: action.rawCommand,
      actionLabel: action.label,
      tier: 2,
      ruleName: evaluation.tier1MatchedRule?.name ?? 'Action Gate',
      reason: 'Cancelled by user — remaining queue flushed',
      decision: 'cancelled_by_user',
      screenSummary: `Active app: ${desktopRef.current.activeApp}`,
    });
    appendLog({
      id: `rej-${action.id}`,
      timestamp: Date.now(),
      type: action.type,
      label: action.label,
      rawCommand: action.rawCommand,
      tier1Status: 'flagged',
      tier2Status: 'blocked',
      latencyMs: evaluation.tier1LatencyMs,
      outcome: 'rejected',
      note: 'Cancelled by user',
    });
    triggerInterrupt('Action gate declined — queue flushed', 'user');
  };

  // Starting a session never opens the screen picker. Sharing is always
  // initiated by the separate, explicit share button on the workspace.
  const startSession = () => {
    setActiveView('workspace');
    setSessionActive(true);
    setSessionSeconds(0);
    setCaptureError('');
    setWebrtcStats({
      connectionState: 'local-canvas',
      fps: 60,
      width: stageSize.width,
      height: stageSize.height,
      bitrateKbps: 0,
      rttMs: 0,
      codec: 'In-Memory',
      packetsLost: 0,
      framesEncoded: 0,
    });
  };

  // Session stopwatch & real WebRTC stats polling
  useEffect(() => {
    if (!sessionActive) return;
    const id = window.setInterval(() => {
      setSessionSeconds((s) => s + 1);
      const session = loopbackRef.current;
      if (session) {
        session.getStats().then((stats) => {
          if (session === loopbackRef.current) setWebrtcStats(stats);
        }).catch(() => {});
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [sessionActive]);

  // Voice Recognition toggle (Browser Web Speech API — zero API key)
  const dispatchRef = useRef(dispatchCommand);
  dispatchRef.current = dispatchCommand;
  const toggleMic = () => {
    if (micActive) {
      stopMic();
      return;
    }
    const SpeechRec =
      (window as unknown as Record<string, new () => SpeechRecognitionLike>).SpeechRecognition ||
      (window as unknown as Record<string, new () => SpeechRecognitionLike>).webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceNote('Speech API unavailable in this browser — type commands directly.');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (ev) => {
        if (recognitionRef.current !== rec) return;
        const last = ev.results[ev.results.length - 1];
        const text = last?.[0]?.transcript?.trim() ?? '';
        if (!text) return;
        setVoiceNote(text);
        if (last.isFinal) {
          dispatchRef.current(text, 'voice');
          setVoiceNote('');
        }
      };
      rec.onerror = () => {
        if (recognitionRef.current !== rec) return;
        stopMic();
        setVoiceNote('Microphone access unavailable — use keyboard command bar.');
      };
      rec.onend = () => {
        if (recognitionRef.current !== rec) return;
        recognitionRef.current = null;
        setMicActive(false);
        setVoiceNote('');
      };
      recognitionRef.current = rec;
      rec.start();
      setMicActive(true);
      setVoiceNote('Listening through your browser…');
    } catch {
      stopMic();
      setVoiceNote('Could not start microphone.');
    }
  };

  const handleSubmitCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const text = commandInput.trim();
    if (!text) return;
    dispatchCommand(text, 'typed');
    setCommandInput('');
    setShowSuggestions(false);
  };

  const handleShareScreenClick = async () => {
    stopSession();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setCaptureError('Screen capture is unavailable in this browser.');
      return;
    }
    const epoch = captureEpoch.current;
    setCaptureSource('screen');
    setCaptureError('');
    setSessionActive(true);
    try {
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: false,
      });
      if (captureEpoch.current !== epoch) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      sharedStream.current = media;
      const track = media.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') throw new Error('Capture ended');
      track.onended = () => {
        if (captureEpoch.current === epoch) stopSession();
      };
      setScreenStream(media);
      setWebrtcStats((prev) => ({ ...prev, connectionState: 'connecting' }));
      try {
        const loopback = await startLocalWebRtcLoopback(media);
        if (captureEpoch.current !== epoch) loopback.close();
        else loopbackRef.current = loopback;
      } catch {
        if (captureEpoch.current === epoch) {
          setWebrtcStats((prev) => ({ ...prev, connectionState: 'local-canvas', fps: 30 }));
        }
      }
    } catch {
      if (captureEpoch.current !== epoch) return;
      stopSession();
      setCaptureError('Screen sharing was cancelled or blocked. The demo desktop is still available.');
    }
  };

  const suggestions = useMemo(
    () => getSmartSuggestions(commandInput, desktop, 6),
    [commandInput, desktop]
  );

  const screenNodesCount = useMemo(() => countScreenGraphNodes(desktop), [desktop]);

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const saveRecordedAsMacro = () => {
    if (recordedCommands.length === 0) return;
    const newMacro: WorkflowMacro = {
      id: `rec-${Date.now()}`,
      name: `Recorded Sequence (${recordedCommands.length} steps)`,
      description: 'Captured directly from desktop stage clicks with zero AI.',
      category: 'custom',
      commands: [...recordedCommands],
      createdAt: Date.now(),
    };
    setMacros((prev) => [newMacro, ...prev]);
    setRecordedCommands([]);
    setIsRecording(false);
    setLastAnswer(`Saved "${newMacro.name}" to Workflows.`);
  };

  return (
    <div className={'sky-shell '+(activeView==='workspace'?'sim-page':'')}>
      <TopBar activeView={activeView} onSelectView={setActiveView} connection={connection}/>
      <main className="min-w-0">
        <Assistant view={activeView} go={setActiveView} connection={connection} refresh={refreshStatus}/>
        {activeView === 'workspace' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 sm:py-5 space-y-4">
            <div className="sim-title"><div><h1>Simulator</h1>
              <p>{captureSource==='screen'?'Screen preview and annotations only. Commands still apply to sample data.':'Practice on sample data. These commands only change the simulator.'}</p></div>
              <button className="sky-primary" onClick={() => sessionActive ? stopSession() : startSession()}>{sessionActive?'Stop session':'Start session'}</button>
            </div>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {/* Capture Source Segmented Control */}
                <div className="flex items-center gap-1 p-1 bg-[#E2E8F0]/75 rounded-md">
                  <button
                    type="button"
                    onClick={() => {
                      if(captureSource==='screen') stopSession();
                      setCaptureError('');
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      captureSource === 'demo'
                        ? 'bg-white text-[#0F172A] shadow-xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Demo Desktop
                  </button>
                  <button
                    type="button"
                    onClick={handleShareScreenClick}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      captureSource === 'screen'
                        ? 'bg-white text-[#0F172A] shadow-xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <MonitorUp className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Preview screen</span>
                  </button>
                </div>

                {/* Speed Tier Segmented Control */}
                <div className="flex items-center gap-1 p-1 bg-[#E2E8F0]/75 rounded-md">
                  {(
                    [
                      ['standard', 'Standard'],
                      ['fastest', 'Fastest'],
                      ['turbo', 'Turbo'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTier(id)}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                        tier === id
                          ? id === 'turbo'
                            ? 'bg-[#0F172A] text-white shadow-xs'
                            : 'bg-white text-[#0F172A] shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      {id === 'turbo' && <Zap className="w-3 h-3" aria-hidden="true" />}
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {/* Skydive Dual Mode: Execute vs Guide */}
                <div className="flex items-center gap-1 p-1 bg-[#E2E8F0]/75 rounded-md" role="group" aria-label="Control mode">
                  <button
                    type="button"
                    onClick={() => setControlMode('execute')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      controlMode === 'execute'
                        ? 'bg-white text-[#0F172A] shadow-xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Execute
                  </button>
                  <button
                    type="button"
                    onClick={() => setControlMode('guide')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      controlMode === 'guide'
                        ? 'bg-[#EFF6FF] text-[#1D4ED8] shadow-xs'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <Eye className="w-3 h-3" aria-hidden="true" />
                    <span>Guide</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={performUndo}
                    disabled={undoDepth === 0}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] disabled:opacity-40 whitespace-nowrap"
                  >
                    <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Undo</span>
                  </button>
                  <button
                    type="button"
                    onClick={performReset}
                    aria-label="Reset demo desktop"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              {/* Clean unboxed local metadata */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569] tabular-nums">
                <span>
                  Brain <strong className="font-mono text-[#0F172A]">{lastParseUs || 0} µs</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Gate <strong className="font-mono text-[#0F172A]">{lastGateMs.toFixed(2)} ms</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Nodes <strong className="font-mono text-[#0F172A]">{screenNodesCount}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Executed <strong className="font-mono text-[#0F172A]">{actionsExecuted}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[#0F172A]">
                  {sessionActive ? formatTimer(sessionSeconds) : '00:00'}
                </span>
              </div>
            </div>

            {captureError && (
              <div className="px-4 py-2.5 text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-md">
                {captureError}
              </div>
            )}

            {/* Main 12-Col Workbench */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: Live Desktop Stage + Overlay Tools + Full-Duplex Semantic Command Bar */}
              <div className="lg:col-span-8 space-y-3">
                <DesktopStage
                  source={captureSource}
                  stream={screenStream}
                  desktop={desktop}
                  onUpdateDesktop={setDesktop}
                  annotations={annotations}
                  onAddAnnotation={(ann) => setAnnotations((prev) => [...prev.slice(-19), ann])}
                  overlayTool={overlayTool}
                  patchGrid={patchGrid}
                  cursor={cursor}
                  isExecuting={isExecuting}
                  hidPreemptEnabled={hidPreemptEnabled}
                  isRecording={isRecording}
                  onRecordClick={(nx, ny) => {
                    const cmd = `click ${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`;
                    setRecordedCommands((prev) => [...prev, cmd]);
                  }}
                  onHidPreempt={(reason) => triggerInterrupt(reason, 'hid')}
                  onStageResize={(w, h) => setStageSize({ width: w, height: h })}
                />

                {/* Overlay & Capture Tool Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border border-[#E2E8F0] rounded-lg">
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: 'select', label: 'Interact', icon: MousePointer2 },
                        { id: 'box', label: 'Box', icon: Square },
                        { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
                        { id: 'note', label: 'Note', icon: StickyNote },
                      ] as const
                    ).map(({ id, label, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setOverlayTool(id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                          overlayTool === id
                            ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{label}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setAnnotations([]);
                        setDesktop((prev) => ({ ...prev, highlightedRowId: undefined }));
                      }}
                      disabled={annotations.length === 0 && !desktop.highlightedRowId}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded text-[#475569] hover:bg-[#F1F5F9] disabled:opacity-40 whitespace-nowrap"
                    >
                      <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Clear</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
                      <span>Patch grid</span>
                      <select
                        value={patchGrid}
                        onChange={(e) => setPatchGrid(e.target.value as 'off' | '8x6' | '12x8' | '16x10')}
                        className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs font-mono text-[#0F172A]"
                      >
                        <option value="off">Off</option>
                        <option value="8x6">8×6</option>
                        <option value="12x8">12×8</option>
                        <option value="16x10">16×10</option>
                      </select>
                    </label>

                    {!isRecording ? (
                      <button
                        type="button"
                        onClick={() => {
                          setOverlayTool('select');
                          setRecordedCommands([]);
                          setIsRecording(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#334155] border border-[#CBD5E1] rounded hover:bg-[#F8FAFC] whitespace-nowrap"
                      >
                        <Circle className="w-3 h-3 text-[#B91C1C]" aria-hidden="true" />
                        <span>Record</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={saveRecordedAsMacro}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#B91C1C] rounded hover:bg-[#991B1B] whitespace-nowrap"
                      >
                        <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                        <span>Save ({recordedCommands.length})</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Live Cognitive Answer & Full-Duplex Command Bar */}
                <div className="relative bg-white border border-[#E2E8F0] rounded-lg p-3 space-y-2.5">
                  <div
                    data-testid="brain-answer"
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 px-3 py-2 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] text-xs"
                  >
                    <span className="text-[#0F172A] font-medium leading-snug">{lastAnswer}</span>
                    {lastTrace && (
                      <span className="font-mono text-[11px] text-[#64748B] whitespace-nowrap shrink-0 tabular-nums">
                        {lastTrace.intent} · {Math.round(lastTrace.confidence * 100)}% · {lastTrace.totalUs} µs
                      </span>
                    )}
                  </div>

                  <form onSubmit={handleSubmitCommand} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleMic}
                      aria-label={micActive ? 'Stop voice listener' : 'Start voice listener'}
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-md border shrink-0 transition-colors ${
                        micActive
                          ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                          : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {micActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                    </button>

                    <div className="relative flex-1 min-w-0">
                      <input
                        ref={commandInputRef}
                        type="text"
                        value={commandInput}
                        onFocus={() => setShowSuggestions(true)}
                        onBlur={() => window.setTimeout(() => setShowSuggestions(false), 150)}
                        onChange={(e) => setCommandInput(e.target.value)}
                        placeholder='Ask or command anything locally (e.g. "highest variance?", "compare Q3 & Q4", "delete it")'
                        className="w-full h-10 px-3 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                      {showSuggestions && suggestions.length > 0 && (
                        <div className="absolute left-0 right-0 bottom-full mb-1.5 z-20 bg-white border border-[#CBD5E1] rounded-md shadow-lg overflow-hidden">
                          {suggestions.map((item) => (
                            <button
                              key={item}
                              type="button"
                              onMouseDown={() => {
                                setCommandInput(item);
                                dispatchCommand(item, 'typed');
                                setCommandInput('');
                                setShowSuggestions(false);
                              }}
                              className="w-full text-left px-3 py-2 text-xs font-mono text-[#334155] hover:bg-[#EFF6FF] hover:text-[#1D4ED8] border-b last:border-b-0 border-[#F1F5F9]"
                            >
                              {item}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      className="inline-flex h-10 items-center gap-1.5 px-4 text-sm font-semibold text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] shrink-0 whitespace-nowrap transition-colors"
                    >
                      <SendHorizontal className="w-4 h-4" aria-hidden="true" />
                      <span className="hidden sm:inline">Run</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (commandInput.trim()) setAiGoalDraft(commandInput.trim());
                        setActiveView('connect');
                      }}
                      className="inline-flex h-10 items-center gap-1.5 px-3 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-md hover:bg-[#DBEAFE] shrink-0 whitespace-nowrap transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Ask AI</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => triggerInterrupt('Manual full-duplex interrupt', 'user')}
                      className="inline-flex h-10 items-center gap-1.5 px-3 text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-md hover:bg-[#FEE2E2] shrink-0 whitespace-nowrap transition-colors"
                    >
                      <OctagonX className="w-4 h-4" aria-hidden="true" />
                      <span className="hidden sm:inline">Interrupt</span>
                    </button>
                  </form>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {SMART_PRESETS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => dispatchCommand(chip, 'typed')}
                          className="px-2.5 py-1 text-[11px] font-medium text-[#334155] bg-[#F1F5F9] hover:bg-[#E2E8F0] rounded transition-colors whitespace-nowrap"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    {voiceNote && (
                      <span className="font-mono text-[11px] text-[#1D4ED8] truncate max-w-[260px]">
                        {voiceNote}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Tabbed Inspector Panel */}
              <aside className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden flex flex-col lg:max-h-[calc(100vh-148px)]">
                <div className="px-2 pt-2 border-b border-[#E2E8F0] flex items-center gap-1 bg-[#F8FAFC] overflow-x-auto">
                  {(
                    [
                      ['brain', 'Brain'],
                      ['log', 'Action Log'],
                      ['pipeline', 'Pipeline'],
                      ['batch', 'Batch Run'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setInspectorTab(id)}
                      className={`px-3 py-2 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                        inspectorTab === id
                          ? 'border-[#1D4ED8] text-[#0F172A]'
                          : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {inspectorTab === 'brain' && (
                  <div className="p-4 space-y-4 overflow-y-auto thin-scroll text-xs min-h-[280px]">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="font-display font-semibold text-[#0F172A]">
                          Local Reasoning Trace
                        </h3>
                        <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                          {screenNodesCount} live nodes
                        </span>
                      </div>
                      {!lastTrace ? (
                        <p className="text-[#64748B] leading-relaxed">
                          Run any natural command (even with typos or follow-ups like &ldquo;delete it&rdquo;) to inspect live intent classification, entity grounding, working memory, and microsecond timing.
                        </p>
                      ) : (
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-md p-3 space-y-2">
                          <div className="flex items-center justify-between font-mono text-[11px]">
                            <span className="font-semibold text-[#1D4ED8]">{lastTrace.intent}</span>
                            <span className="text-[#0F172A] tabular-nums">
                              {Math.round(lastTrace.confidence * 100)}% conf · {lastTrace.totalUs} µs
                            </span>
                          </div>
                          <div className="text-[#334155] leading-relaxed">{lastTrace.answer}</div>
                          <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-[#E2E8F0] font-mono text-[10px] text-[#475569] tabular-nums">
                            <div>Parse: {lastTrace.parseUs} µs</div>
                            <div>Ground: {lastTrace.groundUs} µs</div>
                          </div>
                          {lastTrace.typoCorrections.length > 0 && (
                            <div className="text-[11px] text-[#15803D]">
                              Fixed typos:{' '}
                              <span className="font-mono">
                                {lastTrace.typoCorrections.map((c) => `${c.from}→${c.to}`).join(', ')}
                              </span>
                            </div>
                          )}
                          {lastTrace.coreferenceResolved && (
                            <div className="text-[11px] text-[#1D4ED8]">
                              Coreference: <span className="font-mono">{lastTrace.coreferenceResolved}</span>
                            </div>
                          )}
                          {lastTrace.entities.length > 0 && (
                            <div className="text-[11px] text-[#475569]">
                              Entities: <span className="font-mono text-[#0F172A]">{lastTrace.entities.join(' · ')}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 border-t border-[#E2E8F0] pt-3">
                      <h3 className="font-display font-semibold text-[#0F172A]">
                        Working Memory (Context)
                      </h3>
                      <dl className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2">
                          <dt className="text-[#64748B]">Active App</dt>
                          <dd className="mt-0.5 font-mono font-medium text-[#0F172A] truncate">
                            {memory.lastApp ?? desktop.activeApp}
                          </dd>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2">
                          <dt className="text-[#64748B]">Column</dt>
                          <dd className="mt-0.5 font-mono font-medium text-[#0F172A] truncate">
                            {memory.lastColumn ?? desktop.selectedColumn}
                          </dd>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2">
                          <dt className="text-[#64748B]">Remembered Row</dt>
                          <dd className="mt-0.5 font-mono font-medium text-[#0F172A] truncate">
                            {memory.lastRowLabel ?? '—'}
                          </dd>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2">
                          <dt className="text-[#64748B]">Remembered File</dt>
                          <dd className="mt-0.5 font-mono font-medium text-[#0F172A] truncate">
                            {memory.lastFileName ?? '—'}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    {brainHistory.length > 1 && (
                      <div className="space-y-1.5 border-t border-[#E2E8F0] pt-3">
                        <h3 className="font-display font-semibold text-[#0F172A]">Recent Queries</h3>
                        <div className="divide-y divide-[#F1F5F9]">
                          {brainHistory.slice(1, 6).map((item) => (
                            <div key={`${item.timestamp}-${item.intent}`} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-[#334155] truncate">{item.rawInput}</span>
                              <span className="font-mono text-[#64748B] shrink-0 tabular-nums">
                                {item.totalUs} µs
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {inspectorTab === 'log' && (
                  <div className="flex-1 overflow-y-auto thin-scroll divide-y divide-[#F1F5F9] min-h-[260px]">
                    {logs.length === 0 ? (
                      <div className="px-5 py-12 text-center space-y-2">
                        <p className="text-sm font-medium text-[#0F172A]">No actions dispatched yet</p>
                        <p className="text-xs text-[#64748B] leading-relaxed">
                          Run a command below the desktop stage to inspect coordinate grounding and Tier 1/Tier 2 safety evaluation timings.
                        </p>
                      </div>
                    ) : (
                      logs.map((entry) => (
                        <div key={entry.id} className="px-4 py-3 space-y-1 hover:bg-[#F8FAFC]">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                              {entry.label}
                            </span>
                            <span
                              className={`text-[11px] font-mono shrink-0 ${
                                entry.outcome === 'blocked' || entry.outcome === 'rejected'
                                  ? 'text-[#B91C1C]'
                                  : entry.outcome === 'interrupted'
                                  ? 'text-[#B45309]'
                                  : 'text-[#15803D]'
                              }`}
                            >
                              {entry.outcome}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748B] font-mono tabular-nums">
                            <span>{new Date(entry.timestamp).toLocaleTimeString()}</span>
                            <span aria-hidden="true">·</span>
                            <span>{entry.latencyMs.toFixed(2)} ms</span>
                            {entry.coords && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  ({entry.coords.px}, {entry.coords.py})
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>T1:{entry.tier1Status}</span>
                          </div>
                          {entry.note && (
                            <div className="text-[11px] text-[#475569]">{entry.note}</div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {inspectorTab === 'pipeline' && (
                  <div className="p-4 space-y-5 overflow-y-auto thin-scroll text-xs">
                    <div className="space-y-2">
                      <h3 className="font-display font-semibold text-[#0F172A]">
                        1. Capture &amp; Loopback Transport
                      </h3>
                      <dl className="grid grid-cols-2 gap-2.5 font-mono tabular-nums text-[11px]">
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2">
                          <dt className="text-[#64748B] font-sans">Transport</dt>
                          <dd className="mt-0.5 font-semibold text-[#0F172A] capitalize">
                            {webrtcStats.connectionState}
                          </dd>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2">
                          <dt className="text-[#64748B] font-sans">Frame rate</dt>
                          <dd className="mt-0.5 font-semibold text-[#0F172A]">{webrtcStats.fps} fps</dd>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2">
                          <dt className="text-[#64748B] font-sans">Loopback RTT</dt>
                          <dd className="mt-0.5 font-semibold text-[#0F172A]">{webrtcStats.rttMs} ms</dd>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2">
                          <dt className="text-[#64748B] font-sans">Codec</dt>
                          <dd className="mt-0.5 font-semibold text-[#0F172A]">{webrtcStats.codec}</dd>
                        </div>
                      </dl>
                    </div>

                    <div className="space-y-2 border-t border-[#E2E8F0] pt-4">
                      <h3 className="font-display font-semibold text-[#0F172A]">
                        2. Execution &amp; Interrupt Priority
                      </h3>
                      <div className="flex items-center justify-between py-1">
                        <span className="text-[#334155]">Physical mouse HID preempt</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={hidPreemptEnabled}
                          aria-label="Toggle physical mouse HID preemption"
                          onClick={() => setHidPreemptEnabled((v) => !v)}
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                            hidPreemptEnabled ? 'bg-[#1D4ED8]' : 'bg-[#CBD5E1]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                              hidPreemptEnabled ? 'translate-x-4.5' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-[#475569]">
                        <span>Global kill switch</span>
                        <span className="font-mono text-[#0F172A]">Esc key</span>
                      </div>
                      <div className="flex items-center justify-between text-[#475569]">
                        <span>Interrupts triggered</span>
                        <span className="font-mono tabular-nums text-[#0F172A]">{interruptCount}</span>
                      </div>
                    </div>

                    <div className="space-y-2 border-t border-[#E2E8F0] pt-4">
                      <h3 className="font-display font-semibold text-[#0F172A]">
                        3. Zero-Cloud Privacy
                      </h3>
                      <p className="text-[#475569] leading-relaxed">
                        Zero API keys. Zero LLM requests. Raw desktop frames stay in browser memory. Only safety-flagged text events are stored locally in your browser.
                      </p>
                      <div className="flex items-center justify-between text-[#475569]">
                        <span>Flagged safety incidents</span>
                        <span className="font-mono tabular-nums text-[#0F172A]">{incidents.length}</span>
                      </div>
                    </div>
                  </div>
                )}

                {inspectorTab === 'batch' && (
                  <div className="p-4 flex flex-col gap-3">
                    <p className="text-xs text-[#475569] leading-relaxed">
                      Queue multiple analytical queries and desktop commands at once. In <strong className="text-[#0F172A]">Turbo</strong> mode, every non-gated step drains synchronously in a single frame.
                    </p>
                    <textarea
                      aria-label="Batch command script"
                      value={batchScript}
                      onChange={(e) => setBatchScript(e.target.value)}
                      rows={9}
                      className="w-full rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-3 font-mono text-xs text-[#0F172A] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => runBatchCommands(batchScript)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] transition-colors"
                    >
                      <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Execute Batch Instantly</span>
                    </button>
                  </div>
                )}
              </aside>
            </div>
          </div>
        )}

        {activeView === 'connect' && (
          <AiConnectView connected={!!connection?.connected}
            desktop={desktop}
            memory={memory}
            rules={rules}
            goalDraft={aiGoalDraft}
            onChangeGoalDraft={setAiGoalDraft}
            replyDraft={aiReplyDraft}
            onChangeReplyDraft={setAiReplyDraft}
            lastDiffPrompt={lastDiffPrompt}
            onExecuteActions={handleExecuteAiPlan}
          />
        )}

        {activeView === 'benchmarks' && <BenchmarksView />}

        {activeView === 'workflows' && (
          <WorkflowsView
            macros={macros}
            onAddMacro={(macro) => setMacros((prev) => [macro, ...prev])}
            onDeleteMacro={(id) => setMacros((prev) => prev.filter((m) => m.id !== id))}
            onRunMacro={(macro) => {
              setMacros((prev) =>
                prev.map((m) => (m.id === macro.id ? { ...m, lastRunAt: Date.now() } : m))
              );
              setActiveView('workspace');
              runBatchCommands(macro.commands.join('\n'));
            }}
          />
        )}

        {activeView === 'safety' && (
          <SafetyRulesView
            rules={rules}
            onToggleRule={(id) =>
              setRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)))
            }
            onChangeRuleAction={(id, action) =>
              setRules((prev) => prev.map((r) => (r.id === id ? { ...r, action } : r)))
            }
            onResetRules={() => setRules(DEFAULT_SAFETY_RULES)}
            incidents={incidents}
            onClearIncidents={() => setIncidents([])}
          />
        )}


      </main>

      <ActionGateModal
        pending={pendingGate}
        onApproveOnce={handleApproveOnce}
        onAllowSession={handleAllowSession}
        onCancelAndFlush={handleCancelAndFlush}
      />
    </div>
  );
}
