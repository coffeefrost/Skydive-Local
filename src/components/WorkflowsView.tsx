import React, { useState } from 'react';
import { Play, Plus, Trash2 } from 'lucide-react';
import { WorkflowMacro } from '../lib/types';

interface WorkflowsViewProps {
  macros: WorkflowMacro[];
  onAddMacro: (macro: WorkflowMacro) => void;
  onDeleteMacro: (id: string) => void;
  onRunMacro: (macro: WorkflowMacro) => void;
}

export const WorkflowsView: React.FC<WorkflowsViewProps> = ({
  macros,
  onAddMacro,
  onDeleteMacro,
  onRunMacro,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<WorkflowMacro['category']>('custom');
  const [commandsText, setCommandsText] = useState('');
  const [filter, setFilter] = useState<'all' | WorkflowMacro['category']>('all');
  const [error, setError] = useState('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const cmds = commandsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    if (!trimmedName) {
      setError('Enter a workflow name.');
      return;
    }
    if (cmds.length === 0) {
      setError('Add at least one command line.');
      return;
    }

    onAddMacro({
      id: `macro-${Date.now()}`,
      name: trimmedName,
      description: description.trim() || 'Custom deterministic command sequence',
      category,
      commands: cmds,
      createdAt: Date.now(),
    });

    setName('');
    setDescription('');
    setCommandsText('');
    setError('');
  };

  const filtered = filter === 'all' ? macros : macros.filter((m) => m.category === filter);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E2E8F0] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A]">
            Deterministic Workflows
          </h1>
          <p className="mt-1 text-sm text-[#475569] max-w-2xl">
            Build reusable multi-step sequences that execute locally in microseconds with no API key. Every step still passes through your Tier 1 and Tier 2 safety gates.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#E2E8F0]/70 rounded-md overflow-x-auto">
          {(['all', 'spreadsheet', 'email', 'files', 'annotation', 'custom'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 capitalize transition-colors ${
                filter === cat
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Saved Workflows List */}
        <section className="lg:col-span-8 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              Saved library
            </h2>
            <span className="text-xs text-[#64748B] font-mono tabular-nums">
              {filtered.length} workflow{filtered.length === 1 ? '' : 's'}
            </span>
          </div>

          {filtered.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-[#64748B]">
              No workflows in this category yet. Create one using the form on the right.
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {filtered.map((macro) => (
                <div
                  key={macro.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#F8FAFC] transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 text-xs text-[#64748B]">
                      <span className="capitalize">{macro.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {macro.commands.length} step{macro.commands.length === 1 ? '' : 's'}
                      </span>
                      {macro.lastRunAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Last run {new Date(macro.lastRunAt).toLocaleTimeString()}</span>
                        </>
                      )}
                    </div>
                    <h3 className="font-display text-sm font-semibold text-[#0F172A]">
                      {macro.name}
                    </h3>
                    <p className="text-xs text-[#475569] leading-relaxed">
                      {macro.description}
                    </p>
                    <div className="pt-1 font-mono text-[11px] text-[#334155] truncate">
                      {macro.commands.join(' → ')}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onRunMacro(macro)}
                      aria-label={`Run workflow ${macro.name}`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                      <span>Run</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteMacro(macro.id)}
                      aria-label={`Delete workflow ${macro.name}`}
                      className="p-2 text-[#64748B] hover:text-[#B91C1C] hover:bg-[#FEF2F2] rounded-md transition-colors"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Create New Workflow Form */}
        <form
          onSubmit={handleCreate}
          className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4"
        >
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              New workflow
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              One deterministic command per line. Saved locally in your browser.
            </p>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[#334155]">Workflow name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Morning Sheet Check"
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[#334155]">Description</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional summary"
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[#334155]">Category</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as WorkflowMacro['category'])}
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            >
              <option value="custom">Custom</option>
              <option value="spreadsheet">Spreadsheet</option>
              <option value="email">Email</option>
              <option value="files">Files</option>
              <option value="annotation">Annotation</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-[#334155]">Commands (one per line)</span>
            <textarea
              value={commandsText}
              onChange={(e) => setCommandsText(e.target.value)}
              rows={5}
              placeholder={'highlight revenue column\nwait 500ms\nno, the other column\narrow to variance column'}
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 font-mono text-xs text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </label>

          {error && (
            <p className="text-xs font-medium text-[#B91C1C]" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] transition-colors"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Save Workflow</span>
          </button>
        </form>
      </div>
    </div>
  );
};
