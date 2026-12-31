import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Folder,
  Globe,
  Mail,
  MousePointer2,
  Send,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  CaptureSource,
  DemoAppId,
  DemoDesktopState,
  OverlayAnnotation,
  OverlayTool,
} from '../lib/types';

interface DesktopStageProps {
  source: CaptureSource;
  stream: MediaStream | null;
  desktop: DemoDesktopState;
  onUpdateDesktop: (updater: (prev: DemoDesktopState) => DemoDesktopState) => void;
  annotations: OverlayAnnotation[];
  onAddAnnotation: (ann: OverlayAnnotation) => void;
  overlayTool: OverlayTool;
  patchGrid: 'off' | '8x6' | '12x8' | '16x10';
  cursor: { x: number; y: number; clicking: boolean; moveDurationMs: number };
  isExecuting: boolean;
  hidPreemptEnabled: boolean;
  isRecording: boolean;
  onRecordClick: (nx: number, ny: number) => void;
  onHidPreempt: (reason: string) => void;
  onStageResize?: (width: number, height: number) => void;
}

const GRID_DIMS: Record<'off' | '8x6' | '12x8' | '16x10', [number, number] | null> = {
  off: null,
  '8x6': [8, 6],
  '12x8': [12, 8],
  '16x10': [16, 10],
};

