import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Check, Download, Printer } from '../components/icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatCurrency, formatNumber, formatDate, exportRowsToCsv } from '../lib/format.ts';
import { StatusLabel, LoadingSkeleton, FeedbackBanner, EmptyState } from '../components/UiPrimitives.tsx';
import { fileSlug } from '../lib/brand.ts';

export const AlertsReportsPage: React.FC<{ section: 'alerts' | 'reports' }> = ({ section }) => {
  const { apiFetch, can, company } = useAuth();
  const qc = useQueryClient();
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: alerts = [], isLoading: loadingAlerts } = useQuery<any[]>({
    queryKey: ['notifications'],
    queryFn: () => apiFetch('/api/notifications'),
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: report, isLoading: loadingReports } = useQuery<any>({
    queryKey: ['reports-summary'],
    queryFn: () => apiFetch('/api/reports/summary'),
    enabled: section === 'reports' && can('reports:export'),
  });

  const scanMutation = useMutation({
    mutationFn: () => apiFetch<{ generatedAlerts: number }>('/api/notifications/scan', { method: 'POST' }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setFeedback({ type: 'success', msg: res.generatedAlerts > 0 ? `Check complete: ${res.generatedAlerts} new alert(s).` : 'Check complete: nothing new.' });
    },
  });

  const ackMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/notifications/${id}/acknowledge`, { method: 'PATCH' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  if (loadingAlerts) return <LoadingSkeleton rows={6} />;

  const filteredAlerts = alerts.filter((a) => priorityFilter === 'ALL' || a.priority === priorityFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-brand-900">
            {section === 'alerts' ? 'Alerts' : 'Reports'}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => scanMutation.mutate()}
            disabled={scanMutation.isPending}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-brand-800 bg-white border border-brand-200 hover:bg-brand-100 rounded-full"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-brand-600 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
            <span>Check now</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / PDF</span>
          </button>
        </div>
      </div>

      {feedback && (
        <FeedbackBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
      )}

      {section === 'alerts' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs">
            {(['ALL', 'CRITICAL', 'WARNING', 'INFO'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriorityFilter(p)}
                className={`px-3.5 py-1.5 rounded-xl font-semibold border transition-colors ${
                  priorityFilter === p
                    ? 'bg-brand-800 text-white border-brand-800'
                    : 'bg-white text-ink-700 border-brand-200 hover:bg-brand-100'
                }`}
              >
                {{ ALL: 'All', CRITICAL: 'Urgent', WARNING: 'Warning', INFO: 'Info' }[p]}
              </button>
            ))}
          </div>

          {filteredAlerts.length === 0 && (
            <EmptyState title="No alerts" description="Nothing needs your attention here right now." />
          )}
          <div className="card divide-y divide-brand-50 overflow-hidden">
            {filteredAlerts.map((a) => (
              <div
                key={a.id}
                className={`px-5 py-4 flex items-start justify-between gap-4 ${a.acknowledged ? 'opacity-60' : ''}`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <StatusLabel status={a.priority} />
                    <span className="text-brand-200">·</span>
                    <span className="text-ink-500">{formatDate(a.createdAt)}</span>
                  </div>
                  <p className="text-sm font-semibold text-brand-900">{a.title}</p>
                  <p className="text-xs text-ink-600 leading-relaxed">{a.message}</p>
                </div>
                {!a.acknowledged ? (
                  <button
                    type="button"
                    onClick={() => ackMutation.mutate(a.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-brand-800 bg-brand-100 hover:bg-brand-600 hover:text-white rounded-xl transition-colors shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Mark seen</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-ink-500 shrink-0">Seen</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {section === 'reports' && !can('reports:export') && (
        <FeedbackBanner type="info" message="Your role cannot open reports. Ask your admin if you need this." />
      )}

      {section === 'reports' &&
        can('reports:export') &&
        (loadingReports || !report ? (
          <LoadingSkeleton rows={6} />
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="card p-4">
                <p className="text-xs text-ink-500">Total contract value</p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-brand-900">
                  {formatCurrency(report.companySummary.totalContractValue)}
                </p>
              </div>
              <div className="card p-4">
                <p className="text-xs text-ink-500">Work completed (value)</p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-700">
                  {formatCurrency(report.companySummary.completedContractValue)}
                </p>
              </div>
              <div className="card p-4">
                <p className="text-xs text-ink-500">Value of stock</p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-brand-900">
                  {formatCurrency(report.companySummary.inventoryValuation)}
                </p>
              </div>
              <div className="card p-4">
                <p className="text-xs text-ink-500">Total ordered</p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-brand-600">
                  {formatCurrency(report.companySummary.totalProcurementValue)}
                </p>
              </div>
            </div>

            <div className="card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-brand-100 bg-brand-50 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-brand-900">Cost by project</h2>
                <button
                  type="button"
                  onClick={() => exportRowsToCsv(`${fileSlug(company?.name)}_project_costs.csv`, report.projectPerformance)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-800"
                >
                  <Download className="w-3.5 h-3.5" /> Export Excel/CSV
                </button>
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-brand-100 text-xs text-ink-500">
                    <th className="py-2.5 px-4">Project</th>
                    <th className="py-2.5 px-3 text-right">Budget</th>
                    <th className="py-2.5 px-3 text-right">Spent</th>
                    <th className="py-2.5 px-3 text-right">Budget left</th>
                    <th className="py-2.5 px-3 text-right">Work done</th>
                    <th className="py-2.5 px-4">Deadline</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-50">
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {report.projectPerformance.map((p: any) => (
                    <tr key={p.projectCode}>
                      <td className="py-3 px-4 font-semibold text-brand-900">
                        <span className=" text-ink-500 mr-1.5">{p.projectCode}</span>
                        {p.name}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums">{formatCurrency(p.budget)}</td>
                      <td className="py-3 px-3 text-right tabular-nums">{formatCurrency(p.actualSpend)}</td>
                      <td className="py-3 px-3 text-right tabular-nums font-semibold text-brand-800">
                        {formatCurrency(p.costToComplete)}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums">{p.woCompletionPct}%</td>
                      <td className="py-3 px-4">{formatDate(p.deadline)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-brand-100 bg-brand-50 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-brand-900">Supplier comparison</h2>
                <button
                  type="button"
                  onClick={() => exportRowsToCsv(`${fileSlug(company?.name)}_suppliers.csv`, report.supplierPerformance)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-800"
                >
                  <Download className="w-3.5 h-3.5" /> Export Excel/CSV
                </button>
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-brand-100 text-xs text-ink-500">
                    <th className="py-2.5 px-4">Supplier</th>
                    <th className="py-2.5 px-3 text-right">Delivery time</th>
                    <th className="py-2.5 px-3 text-right">On time</th>
                    <th className="py-2.5 px-3 text-right">Orders</th>
                    <th className="py-2.5 px-4 text-right">Total ordered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-50">
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {report.supplierPerformance.map((s: any) => (
                    <tr key={s.supplierCode}>
                      <td className="py-3 px-4 font-semibold text-brand-900">{s.companyName}</td>
                      <td className="py-3 px-3 text-right">{s.avgLeadTimeDays}d</td>
                      <td className="py-3 px-3 text-right font-semibold text-emerald-700">{s.onTimeRatePct}%</td>
                      <td className="py-3 px-3 text-right">{formatNumber(s.totalOrders, 0)}</td>
                      <td className="py-3 px-4 text-right tabular-nums">{formatCurrency(s.totalOrderValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
    </div>
  );
};
