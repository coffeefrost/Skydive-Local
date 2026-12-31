import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  BrainMemory,
  DemoDesktopState,
  PlannedAction,
  SafetyRule,
} from '../lib/types';
import {
  AiProvider,
  buildRelayPrompt,
  buildSampleAiReply,
  encodePlanToHash,
  estimateSnapshotEfficiency,
  extractActionPlanFromAIResponse,
  PROVIDER_META,
} from '../lib/aiBridge';
import { ask } from '../lib/macClient';

interface AiConnectViewProps {
  connected:boolean;
  desktop: DemoDesktopState;
  memory: BrainMemory;
  rules: SafetyRule[];
  goalDraft: string;
  onChangeGoalDraft: (v: string) => void;
  replyDraft: string;
  onChangeReplyDraft: (v: string) => void;
  lastDiffPrompt: string;
  onExecuteActions: (actions: PlannedAction[], sourceLabel: string) => void;
}

export const AiConnectView: React.FC<AiConnectViewProps> = ({
  connected,desktop,
  memory,
  rules,
  goalDraft,
  onChangeGoalDraft,
  replyDraft,
  onChangeReplyDraft,
  lastDiffPrompt,
  onExecuteActions,
}) => {
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState('');
  const current=React.useRef<AbortController|null>(null);
  React.useEffect(()=>()=>current.current?.abort(),[]);
  const [provider, setProvider] = useState<AiProvider>('chatgpt');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [disabledStepIds, setDisabledStepIds] = useState<Record<string, boolean>>({});
  const [shareNote, setShareNote] = useState('');

  const relayPrompt = useMemo(
    () => buildRelayPrompt(goalDraft, desktop, memory, provider),
    [goalDraft, desktop, memory, provider]
  );

  const efficiency = useMemo(
    () => estimateSnapshotEfficiency(relayPrompt),
    [relayPrompt]
  );

  const parsedPlan = useMemo(() => {
    if (!replyDraft.trim()) return null;
    return extractActionPlanFromAIResponse(replyDraft, desktop, rules);
  }, [replyDraft, desktop, rules]);

  const activeStepsCount = useMemo(() => {
    if (!parsedPlan) return 0;
    return parsedPlan.actions.filter(
      (item) => item.enabled && !disabledStepIds[item.action.id]
    ).length;
  }, [parsedPlan, disabledStepIds]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);setProblem("Copy unavailable. Select the text and press ⌘C.");
    }
  };

  const handleCopyShareLink = async () => {
    if (!replyDraft.trim()) return;
    const hash = encodePlanToHash(replyDraft);
    const shareUrl = `${window.location.origin}${window.location.pathname}${hash}`;
    await copyText('share-link', shareUrl);
    setShareNote('Review link copied. It contains this reply and works on this Mac while Skydive is open.');
    window.setTimeout(() => setShareNote(''), 3200);
  };

  const handleRunPlan = () => {
    if (!parsedPlan) return;
    const selected = parsedPlan.actions
      .filter((item) => item.enabled && !disabledStepIds[item.action.id])
      .map((item) => item.action);
    if (selected.length === 0) return;
    onExecuteActions(selected, `${PROVIDER_META[provider].name} Relay`);
  };

  const generate=async()=>{
    setBusy(true);setProblem('');
    const task=current.current=new AbortController();
    try{
      const {answer}=await ask(relayPrompt,task.signal,[],undefined,'plan');
      if(!task.signal.aborted){onChangeReplyDraft(answer);setDisabledStepIds({})}
    }catch(e){setProblem((e as Error).message)}finally{setBusy(false)}
  };
  return <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
    <div className="sim-title"><div><h1>AI plans</h1><p>Build and review steps for the simulator. No real Mac actions run here.</p></div></div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Step 1: Build Prompt */}
          <section className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[#0F172A]">
                1. Describe a task
              </h2>
              <div className="flex items-center self-start sm:self-auto gap-1 p-0.5 bg-[#F1F5F9] rounded-md">
                {(['chatgpt', 'gemini', 'claude'] as AiProvider[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={busy} onClick={() => setProvider(p)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      provider === p
                        ? 'bg-white text-[#0F172A] shadow-xs'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {PROVIDER_META[p].name}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs text-[#64748B]">Generate with your connected ChatGPT account, or copy the prompt into {PROVIDER_META[provider].name} and paste its reply. The prompt includes your goal and simulator data.</p>

            <div>
              <label htmlFor="ai-goal-input" className="block text-xs font-semibold text-[#334155] mb-1.5">
                What do you want {PROVIDER_META[provider].name} to do?
              </label>
              <textarea
                id="ai-goal-input" disabled={busy}
                rows={3}
                value={goalDraft}
                onChange={(e) => onChangeGoalDraft(e.target.value)}
                placeholder='e.g. "Add South Korea 480k/560k, bump Q4 by 12%, sort by variance, and draft a reply to Finance."'
                className="w-full rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-sm text-[#0F172A] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            {provider==='chatgpt'&&<div className="space-y-2"><button className="sky-primary" disabled={!connected||(!busy&&!goalDraft.trim())} onClick={busy?()=>current.current?.abort():generate}>
              <Sparkles size={15}/>{busy?'Cancel request':'Generate with ChatGPT'}
            </button><p className="text-xs text-[#64748B]">{connected?'Uses your Codex allowance. Preview the prompt below before sending.':'Check Connection for direct access.'}</p>
             {problem&&<p className="text-red-700 text-sm">{problem}</p>}</div>}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => copyText('relay-prompt', relayPrompt)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] transition-colors whitespace-nowrap"
              >
                {copiedKey === 'relay-prompt' ? (
                  <>
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>Copied Prompt</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" aria-hidden="true" />
                    <span>Copy prompt</span>
                  </>
                )}
              </button>
              <a
                href={PROVIDER_META[provider].url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                <span>Open {PROVIDER_META[provider].name}</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>

            <div className="border-t border-[#E2E8F0] pt-3">
              <div className="flex items-center justify-between text-[11px] font-mono text-[#64748B] mb-1.5">
                <span>What will be shared</span>
                <span className="tabular-nums">
                  {efficiency.bytes} B · ~{efficiency.approxTokens} tokens
                </span>
              </div>
              <pre className="p-3 bg-[#0F172A] text-[#CBD5E1] font-mono text-[11px] rounded-md overflow-x-auto max-h-[180px] thin-scroll">
                <code>{relayPrompt}</code>
              </pre>
            </div>

            {lastDiffPrompt && (
              <div className="border-t border-[#E2E8F0] pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#0F172A]">3. Send compact result diff back</span>
                  <button
                    type="button"
                    onClick={() => copyText('diff-prompt', lastDiffPrompt)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] rounded hover:bg-[#DBEAFE]"
                  >
                    {copiedKey === 'diff-prompt' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'diff-prompt' ? 'Copied Diff' : 'Copy Diff'}</span>
                  </button>
                </div>
                <pre className="p-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded text-[11px] font-mono text-[#334155] whitespace-pre-wrap">
                  {lastDiffPrompt}
                </pre>
              </div>
            )}
          </section>

          {/* Step 2: Paste Reply & Safe Dry-Run */}
          <section className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[#0F172A]">
                2. Review the plan
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onChangeReplyDraft(buildSampleAiReply());
                    setDisabledStepIds({});
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded hover:bg-[#DBEAFE] whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Try Sample Reply</span>
                </button>
                {replyDraft && (
                  <button
                    type="button"
                    onClick={() => {
                      onChangeReplyDraft('');
                      setDisabledStepIds({});
                    }}
                    aria-label="Clear pasted AI reply"
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs text-[#64748B] hover:text-[#B91C1C]"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            </div>

            <textarea
              aria-label="Paste ChatGPT, Gemini, or Claude reply JSON"
              rows={7}
              value={replyDraft}
              onChange={(e) => {
                onChangeReplyDraft(e.target.value);
                setDisabledStepIds({});
              }}
              placeholder="Paste the full reply from ChatGPT, Gemini, or Claude here. Skydive automatically extracts the ```json block, checks every action against Tier 1/2 safety rules, and lets you toggle steps before executing."
              className="w-full rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-3 font-mono text-xs text-[#0F172A] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1D4ED8]"
            />

            {parsedPlan && (
              <div className="space-y-3">
                {parsedPlan.warnings.length > 0 && (
                  <div className="rounded-md bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2.5 text-xs text-[#92400E] space-y-1">
                    {parsedPlan.warnings.map((w, i) => (
                      <div key={i}>{w}</div>
                    ))}
                  </div>
                )}

                {parsedPlan.actions.length > 0 && (
                  <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                    <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-[#0F172A]">{parsedPlan.summary}</div>
                      <span className="text-[11px] font-mono text-[#64748B] tabular-nums">
                        {activeStepsCount} of {parsedPlan.actions.length} steps selected
                      </span>
                    </div>
                    <ul className="divide-y divide-[#F1F5F9]">
                      {parsedPlan.actions.map((item, idx) => {
                        const checked = item.enabled && !disabledStepIds[item.action.id];
                        return (
                          <li key={item.action.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                            <label className="flex items-start gap-2.5 cursor-pointer min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={item.decision === 'block'}
                                onChange={() =>
                                  setDisabledStepIds((prev) => ({
                                    ...prev,
                                    [item.action.id]: !prev[item.action.id],
                                  }))
                                }
                                className="mt-0.5 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                              />
                              <div className="min-w-0">
                                <div className="font-medium text-[#0F172A] truncate">
                                  {idx + 1}. {item.action.label}
                                </div>
                                <div className="font-mono text-[11px] text-[#64748B]">
                                  {item.action.type} · ({item.action.x.toFixed(2)}, {item.action.y.toFixed(2)})
                                </div>
                              </div>
                            </label>
                            <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
                              {item.decision === 'block' ? (
                                <span className="inline-flex items-center gap-1 text-[#B91C1C] font-semibold">
                                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                                  Blocked
                                </span>
                              ) : item.decision === 'confirm' ? (
                                <span className="inline-flex items-center gap-1 text-[#B45309] font-semibold">
                                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                                  Gate
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[#15803D]">
                                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                  Safe
                                </span>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || activeStepsCount === 0}
                      onClick={handleRunPlan}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] disabled:opacity-40 transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                      <span>Run {activeStepsCount} Step{activeStepsCount === 1 ? '' : 's'} via Safety Gate</span>
                    </button>
                    <button
                      type="button"
                      disabled={!replyDraft.trim()}
                      onClick={handleCopyShareLink}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#334155] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] disabled:opacity-40 whitespace-nowrap"
                    >
                      <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copy local link</span>
                    </button>
                  </div>
                  {shareNote && <span className="text-xs text-[#15803D]">{shareNote}</span>}
                </div>
              </div>
            )}
          </section>
        </div>
  </div>
};