export const DesktopStage: React.FC<DesktopStageProps> = ({
  source,
  stream,
  desktop,
  onUpdateDesktop,
  annotations,
  onAddAnnotation,
  overlayTool,
  patchGrid,
  cursor,
  isExecuting,
  hidPreemptEnabled,
  isRecording,
  onRecordClick,
  onHidPreempt,
  onStageResize,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastMouseRef = useRef<{ x: number; y: number } | null>(null);

  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<{ x: number; y: number } | null>(null);
  const [hoverCell, setHoverCell] = useState<{ col: number; row: number; nx: number; ny: number } | null>(null);
  const [noteInput, setNoteInput] = useState<{ x: number; y: number; text: string } | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 960, height: 600 });

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = source === 'screen' ? stream : null;
    }
  }, [source, stream]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        setStageSize({ width: w, height: h });
        onStageResize?.(w, h);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onStageResize]);

  const toNormalized = (e: React.MouseEvent): { x: number; y: number } => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const grid = GRID_DIMS[patchGrid];

  const handleMouseMove = (e: React.MouseEvent) => {
    const pt = toNormalized(e);

    if (grid) {
      const col = Math.min(grid[0] - 1, Math.floor(pt.x * grid[0]));
      const row = Math.min(grid[1] - 1, Math.floor(pt.y * grid[1]));
      setHoverCell({ col, row, nx: pt.x, ny: pt.y });
    } else if (hoverCell) {
      setHoverCell(null);
    }

    if (drawStart) {
      setDrawCurrent(pt);
    }

    // Physical HID interrupt priority check during live agent execution
    if (hidPreemptEnabled && isExecuting) {
      if (lastMouseRef.current) {
        const dx = Math.abs(e.clientX - lastMouseRef.current.x);
        const dy = Math.abs(e.clientY - lastMouseRef.current.y);
        if (dx > 22 || dy > 22) {
          onHidPreempt('Physical mouse movement detected inside desktop stage');
        }
      }
      lastMouseRef.current = { x: e.clientX, y: e.clientY };
    } else {
      lastMouseRef.current = { x: e.clientX, y: e.clientY };
    }
  };

  const handleOverlayMouseDown = (e: React.MouseEvent) => {
    const pt = toNormalized(e);
    if (isRecording && overlayTool === 'select') {
      onRecordClick(pt.x, pt.y);
    }
    if (overlayTool === 'select') {
      if (hidPreemptEnabled && isExecuting) {
        onHidPreempt('Physical mouse click detected inside desktop stage');
      }
      return;
    }
    e.preventDefault();
    if (overlayTool === 'note') {
      setNoteInput({ x: pt.x, y: pt.y, text: '' });
      return;
    }
    setDrawStart(pt);
    setDrawCurrent(pt);
  };

  const handleOverlayMouseUp = (e: React.MouseEvent) => {
    if (!drawStart || overlayTool === 'select' || overlayTool === 'note') return;
    const end = toNormalized(e);
    const w = Math.abs(end.x - drawStart.x);
    const h = Math.abs(end.y - drawStart.y);
    if (w > 0.015 || h > 0.015) {
      if (overlayTool === 'box') {
        onAddAnnotation({
          id: `usr-${Date.now()}`,
          kind: 'box',
          x: Math.min(drawStart.x, end.x),
          y: Math.min(drawStart.y, end.y),
          w: Math.max(0.03, w),
          h: Math.max(0.03, h),
          text: 'User box',
          source: 'user',
          createdAt: Date.now(),
        });
      } else if (overlayTool === 'arrow') {
        onAddAnnotation({
          id: `usr-${Date.now()}`,
          kind: 'arrow',
          x: drawStart.x,
          y: drawStart.y,
          w: 0,
          h: 0,
          toX: end.x,
          toY: end.y,
          source: 'user',
          createdAt: Date.now(),
        });
      }
    }
    setDrawStart(null);
    setDrawCurrent(null);
  };

  const commitNote = () => {
    if (noteInput && noteInput.text.trim()) {
      onAddAnnotation({
        id: `usr-note-${Date.now()}`,
        kind: 'note',
        x: noteInput.x,
        y: noteInput.y,
        w: 0,
        h: 0,
        text: noteInput.text.trim(),
        source: 'user',
        createdAt: Date.now(),
      });
    }
    setNoteInput(null);
  };

  const appTabs: Array<{ id: DemoAppId; label: string; icon: React.ReactNode }> = [
    { id: 'sheet', label: 'Budget Sheet', icon: <Table2 className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'mail', label: 'Mail', icon: <Mail className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'files', label: 'Files', icon: <Folder className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'form', label: 'Approval Form', icon: <Globe className="w-3.5 h-3.5" aria-hidden="true" /> },
  ];

  const activeRows = desktop.filteredRowIds
    ? desktop.sheetRows.filter((r) => desktop.filteredRowIds!.includes(r.id))
    : desktop.sheetRows;
  const visibleRows = activeRows.slice(desktop.sheetScroll, desktop.sheetScroll + 8);
  const svgW = stageSize.width || 960;
  const svgH = stageSize.height || 600;
  const parseNum = (s: string) => Number(s.replace(/[$,%\s+]/g, '')) || 0;
  const totalQ3 = activeRows.reduce((acc, r) => acc + parseNum(r.q3Revenue), 0);
  const totalQ4 = activeRows.reduce((acc, r) => acc + parseNum(r.q4Forecast), 0);
  const totalPct = totalQ3 > 0 ? ((totalQ4 - totalQ3) / totalQ3) * 100 : 0;

  return (
    <div
      ref={stageRef}
      data-testid="desktop-stage"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverCell(null)}
      onMouseUp={handleOverlayMouseUp}
      className={`relative w-full aspect-[16/10] bg-[#0F172A] rounded-lg border border-[#CBD5E1] overflow-hidden select-none ${
        overlayTool !== 'select' ? 'cursor-crosshair' : ''
      }`}
    >
      {/* Underlying Capture Layer: Either Real PC Screen Stream OR Interactive Workspace Desktop */}
      {source === 'screen' ? (
        stream ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-contain bg-[#0B1120]"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-center px-6 text-[#CBD5E1]">
            <p className="font-display text-base font-semibold text-white">
              Ready to capture your PC screen
            </p>
            <p className="mt-1.5 text-xs text-[#94A3B8] max-w-sm leading-relaxed">
              Choose “Share PC Screen” above to stream any window or monitor locally inside your browser. Zero frames leave your device.
            </p>
          </div>
        )
      ) : (
        /* Built-in Interactive Desktop Simulation */
        <div
          onMouseDown={overlayTool === 'select' ? handleOverlayMouseDown : undefined}
          className="w-full h-full flex flex-col bg-[#E8ECF2] text-[#0F172A]"
        >
          {/* Desktop Top Window Switcher Bar */}
          <div className="h-[11%] min-h-[38px] px-3 bg-[#0F172A] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1 overflow-x-auto">
              {appTabs.map((tab) => {
                const active = desktop.activeApp === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onUpdateDesktop((prev) => ({ ...prev, activeApp: tab.id }))}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#1D4ED8] text-white'
                        : 'text-[#CBD5E1] hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="hidden sm:block text-[11px] font-mono text-[#94A3B8] whitespace-nowrap shrink-0 tabular-nums">
              {Math.round(cursor.x * 100)}%, {Math.round(cursor.y * 100)}%
            </div>
          </div>

          {/* Active Desktop Window */}
          <div className="flex-1 p-3 sm:p-4 overflow-hidden">
            <div className="w-full h-full bg-white rounded-md border border-[#CBD5E1] shadow-xs flex flex-col overflow-hidden">
              {desktop.activeApp === 'sheet' && (
                <>
                  <div className="px-3 py-2 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[#0F172A]">Q4 Regional Budget Model</span>
                    <div className="flex items-center gap-2 font-mono text-[#64748B] tabular-nums">
                      {desktop.filteredRowIds && (
                        <button
                          type="button"
                          onClick={() => onUpdateDesktop((prev) => ({ ...prev, filteredRowIds: null, lastStatusNote: 'Cleared row filter' }))}
                          className="text-[#1D4ED8] hover:underline font-sans font-medium"
                        >
                          Show all
                        </button>
                      )}
                      <span>
                        {activeRows.length} of {desktop.sheetRows.length} rows
                      </span>
                    </div>
                  </div>
                  <div className="flex-1 overflow-auto">
                    <table className="w-full text-left border-collapse text-[11px] sm:text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                          {(
                            [
                              ['region', 'Region'],
                              ['q3_revenue', 'Q3 Revenue'],
                              ['q4_forecast', 'Q4 Forecast'],
                              ['variance', 'Variance'],
                            ] as const
                          ).map(([key, label]) => {
                            const selected = desktop.selectedColumn === key;
                            return (
                              <th
                                key={key}
                                className={`px-3 py-2 font-semibold cursor-pointer transition-colors ${
                                  key !== 'region' ? 'text-right' : 'text-left'
                                } ${
                                  selected
                                    ? 'bg-[#DBEAFE] text-[#1E3A8A]'
                                    : 'hover:bg-[#F1F5F9]'
                                }`}
                                onClick={() =>
                                  onUpdateDesktop((prev) => ({
                                    ...prev,
                                    selectedColumn: key,
                                    lastStatusNote: `Selected ${label} column`,
                                  }))
                                }
                              >
                                {label}
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {visibleRows.map((row) => {
                          const rowHighlighted = desktop.highlightedRowId === row.id;
                          return (
                            <tr
                              key={row.id}
                              onClick={() =>
                                onUpdateDesktop((prev) => ({
                                  ...prev,
                                  highlightedRowId: row.id,
                                  lastStatusNote: `Focused ${row.region}`,
                                }))
                              }
                              className={`border-b border-[#F1F5F9] cursor-pointer transition-colors ${
                                rowHighlighted
                                  ? 'bg-[#DBEAFE]/70 ring-1 ring-inset ring-[#1D4ED8]/40'
                                  : 'hover:bg-[#F8FAFC]'
                              }`}
                            >
                              <td
                                className={`px-3 py-2.5 font-medium ${
                                  rowHighlighted
                                    ? 'text-[#1E3A8A] font-semibold'
                                    : desktop.selectedColumn === 'region'
                                    ? 'bg-[#EFF6FF]'
                                    : ''
                                }`}
                              >
                                {row.region}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                                  rowHighlighted
                                    ? 'font-semibold text-[#1E3A8A]'
                                    : desktop.selectedColumn === 'q3_revenue'
                                    ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]'
                                    : ''
                                }`}
                              >
                                {row.q3Revenue}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                                  rowHighlighted
                                    ? 'font-semibold text-[#1E3A8A]'
                                    : desktop.selectedColumn === 'q4_forecast'
                                    ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]'
                                    : ''
                                }`}
                              >
                                {row.q4Forecast}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono tabular-nums text-[#15803D] ${
                                  rowHighlighted
                                    ? 'font-semibold'
                                    : desktop.selectedColumn === 'variance'
                                    ? 'bg-[#EFF6FF] font-semibold'
                                    : ''
                                }`}
                              >
                                {row.variance}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-[#F8FAFC] border-t border-[#CBD5E1] font-semibold text-[#0F172A]">
                          <td className="px-3 py-2.5">Total</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            ${Math.round(totalQ3).toLocaleString('en-US')}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            ${Math.round(totalQ4).toLocaleString('en-US')}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#15803D]">
                            {totalPct >= 0 ? '+' : ''}
                            {totalPct.toFixed(1)}%
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              )}

              {desktop.activeApp === 'mail' && (
                <div className="flex-1 grid grid-cols-12 min-h-0">
                  <div className="col-span-5 border-r border-[#E2E8F0] overflow-y-auto divide-y divide-[#F1F5F9]">
                    {desktop.emails.map((mail) => (
                      <button
                        key={mail.id}
                        type="button"
                        onClick={() =>
                          onUpdateDesktop((prev) => ({
                            ...prev,
                            selectedEmailId: mail.id,
                            emails: prev.emails.map((m) => (m.id === mail.id ? { ...m, read: true } : m)),
                          }))
                        }
                        className={`w-full text-left px-3 py-2.5 transition-colors ${
                          desktop.selectedEmailId === mail.id ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className={`truncate ${mail.read ? 'text-[#475569]' : 'font-semibold text-[#0F172A]'}`}>
                            {mail.from.split('@')[0]}
                          </span>
                          <span className="font-mono text-[#64748B] shrink-0">{mail.time}</span>
                        </div>
                        <div className="text-[11px] font-medium text-[#0F172A] truncate mt-0.5">{mail.subject}</div>
                        <div className="text-[10px] text-[#64748B] truncate mt-0.5">{mail.preview}</div>
                      </button>
                    ))}
                  </div>
                  <div className="col-span-7 p-3 flex flex-col justify-between gap-2 min-h-0">
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between border-b border-[#F1F5F9] pb-1.5">
                        <span className="font-semibold text-[#0F172A] truncate">To: {desktop.draftTo}</span>
                        <span className="font-mono text-[#64748B] shrink-0">Sent: {desktop.sentCount}</span>
                      </div>
                      <div className="text-[#475569] font-medium">{desktop.draftSubject}</div>
                      <textarea
                        aria-label="Email draft body"
                        value={desktop.draftBody}
                        onChange={(e) => onUpdateDesktop((prev) => ({ ...prev, draftBody: e.target.value }))}
                        className="w-full h-24 sm:h-28 resize-none rounded border border-[#CBD5E1] p-2 text-[11px] text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-[#64748B]">Protected by Action Gate</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateDesktop((prev) => ({
                            ...prev,
                            sentCount: prev.sentCount + 1,
                            lastStatusNote: 'Email sent (manual click)',
                          }))
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-[#1D4ED8] rounded hover:bg-[#1E40AF] shrink-0"
                      >
                        <Send className="w-3 h-3" aria-hidden="true" />
                        <span>Send Email</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {desktop.activeApp === 'files' && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="px-3 py-2 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[#0F172A]">Workstation / Documents</span>
                    <span className="font-mono text-[#64748B] tabular-nums">Deleted: {desktop.deletedCount}</span>
                  </div>
                  <div className="flex-1 overflow-y-auto divide-y divide-[#F1F5F9]">
                    {desktop.files.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-xs text-[#64748B]">
                        Folder is empty
                      </div>
                    ) : (
                      desktop.files.map((file) => {
                        const selected = desktop.selectedFileId === file.id;
                        return (
                          <button
                            key={file.id}
                            type="button"
                            onClick={() => onUpdateDesktop((prev) => ({ ...prev, selectedFileId: file.id }))}
                            className={`w-full px-3 py-2.5 flex items-center justify-between text-[11px] transition-colors ${
                              selected ? 'bg-[#EFF6FF] text-[#1E3A8A]' : 'hover:bg-[#F8FAFC] text-[#0F172A]'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 font-medium truncate">
                              <FileText className="w-3.5 h-3.5 shrink-0 text-[#64748B]" aria-hidden="true" />
                              <span className="truncate">{file.name}</span>
                            </span>
                            <span className="font-mono text-[#64748B] shrink-0 tabular-nums">
                              {file.size} · {file.updated}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                  <div className="px-3 py-2 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
                    <span className="text-[10px] text-[#64748B]">Protected by Deletion Gate</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateDesktop((prev) => ({
                          ...prev,
                          files: prev.files.filter((f) => f.id !== prev.selectedFileId),
                          deletedCount: prev.files.length > 0 ? prev.deletedCount + 1 : prev.deletedCount,
                          lastStatusNote: 'File removed (manual click)',
                        }))
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-[#B91C1C] rounded hover:bg-[#991B1B] shrink-0"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Delete Permanently</span>
                    </button>
                  </div>
                </div>
              )}

              {desktop.activeApp === 'form' && (
                <div className="flex-1 p-3 sm:p-4 flex flex-col justify-between gap-2 overflow-y-auto">
                  <div className="space-y-2.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#0F172A] text-xs">Local Change Approval</span>
                      <span className="font-mono text-[#64748B] tabular-nums">Submitted: {desktop.formSubmittedCount}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[#475569]">Reviewer</span>
                        <input
                          type="text"
                          value={desktop.formName}
                          onChange={(e) => onUpdateDesktop((prev) => ({ ...prev, formName: e.target.value }))}
                          className="w-full rounded border border-[#CBD5E1] px-2 py-1 text-[11px]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[#475569]">Department</span>
                        <input
                          type="text"
                          value={desktop.formDepartment}
                          onChange={(e) => onUpdateDesktop((prev) => ({ ...prev, formDepartment: e.target.value }))}
                          className="w-full rounded border border-[#CBD5E1] px-2 py-1 text-[11px]"
                        />
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[#475569]">Notes</span>
                      <textarea
                        value={desktop.formNotes}
                        onChange={(e) => onUpdateDesktop((prev) => ({ ...prev, formNotes: e.target.value }))}
                        className="w-full h-16 resize-none rounded border border-[#CBD5E1] p-2 text-[11px]"
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-[#F1F5F9]">
                    <span className="text-[10px] text-[#64748B]">Protected by Form Gate</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateDesktop((prev) => ({
                          ...prev,
                          formSubmittedCount: prev.formSubmittedCount + 1,
                          lastStatusNote: 'Approval form submitted (manual click)',
                        }))
                      }
                      className="px-3 py-1.5 text-[11px] font-semibold text-white bg-[#1D4ED8] rounded hover:bg-[#1E40AF] shrink-0"
                    >
                      Submit Form
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Subtle Desktop Status Strip */}
          <div className="h-7 px-3 bg-[#F8FAFC] border-t border-[#CBD5E1] flex items-center justify-between text-[11px] text-[#475569] shrink-0">
            <span className="truncate">{desktop.lastStatusNote}</span>
            <span className="font-mono text-[10px] text-[#64748B] shrink-0">
              {isRecording ? 'Recording clicks' : 'Local in-memory desktop'}
            </span>
          </div>
        </div>
      )}

      {/* Spatial Visual Patch Grid Layer */}
      {grid && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: `linear-gradient(to right, rgba(29,78,216,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(29,78,216,0.22) 1px, transparent 1px)`,
            backgroundSize: `${100 / grid[0]}% ${100 / grid[1]}%`,
          }}
        >
          {hoverCell && (
            <div
              className="absolute border border-[#1D4ED8] bg-[#1D4ED8]/10 text-[10px] font-mono text-[#1E3A8A] px-1"
              style={{
                left: `${(hoverCell.col / grid[0]) * 100}%`,
                top: `${(hoverCell.row / grid[1]) * 100}%`,
                width: `${100 / grid[0]}%`,
                height: `${100 / grid[1]}%`,
              }}
            >
              p{hoverCell.row * grid[0] + hoverCell.col}
            </div>
          )}
        </div>
      )}

      {/* Transparent Overlay Canvas (DesktopDrawingOverlay) */}
      <div
        onMouseDown={overlayTool !== 'select' ? handleOverlayMouseDown : undefined}
        className={`absolute inset-0 ${overlayTool !== 'select' ? 'pointer-events-auto' : 'pointer-events-none'}`}
      >
        <svg className="w-full h-full" viewBox={`0 0 ${svgW} ${svgH}`}>
          <defs>
            <marker id="arrowHeadAgent" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0,0 L10,5 L0,10 Z" fill="#1D4ED8" />
            </marker>
            <marker id="arrowHeadUser" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0,0 L10,5 L0,10 Z" fill="#D97706" />
            </marker>
          </defs>

          {annotations.map((ann) => {
            const color = ann.source === 'agent' ? '#1D4ED8' : '#D97706';
            if (ann.kind === 'box') {
              return (
                <rect
                  key={ann.id}
                  x={ann.x * svgW}
                  y={ann.y * svgH}
                  width={ann.w * svgW}
                  height={ann.h * svgH}
                  fill={ann.source === 'agent' ? 'rgba(29,78,216,0.08)' : 'rgba(217,119,6,0.08)'}
                  stroke={color}
                  strokeWidth="2.2"
                  rx="6"
                />
              );
            }
            if (ann.kind === 'arrow' && ann.toX !== undefined && ann.toY !== undefined) {
              return (
                <line
                  key={ann.id}
                  x1={ann.x * svgW}
                  y1={ann.y * svgH}
                  x2={ann.toX * svgW}
                  y2={ann.toY * svgH}
                  stroke={color}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  markerEnd={ann.source === 'agent' ? 'url(#arrowHeadAgent)' : 'url(#arrowHeadUser)'}
                />
              );
            }
            return null;
          })}

          {/* Live drag preview while user draws */}
          {drawStart && drawCurrent && overlayTool === 'box' && (
            <rect
              x={Math.min(drawStart.x, drawCurrent.x) * svgW}
              y={Math.min(drawStart.y, drawCurrent.y) * svgH}
              width={Math.abs(drawCurrent.x - drawStart.x) * svgW}
              height={Math.abs(drawCurrent.y - drawStart.y) * svgH}
              fill="rgba(217,119,6,0.12)"
              stroke="#D97706"
              strokeWidth="2"
              strokeDasharray="6 4"
              rx="4"
            />
          )}
          {drawStart && drawCurrent && overlayTool === 'arrow' && (
            <line
              x1={drawStart.x * svgW}
              y1={drawStart.y * svgH}
              x2={drawCurrent.x * svgW}
              y2={drawCurrent.y * svgH}
              stroke="#D97706"
              strokeWidth="2.2"
              strokeDasharray="6 4"
              markerEnd="url(#arrowHeadUser)"
            />
          )}
        </svg>

        {/* Crisp HTML labels & floating notes so text never distorts */}
        {annotations.map((ann) => {
          if (ann.kind === 'note') {
            return (
              <div
                key={ann.id}
                style={{ left: `${ann.x * 100}%`, top: `${ann.y * 100}%` }}
                className="absolute -translate-x-1/2 -translate-y-full px-2 py-1 rounded bg-[#0F172A] text-white text-[10px] font-medium shadow-md whitespace-nowrap max-w-[200px] truncate"
              >
                {ann.text}
              </div>
            );
          }
          if (ann.kind === 'box' && ann.text) {
            return (
              <div
                key={`${ann.id}-lbl`}
                style={{ left: `${ann.x * 100}%`, top: `${Math.max(0.02, ann.y - 0.01) * 100}%` }}
                className={`absolute -translate-y-full px-1.5 py-0.5 rounded text-[9px] font-semibold text-white whitespace-nowrap ${
                  ann.source === 'agent' ? 'bg-[#1D4ED8]' : 'bg-[#B45309]'
                }`}
              >
                {ann.text}
              </div>
            );
          }
          return null;
        })}

        {/* Inline note popover */}
        {noteInput && (
          <div
            style={{
              left: `${Math.min(72, Math.max(4, noteInput.x * 100))}%`,
              top: `${Math.min(82, Math.max(10, noteInput.y * 100))}%`,
            }}
            className="absolute z-20 pointer-events-auto bg-white border border-[#CBD5E1] rounded-md shadow-lg p-1.5 flex items-center gap-1.5"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <input
              autoFocus
              type="text"
              placeholder="Annotation note..."
              value={noteInput.text}
              onChange={(e) => setNoteInput((prev) => (prev ? { ...prev, text: e.target.value } : null))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitNote();
                if (e.key === 'Escape') setNoteInput(null);
              }}
              className="w-36 px-2 py-1 text-xs border border-[#E2E8F0] rounded focus:outline-none focus:ring-1 focus:ring-[#1D4ED8]"
            />
            <button
              type="button"
              onClick={commitNote}
              className="px-2 py-1 text-[11px] font-semibold bg-[#1D4ED8] text-white rounded hover:bg-[#1E40AF]"
            >
              Add
            </button>
          </div>
        )}
      </div>

      {/* Synthetic Pointer Layer */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute z-10"
        style={{
          left: `${cursor.x * 100}%`,
          top: `${cursor.y * 100}%`,
          transition:
            cursor.moveDurationMs > 0
              ? `left ${cursor.moveDurationMs}ms cubic-bezier(0.16,1,0.3,1), top ${cursor.moveDurationMs}ms cubic-bezier(0.16,1,0.3,1)`
              : 'none',
        }}
      >
        <div className="relative -translate-x-0.5 -translate-y-0.5">
          {cursor.clicking && (
            <span className="absolute -inset-2.5 rounded-full border-2 border-[#1D4ED8] bg-[#1D4ED8]/20" />
          )}
          <MousePointer2
            className="w-5 h-5 text-[#1D4ED8] drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
            fill="#FFFFFF"
            strokeWidth={2}
          />
        </div>
      </div>
    </div>
  );
};
