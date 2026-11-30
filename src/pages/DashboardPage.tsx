import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  ClipboardCheck,
  ArrowLeftRight,
  ShoppingCart,
  Plus,
  RefreshCw,
  Truck,
  Package,
  CheckCircle2,
  ListChecks,
  Check,
  type IconType,
} from '../components/icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatNumber } from '../lib/format.ts';
import {
  LoadingSkeleton,
  StatusLabel,
  FeedbackBanner,
  EmptyState,
  ProgressRing,
} from '../components/UiPrimitives.tsx';

interface ShortageRow {
  projectId: number;
  projectName: string;
  materialId: number;
  materialName: string;
  unit: string;
  availableStock: number;
  incomingStock: number;
  remainingRequirement: number;
  recommendedPurchaseQty: number;
  pendingRequestQty?: number;
  recommendedOrderDate: string | null;
  requiredArrivalDate?: string | null;
  preferredSupplierId?: number | null;
  reason?: string;
  calculationBreakdown?: unknown;
}

interface DashboardData {
  kpis: {
    totalProjects: number;
    activeProjects: number;
    delayedProjects: number;
    approachingDeadline: number;
    lowStockItems: number;
    criticalShortages: number;
    pendingPurchaseOrders: number;
    overdueDeliveries: number;
    pendingApprovals: number;
  };
  projects: Array<{
    id: number;
    projectCode: string;
    name: string;
    clientName: string;
    status: string;
    plannedCompletionDate: string;
  }>;
  criticalShortages: ShortageRow[];
  upcomingMilestones: Array<{
    id: number;
    name: string;
    projectName: string;
    projectId: number;
    plannedEndDate: string;
  }>;
  charts: {
    projectProgress: Array<{ name: string; progressPct: number }>;
    materialDemand: Array<{
      material: string;
      fullName: string;
      available: number;
      incoming: number;
      required: number;
      unit: string;
    }>;
  };
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

const asDate = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
const shortDate = (iso: string | null | undefined) =>
  iso ? asDate(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';

export const DashboardPage: React.FC = () => {
  const { apiFetch, user, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [banner, setBanner] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [showAll, setShowAll] = useState(false);

  const { data, isLoading, error } = useQuery<DashboardData>({
    queryKey: ['dashboard'],
    queryFn: () => apiFetch<DashboardData>('/api/dashboard'),
  });

  const scanMutation = useMutation({
    mutationFn: () => apiFetch<{ generatedAlerts: number }>('/api/notifications/scan', { method: 'POST' }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setBanner({
        type: 'success',
        msg: res.generatedAlerts > 0 ? `${res.generatedAlerts} new alert${res.generatedAlerts === 1 ? '' : 's'}` : 'All up to date',
      });
    },
    onError: () => setBanner({ type: 'error', msg: 'Could not refresh. Try again.' }),
  });

  // One tap turns a predicted shortage into a purchase request for a manager to approve
  const requestMutation = useMutation({
    mutationFn: (s: ShortageRow) =>
      apiFetch('/api/procurement/requisitions', {
        method: 'POST',
        body: JSON.stringify({
          projectId: s.projectId,
          materialId: s.materialId,
          supplierId: s.preferredSupplierId ?? null,
          recommendedQty: s.recommendedPurchaseQty,
          recommendedOrderDate: s.recommendedOrderDate || new Date().toISOString().slice(0, 10),
          requiredArrivalDate:
            s.requiredArrivalDate || new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
          reason: s.reason || 'Predicted shortage from the work schedule',
          source: 'MRP_ENGINE',
          calculationBreakdown: s.calculationBreakdown,
        }),
      }),
    onSuccess: (_res, s) => {
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['procurement'] });
      qc.invalidateQueries({ queryKey: ['mrp'] });
      setBanner({ type: 'success', msg: `${s.materialName} requested. Waiting for approval.` });
    },
    onError: (err) =>
      setBanner({ type: 'error', msg: err instanceof Error ? err.message : 'Could not create the request.' }),
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (error || !data) {
    return <FeedbackBanner type="error" message="Home could not load. Refresh to try again." />;
  }

  const { kpis } = data;
  const firstName = (user?.fullName || '').split(/\s+/)[0];
  const progressByCode = new Map(data.charts.projectProgress.map((p) => [p.name, p.progressPct]));
  const liveProjects = data.projects.filter((p) => !['COMPLETED', 'ARCHIVED'].includes(p.status));
  const overall =
    liveProjects.length > 0
      ? Math.round(liveProjects.reduce((s, p) => s + (progressByCode.get(p.projectCode) ?? 0), 0) / liveProjects.length)
      : 0;

  const toRequest = data.criticalShortages.filter((s) => (s.pendingRequestQty ?? 0) === 0);
  const shownShortages = showAll ? toRequest : toRequest.slice(0, 4);
  const canRequest = can('procurement:request');
  const canBuy = can('procurement:read') || canRequest;

  const quick = [
    can('site:update') && { label: 'Site update', icon: ClipboardCheck, to: '/site' },
    can('inventory:transact') && { label: 'Stock', icon: ArrowLeftRight, to: '/materials?action=move' },
    canBuy && { label: 'Buy', icon: ShoppingCart, to: '/buying?tab=to-buy' },
    can('projects:write') && { label: 'Project', icon: Plus, to: '/projects?new=1' },
  ].filter(Boolean) as Array<{ label: string; icon: IconType; to: string }>;

  const tiles = [
    canBuy && { n: kpis.criticalShortages, label: 'Running short', icon: ShoppingCart, to: '/buying?tab=to-buy', bad: true },
    canBuy && { n: kpis.overdueDeliveries, label: 'Late deliveries', icon: Truck, to: '/buying?tab=orders', bad: true },
    canBuy && { n: kpis.pendingApprovals, label: 'To approve', icon: ListChecks, to: '/buying?tab=requests', bad: false },
    can('inventory:read') && { n: kpis.lowStockItems, label: 'Low stock', icon: Package, to: '/materials', bad: false },
  ].filter(Boolean) as Array<{ n: number; label: string; icon: IconType; to: string; bad: boolean }>;

  const bars = data.charts.materialDemand.slice(0, 6);
  const barMax = Math.max(1, ...bars.map((b) => Math.max(b.required, b.available + b.incoming)));

  return (
    <div className="space-y-5 lg:space-y-6">
      {/* Greeting + round shortcuts */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm text-ink-500">
              {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
            </p>
            <h1 className="mt-1 text-[32px] lg:text-[40px] leading-[1.1] font-semibold text-brand-900">
              {greeting()}
              {firstName ? `, ${firstName}` : ''}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => scanMutation.mutate()}
            disabled={scanMutation.isPending}
            className="lg:hidden w-11 h-11 flex items-center justify-center rounded-full bg-white shadow-card shrink-0"
            aria-label="Refresh"
          >
            <RefreshCw className={`w-5 h-5 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex items-start justify-between lg:justify-end gap-2 lg:gap-5">
          {quick.map((a) => (
            <Link key={a.to} to={a.to} className="group flex flex-col items-center gap-2 w-[72px]">
              <span className="w-14 h-14 rounded-full bg-white shadow-card flex items-center justify-center text-brand-900 group-hover:bg-brand-900 group-hover:text-white transition-colors">
                <a.icon className="w-6 h-6" />
              </span>
              <span className="text-xs font-medium text-ink-600">{a.label}</span>
            </Link>
          ))}
          <button
            type="button"
            onClick={() => scanMutation.mutate()}
            disabled={scanMutation.isPending}
            className="hidden lg:flex group flex-col items-center gap-2 w-[72px]"
          >
            <span className="w-14 h-14 rounded-full bg-white shadow-card flex items-center justify-center text-brand-900 group-hover:bg-brand-900 group-hover:text-white transition-colors">
              <RefreshCw className={`w-6 h-6 ${scanMutation.isPending ? 'animate-spin' : ''}`} />
            </span>
            <span className="text-xs font-medium text-ink-600">Refresh</span>
          </button>
        </div>
      </div>

      {banner && <FeedbackBanner type={banner.type} message={banner.msg} onDismiss={() => setBanner(null)} />}

      {/* Overall progress + four numbers */}
      <div className="grid grid-cols-2 lg:grid-cols-12 gap-3 lg:gap-5">
        <Link
          to="/projects"
          className="col-span-2 lg:col-span-4 relative overflow-hidden rounded-3xl p-5 lg:p-6 text-white bg-gradient-to-br from-brand-500 via-brand-600 to-brand-700 shadow-card flex items-center justify-between gap-4 min-h-[148px]"
        >
          <div className="flex flex-col justify-between self-stretch">
            <p className="text-sm font-medium text-white/80">All projects</p>
            <div>
              <p className="text-[44px] leading-none font-semibold tabular-nums">
                {overall}
                <span className="text-2xl">%</span>
              </p>
              <p className="mt-2 text-[13px] text-white/80">
                {kpis.activeProjects} active
                {kpis.delayedProjects > 0 && (
                  <>
                    {' · '}
                    <span className="text-white font-semibold">{kpis.delayedProjects} late</span>
                  </>
                )}
              </p>
            </div>
          </div>
          <ProgressRing value={overall} size={104} stroke={10} tone="light" label="Work done across projects">
            <ArrowUpRight className="w-6 h-6 text-white" />
          </ProgressRing>
        </Link>

        {tiles.map((t) => {
          const alert = t.n > 0 && t.bad;
          return (
            <Link
              key={t.label}
              to={t.to}
              className="card lg:col-span-2 p-4 lg:p-5 flex flex-col justify-between min-h-[124px] lg:min-h-[148px] hover:shadow-float transition-shadow"
            >
              <span
                className={`w-10 h-10 rounded-full flex items-center justify-center ${
                  alert ? 'bg-rose-50 text-rose-600' : 'bg-brand-50 text-brand-900'
                }`}
              >
                <t.icon className="w-5 h-5" />
              </span>
              <div>
                <p className={`text-[34px] leading-none font-semibold tabular-nums ${alert ? 'text-rose-600' : 'text-brand-900'}`}>
                  {t.n}
                </p>
                <p className="mt-1.5 text-[13px] text-ink-500">{t.label}</p>
              </div>
            </Link>
          );
        })}
      </div>

      {/* To order + stock chart */}
      {canBuy && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:gap-5">
          <section className="card lg:col-span-7 p-2" aria-labelledby="order-heading">
            <div className="flex items-center justify-between px-4 pt-3 pb-2">
              <h2 id="order-heading" className="text-lg font-semibold text-brand-900">
                Order now
              </h2>
              {toRequest.length > 0 && (
                <span className="px-2.5 h-6 inline-flex items-center rounded-full bg-rose-50 text-rose-700 text-xs font-semibold tabular-nums">
                  {toRequest.length}
                </span>
              )}
            </div>

            {toRequest.length === 0 ? (
              <div className="flex items-center gap-3 px-4 py-6">
                <CheckCircle2 weight="fill" className="w-7 h-7 text-emerald-500" />
                <p className="text-[15px] font-medium text-brand-900">Nothing to order</p>
              </div>
            ) : (
              <ul>
                {shownShortages.map((s) => {
                  const saving = requestMutation.isPending && requestMutation.variables === s;
                  return (
                    <li
                      key={`${s.projectId}-${s.materialId}`}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-2xl hover:bg-brand-25"
                    >
                      <span className="w-11 h-11 rounded-full bg-brand-50 text-brand-900 flex items-center justify-center shrink-0">
                        <Package className="w-5 h-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-semibold text-brand-900 truncate">{s.materialName}</p>
                        <p className="text-[13px] text-ink-500 truncate">
                          {formatNumber(s.recommendedPurchaseQty)} {s.unit}
                          {s.recommendedOrderDate && ` · by ${shortDate(s.recommendedOrderDate)}`} · {s.projectName}
                        </p>
                      </div>
                      {canRequest ? (
                        <button
                          type="button"
                          onClick={() => requestMutation.mutate(s)}
                          disabled={requestMutation.isPending}
                          className="px-4 h-9 rounded-full bg-brand-900 hover:bg-brand-800 text-white text-[13px] font-semibold disabled:opacity-50 shrink-0"
                        >
                          {saving ? '…' : 'Request'}
                        </button>
                      ) : (
                        <Link
                          to={`/projects/${s.projectId}?tab=materials`}
                          className="w-9 h-9 rounded-full bg-brand-50 flex items-center justify-center shrink-0"
                          aria-label={`Open ${s.materialName}`}
                        >
                          <ArrowUpRight className="w-4 h-4" />
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {toRequest.length > 4 && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                aria-expanded={showAll}
                className="w-full h-11 mt-1 rounded-2xl text-[13px] font-semibold text-ink-600 hover:bg-brand-25"
              >
                {showAll ? 'Show less' : `${toRequest.length - 4} more`}
              </button>
            )}

            {kpis.pendingApprovals > 0 && (
              <Link
                to="/buying?tab=requests"
                className="mt-1 flex items-center gap-3 px-3 h-14 rounded-2xl bg-amber-50 text-amber-900"
              >
                <span className="w-9 h-9 rounded-full bg-white flex items-center justify-center shrink-0">
                  <Check weight="bold" className="w-4 h-4" />
                </span>
                <span className="flex-1 text-sm font-semibold">
                  {kpis.pendingApprovals} waiting for approval
                </span>
                <ArrowUpRight className="w-4 h-4 mr-1" />
              </Link>
            )}
          </section>

          <section className="card lg:col-span-5 p-5 lg:p-6 flex flex-col" aria-labelledby="stock-heading">
            <div className="flex items-center justify-between gap-3">
              <h2 id="stock-heading" className="text-lg font-semibold text-brand-900">
                Stock vs need
              </h2>
              <div className="flex items-center gap-3 text-xs text-ink-500">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-brand-900" />
                  Have
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-brand-400" />
                  Coming
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-brand-150" />
                  Need
                </span>
              </div>
            </div>

            {bars.length === 0 ? (
              <p className="flex-1 flex items-center justify-center text-sm text-ink-500 py-10">No data yet</p>
            ) : (
              <div className="mt-6 flex-1 flex items-end gap-3 lg:gap-4 min-h-[190px]">
                {bars.map((b) => {
                  const h = (v: number) => `${Math.max(0, Math.min(100, (v / barMax) * 100))}%`;
                  return (
                    <div
                      key={b.material}
                      className="flex-1 min-w-0 h-full flex flex-col items-center gap-2"
                      title={`${b.fullName}: have ${formatNumber(b.available)}, coming ${formatNumber(b.incoming)}, need ${formatNumber(b.required)} ${b.unit}`}
                    >
                      <div className="relative flex-1 w-full max-w-[44px]">
                        {/* need */}
                        <div className="absolute bottom-0 inset-x-0 rounded-xl bg-brand-100" style={{ height: h(b.required) }} />
                        {/* have + coming, stacked */}
                        <div
                          className="absolute bottom-0 inset-x-0 flex flex-col-reverse gap-0.5"
                          style={{ height: h(b.available + b.incoming) }}
                        >
                          <div className="rounded-xl bg-brand-900" style={{ flex: b.available || 0.0001 }} />
                          {b.incoming > 0 && <div className="rounded-xl bg-brand-400" style={{ flex: b.incoming }} />}
                        </div>
                      </div>
                      <span className="w-full text-center text-[11px] text-ink-500 truncate">
                        {b.fullName.split(/[\s(]/)[0]}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Projects */}
      <section aria-labelledby="projects-heading">
        <div className="flex items-center justify-between mb-3 px-1">
          <h2 id="projects-heading" className="text-lg font-semibold text-brand-900">
            Projects
          </h2>
          <Link to="/projects" className="text-[13px] font-semibold text-ink-600 hover:text-brand-900 flex items-center gap-1">
            All
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {liveProjects.length === 0 ? (
          <EmptyState
            title="No projects yet"
            actionLabel={can('projects:write') ? 'New project' : undefined}
            onAction={can('projects:write') ? () => navigate('/projects?new=1') : undefined}
          />
        ) : (
          <div className="flex lg:grid lg:grid-cols-3 gap-3 lg:gap-5 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0 snap-x">
            {liveProjects.map((p) => {
              const pct = progressByCode.get(p.projectCode) ?? 0;
              const late = p.status === 'DELAYED';
              return (
                <Link
                  key={p.id}
                  to={`/projects/${p.id}`}
                  className="card snap-start shrink-0 w-[78%] sm:w-[46%] lg:w-auto p-5 flex flex-col gap-5 hover:shadow-float transition-shadow"
                >
                  <div className="flex items-start justify-between gap-3">
                    <StatusLabel status={p.status} />
                    <ProgressRing value={pct} size={52} stroke={5} tone={late ? 'bad' : 'accent'} label={`${p.name} work done`}>
                      <span className="text-xs font-semibold tabular-nums">{pct}%</span>
                    </ProgressRing>
                  </div>
                  <div>
                    <p className="text-[17px] font-semibold text-brand-900 leading-snug line-clamp-2">{p.name}</p>
                    <p className="mt-1 text-[13px] text-ink-500">Finish {shortDate(p.plannedCompletionDate)}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* Coming up */}
      {data.upcomingMilestones.length > 0 && (
        <section aria-labelledby="upcoming-heading">
          <h2 id="upcoming-heading" className="text-lg font-semibold text-brand-900 mb-3 px-1">
            Coming up
          </h2>
          <div className="flex gap-3 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
            {data.upcomingMilestones.slice(0, 6).map((m) => {
              const d = asDate(m.plannedEndDate);
              const overdue = d.getTime() < new Date().setHours(0, 0, 0, 0);
              return (
                <Link
                  key={m.id}
                  to={`/projects/${m.projectId}?tab=plan`}
                  className="card shrink-0 w-64 p-3 flex items-center gap-3 hover:shadow-float transition-shadow"
                >
                  <span
                    className={`w-14 h-14 rounded-2xl flex flex-col items-center justify-center shrink-0 ${
                      overdue ? 'bg-rose-50 text-rose-700' : 'bg-tint-50 text-brand-700'
                    }`}
                  >
                    <span className="text-xl leading-none font-semibold tabular-nums">{d.getDate()}</span>
                    <span className="text-[11px] font-medium uppercase">
                      {d.toLocaleDateString('en-IN', { month: 'short' })}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-brand-900 line-clamp-2 leading-snug">{m.name}</span>
                    <span className="block text-xs text-ink-500 truncate mt-0.5">{m.projectName}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
