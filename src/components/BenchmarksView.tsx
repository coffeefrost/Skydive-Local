import React, { useState } from 'react';
import { CheckCircle2, Play, XCircle } from 'lucide-react';
import { BenchmarkSuiteReport, runLiveBenchmarkSuite } from '../lib/benchmarkSuite';

export const BenchmarksView: React.FC = () => {
  const [report, setReport] = useState<BenchmarkSuiteReport>(() => runLiveBenchmarkSuite());

  const handleRun = () => {
    setReport(runLiveBenchmarkSuite());
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E2E8F0] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A]">
            Simulator benchmarks
          </h1>
          <p className="mt-1 text-sm text-[#475569] max-w-2xl">
            Checks 10 sample tasks using the local simulator. These scores do not measure Mac control or ChatGPT speed.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRun}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] whitespace-nowrap shrink-0 transition-colors"
        >
          <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
          <span>Re-run All 10 Tasks</span>
        </button>
      </div>

      {/* Measured Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Task accuracy</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#15803D] tabular-nums">
            {report.passedTasks} / {report.totalTasks}
          </div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Total suite time</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
            {report.totalElapsedMs.toFixed(2)} ms
          </div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Avg latency per step</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#1D4ED8] tabular-nums">
            {report.avgUsPerStep} µs
          </div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-4">
          <div className="text-xs text-[#64748B]">Local step throughput</div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
            {report.effectiveActionsPerMin.toLocaleString('en-US')}/min
          </div>
        </div>
      </div>

      {/* Detailed Task Table */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">
            Per-task verification results
          </h2>
          <span className="font-mono text-xs text-[#64748B] tabular-nums">
            {report.totalSteps} total steps · ran {new Date(report.ranAt).toLocaleTimeString()}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                <th className="px-5 py-3">Task</th>
                <th className="px-4 py-3 whitespace-nowrap">Category</th>
                <th className="px-4 py-3">Commands run</th>
                <th className="px-4 py-3">Verified outcome</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">Time</th>
                <th className="px-5 py-3 text-right whitespace-nowrap">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {report.results.map((r) => (
                <tr key={r.id} className="hover:bg-[#F8FAFC]">
                  <td className="px-5 py-3 font-medium text-[#0F172A] min-w-[200px]">
                    {r.name}
                  </td>
                  <td className="px-4 py-3 text-xs text-[#64748B] whitespace-nowrap">
                    {r.category}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-[#334155] max-w-[260px] truncate">
                    {r.commands.join(' → ')}
                  </td>
                  <td className="px-4 py-3 text-xs text-[#475569] min-w-[180px]">
                    {r.detail}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs text-[#0F172A] whitespace-nowrap tabular-nums">
                    {r.elapsedUs} µs
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    {r.passed ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#15803D]">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Pass</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B91C1C]">
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Fail</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-[#64748B] leading-relaxed">
        Measurement note: These timings are real wall-clock measurements inside your browser on the built-in structured desktop graph. Cloud vision benchmarks like OSWorld 2.1 operate over arbitrary third-party OS pixels (~2 minutes on Fastest tier), which is a harder open-world perception problem; this shows why local structured execution is dramatically faster inside supported workflows.
      </p>
    </div>
  );
};
