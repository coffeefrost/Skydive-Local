import React, { useEffect, useRef } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { PlannedAction, SafetyEvaluation } from '../lib/types';

interface ActionGateModalProps {
  pending: {
    action: PlannedAction;
    evaluation: SafetyEvaluation;
  } | null;
  onApproveOnce: () => void;
  onAllowSession: () => void;
  onCancelAndFlush: () => void;
}

export const ActionGateModal: React.FC<ActionGateModalProps> = ({
  pending,
  onApproveOnce,
  onAllowSession,
  onCancelAndFlush,
}) => {
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (pending) {
      cancelBtnRef.current?.focus();
    }
  }, [pending]);

  if (!pending) return null;

  const { action, evaluation } = pending;
  const rule = evaluation.tier1MatchedRule;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="action-gate-title"
    >
      <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-lg shadow-xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-[#E2E8F0]">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#FEF3C7] text-[#B45309]">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="action-gate-title"
                className="font-display text-base font-semibold text-[#0F172A]"
              >
                Action Gate Confirmation
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Execution paused · {rule?.name ?? 'High-consequence state change'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancelAndFlush}
            aria-label="Cancel and flush action queue"
            className="text-[#64748B] hover:text-[#0F172A] p-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-6 py-4 space-y-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-[#64748B]">Proposed action</div>
            <div className="text-sm font-semibold text-[#0F172A]">{action.label}</div>
            <div className="font-mono text-xs text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-3 py-2 break-words">
              {action.rawCommand}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs border-t border-[#F1F5F9] pt-3">
            <div>
              <div className="text-[#64748B]">Tier 1 inline check</div>
              <div className="mt-0.5 font-medium text-[#B45309] tabular-nums">
                Flagged ({evaluation.tier1LatencyMs.toFixed(2)} ms)
              </div>
            </div>
            <div>
              <div className="text-[#64748B]">Tier 2 sequence review</div>
              <div className="mt-0.5 font-medium text-[#0F172A] tabular-nums">
                Confirmed ({evaluation.tier2LatencyMs.toFixed(2)} ms)
              </div>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[#475569]">
            {evaluation.tier2Reason || evaluation.tier1Reason}
          </p>
        </div>

        <div className="px-6 py-4 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancelAndFlush}
            className="px-4 py-2 text-xs font-semibold text-[#B91C1C] bg-white border border-[#FECACA] rounded-md hover:bg-[#FEF2F2] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]"
          >
            Cancel &amp; Flush
          </button>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onAllowSession}
              className="px-3 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              Allow for Session
            </button>
            <button
              type="button"
              onClick={onApproveOnce}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
            >
              Approve &amp; Execute
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
