import React from 'react';
import { Download, RotateCcw, Shield, Trash2 } from 'lucide-react';
import { SafetyIncident, SafetyRule } from '../lib/types';

interface SafetyRulesViewProps {
  rules: SafetyRule[];
  onToggleRule: (id: string) => void;
  onChangeRuleAction: (id: string, action: 'confirm' | 'block') => void;
  onResetRules: () => void;
  incidents: SafetyIncident[];
  onClearIncidents: () => void;
}

export const SafetyRulesView: React.FC<SafetyRulesViewProps> = ({
  rules,
  onToggleRule,
  onChangeRuleAction,
  onResetRules,
  incidents,
  onClearIncidents,
}) => {
  const exportIncidents = () => {
    const blob = new Blob([JSON.stringify(incidents, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `skydive-local-safety-log-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E2E8F0] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A]">
            Synchronous Safety Pipeline
          </h1>
          <p className="mt-1 text-sm text-[#475569] max-w-2xl">
            Every command is checked inline on your PC before execution. Raw screen video and audio stay in memory and are never saved to disk or uploaded anywhere.
          </p>
        </div>

        <button
          type="button"
          onClick={onResetRules}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Reset Defaults</span>
        </button>
      </div>

      {/* Rules Table */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              Tier 1 Inline Rules &amp; Tier 2 Sequence Reviewer
            </h2>
          </div>
          <span className="text-xs text-[#64748B] font-mono tabular-nums">
            {rules.filter((r) => r.enabled).length} of {rules.length} active
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                <th className="px-5 py-3">Rule</th>
                <th className="px-4 py-3 whitespace-nowrap">Layer</th>
                <th className="px-4 py-3">Matched triggers</th>
                <th className="px-4 py-3 whitespace-nowrap">Behavior</th>
                <th className="px-5 py-3 text-right whitespace-nowrap">Enabled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {rules.map((rule) => (
                <tr key={rule.id} className="hover:bg-[#F8FAFC] transition-colors">
                  <td className="px-5 py-3.5 min-w-[220px]">
                    <div className="font-medium text-[#0F172A]">{rule.name}</div>
                    <div className="text-xs text-[#64748B] mt-0.5">{rule.description}</div>
                  </td>
                  <td className="px-4 py-3.5 text-xs font-mono text-[#334155] whitespace-nowrap">
                    Tier {rule.tier}
                  </td>
                  <td className="px-4 py-3.5 text-xs font-mono text-[#475569] max-w-[280px] truncate">
                    {rule.keywords.join(', ')}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <select
                      aria-label={`Behavior for ${rule.name}`}
                      value={rule.action}
                      onChange={(e) => onChangeRuleAction(rule.id, e.target.value as 'confirm' | 'block')}
                      className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    >
                      <option value="confirm">Confirm pause</option>
                      <option value="block">Hard block</option>
                    </select>
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.enabled}
                      aria-label={`Toggle ${rule.name}`}
                      onClick={() => onToggleRule(rule.id)}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1 ${
                        rule.enabled ? 'bg-[#1D4ED8]' : 'bg-[#CBD5E1]'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                          rule.enabled ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Local-Only Flagged Incident Log */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              Flagged incident log (local text only)
            </h2>
            <p className="text-xs text-[#64748B]">
              Recorded only when Tier 1 or Tier 2 triggers. Stored in browser localStorage, never uploaded.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={incidents.length === 0}
              onClick={exportIncidents}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              disabled={incidents.length === 0}
              onClick={onClearIncidents}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B91C1C] bg-white border border-[#FECACA] rounded-md hover:bg-[#FEF2F2] disabled:opacity-40 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        {incidents.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-[#64748B]">
            No safety gates triggered yet. Try running <span className="font-mono text-[#0F172A]">send email</span> or <span className="font-mono text-[#0F172A]">delete draft</span> in the Workspace to inspect a gated event.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#475569]">
                  <th className="px-5 py-2.5 whitespace-nowrap">Time</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Tier</th>
                  <th className="px-4 py-2.5">Rule &amp; reason</th>
                  <th className="px-4 py-2.5">Command</th>
                  <th className="px-5 py-2.5 text-right whitespace-nowrap">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {incidents.map((inc) => (
                  <tr key={inc.id} className="hover:bg-[#F8FAFC]">
                    <td className="px-5 py-3 font-mono text-[#64748B] whitespace-nowrap tabular-nums">
                      {new Date(inc.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="px-4 py-3 font-mono text-[#334155] whitespace-nowrap">
                      Tier {inc.tier}
                    </td>
                    <td className="px-4 py-3 min-w-[200px]">
                      <div className="font-medium text-[#0F172A]">{inc.ruleName}</div>
                      <div className="text-[#64748B]">{inc.reason}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#334155] max-w-[220px] truncate">
                      {inc.command}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap font-medium">
                      <span
                        className={
                          inc.decision === 'block' || inc.decision === 'cancelled_by_user'
                            ? 'text-[#B91C1C]'
                            : inc.decision === 'approved_by_user'
                            ? 'text-[#15803D]'
                            : 'text-[#B45309]'
                        }
                      >
                        {inc.decision.replaceAll('_', ' ')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
