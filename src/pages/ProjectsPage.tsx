import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, MapPin, ArrowRight } from '../components/icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatCurrency, formatDate, formatMoneyShort } from '../lib/format.ts';
import {
  Modal,
  StatusLabel,
  LoadingSkeleton,
  EmptyState,
  FeedbackBanner,
  SelectDropdown,
  ProgressRing,
} from '../components/UiPrimitives.tsx';

interface ProjectRow {
  id: number;
  projectCode: string;
  name: string;
  clientName: string;
  buildingType: string;
  buildingAreaSqft: number;
  numFloors: number;
  budget: number;
  actualSpend: number;
  managerName: string | null;
  siteAddress: string;
  latitude: number | null;
  longitude: number | null;
  startDate: string;
  plannedCompletionDate: string;
  workOrderRef: string | null;
  status: string;
  isDemo: boolean;
  progressPct: number;
  taskCount: number;
  delayedTaskCount: number;
}

const STATUS_FILTERS = ['ALL', 'ACTIVE', 'DELAYED', 'PLANNING', 'ON_HOLD', 'COMPLETED'];

const BUILDING_TYPE_OPTIONS = [
  { value: 'Commercial High-Rise', label: 'Commercial High-Rise' },
  { value: 'Residential Multi-Family', label: 'Residential Multi-Family' },
  { value: 'Industrial & Logistics', label: 'Industrial & Logistics' },
  { value: 'Institutional / Hospital', label: 'Institutional / Hospital' },
  { value: 'Villa / Mixed-Use', label: 'Villa / Mixed-Use' },
];

const INITIAL_STATUS_OPTIONS = [
  { value: 'DRAFT', label: 'Draft' },
  { value: 'PLANNING', label: 'Planning' },
  { value: 'AWAITING_APPROVAL', label: 'Awaiting approval' },
  { value: 'READY_TO_START', label: 'Ready to start' },
  { value: 'ACTIVE', label: 'Active' },
];

export const ProjectsPage: React.FC = () => {
  const { apiFetch, can } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const [form, setForm] = useState({
    name: '',
    clientName: '',
    clientContact: '',
    description: '',
    buildingType: 'Commercial High-Rise',
    buildingAreaSqft: '45000',
    numFloors: '6',
    budget: '25000000',
    managerName: '',
    assignedEngineers: '',
    assignedSupervisors: '',
    siteAddress: '',
    latitude: '13.0827',
    longitude: '80.2707',
    startDate: new Date().toISOString().slice(0, 10),
    plannedCompletionDate: new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
    workOrderRef: '',
    status: 'PLANNING',
  });

  useEffect(() => {
    if (searchParams.get('new') === '1' && can('projects:write')) {
      setModalOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, can, setSearchParams]);

  const { data: projects = [], isLoading, error } = useQuery<ProjectRow[]>({
    queryKey: ['projects'],
    queryFn: () => apiFetch<ProjectRow[]>('/api/projects'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<ProjectRow>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(form),
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setModalOpen(false);
      setFeedback({
        type: 'success',
        msg: `${created.name} created. It has its own site store for materials.`,
      });
    },
    onError: (err) =>
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'The project could not be created.' }),
  });

  const filtered = projects.filter((p) => {
    if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.projectCode.toLowerCase().includes(q) ||
      p.clientName.toLowerCase().includes(q) ||
      p.siteAddress.toLowerCase().includes(q)
    );
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (error) {
    return (
      <FeedbackBanner
        type="error"
        message={error instanceof Error ? error.message : 'Projects could not be loaded.'}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-brand-900">Projects</h1>
        </div>
        {can('projects:write') && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full shadow-xs whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New project</span>
          </button>
        )}
      </div>

      {feedback && (
        <FeedbackBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
      )}

      {/* Search & Segmented Status Filter */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-ink-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, client or address"
            className="w-full pl-9 pr-3 py-2.5 text-xs bg-white border border-brand-200 rounded-xl text-brand-900 placeholder:text-ink-400"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-brand-100 rounded-full overflow-x-auto">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-brand-900 text-white'
                  : 'text-ink-700 hover:text-brand-900'
              }`}
            >
              {st === 'ALL'
                ? 'All projects'
                : st.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No projects found"
                    actionLabel={can('projects:write') ? 'New project' : undefined}
          onAction={() => setModalOpen(true)}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 lg:gap-5">
          {filtered.map((p) => {
            const spendPct = p.budget > 0 ? Math.round((p.actualSpend / p.budget) * 100) : 0;
            const late = p.status === 'DELAYED';
            return (
              <Link
                key={p.id}
                to={`/projects/${p.id}`}
                className="card p-5 flex flex-col gap-5 hover:shadow-float transition-shadow"
              >
                <div className="flex items-start justify-between gap-3">
                  <StatusLabel status={p.status} />
                  <ProgressRing value={p.progressPct} size={56} stroke={6} tone={late ? 'bad' : 'accent'} label={`${p.name} work done`}>
                    <span className="text-[13px] font-semibold tabular-nums">{p.progressPct}%</span>
                  </ProgressRing>
                </div>
                <div className="min-w-0">
                  <p className="text-lg font-semibold text-brand-900 leading-snug line-clamp-2">{p.name}</p>
                  <p className="mt-1 text-[13px] text-ink-500 truncate">{p.clientName}</p>
                  <p className="mt-2 flex items-center gap-1.5 text-[13px] text-ink-500">
                    <MapPin className="w-4 h-4 shrink-0" />
                    <span className="truncate">{p.siteAddress}</span>
                  </p>
                </div>
                <div className="mt-auto">
                  <div className="flex items-baseline justify-between text-[13px]">
                    <span className="font-semibold text-brand-900 tabular-nums">{formatMoneyShort(p.actualSpend)}</span>
                    <span className="text-ink-500 tabular-nums">of {formatMoneyShort(p.budget)}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 bg-brand-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${spendPct > 100 ? 'bg-rose-500' : 'bg-brand-900'}`}
                      style={{ width: `${Math.min(100, spendPct)}%` }}
                    />
                  </div>
                  <div className="mt-4 pt-4 border-t border-brand-100 flex items-center justify-between text-[13px]">
                    <span className="text-ink-500">
                      Finish <span className={`font-semibold ${late ? 'text-rose-600' : 'text-brand-900'}`}>{formatDate(p.plannedCompletionDate)}</span>
                    </span>
                    <span className="w-8 h-8 rounded-full bg-brand-50 flex items-center justify-center text-brand-900">
                      <ArrowRight className="w-4 h-4" />
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {/* Create New Project Modal */}
      <Modal
        open={modalOpen}
        title="New project"
        subtitle="Only the starred fields are needed now. You can fill in the rest later."
        onClose={() => setModalOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Project name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. Horizon Commercial Plaza"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Client name *</label>
              <input
                required
                value={form.clientName}
                onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                placeholder="e.g. Horizon Developers Pvt Ltd"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Client contact</label>
              <input
                value={form.clientContact}
                onChange={(e) => setForm({ ...form, clientContact: e.target.value })}
                placeholder="Name · Phone"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Type of building</label>
              <SelectDropdown
                value={form.buildingType}
                onChange={(val) => setForm({ ...form, buildingType: val })}
                options={BUILDING_TYPE_OPTIONS}
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Built-up area (sq.ft)</label>
              <input
                type="number"
                value={form.buildingAreaSqft}
                onChange={(e) => setForm({ ...form, buildingAreaSqft: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Floors</label>
              <input
                type="number"
                min={1}
                value={form.numFloors}
                onChange={(e) => setForm({ ...form, numFloors: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Budget</label>
              <input
                type="number"
                value={form.budget}
                onChange={(e) => setForm({ ...form, budget: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Work order no.</label>
              <input
                value={form.workOrderRef}
                onChange={(e) => setForm({ ...form, workOrderRef: e.target.value })}
                placeholder="WO-2026-..."
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Start date *</label>
              <input
                type="date"
                required
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Finish by *</label>
              <input
                type="date"
                required
                value={form.plannedCompletionDate}
                onChange={(e) => setForm({ ...form, plannedCompletionDate: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Site address *</label>
              <input
                required
                value={form.siteAddress}
                onChange={(e) => setForm({ ...form, siteAddress: e.target.value })}
                placeholder="Street, area, city"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Map latitude</label>
              <input
                type="number"
                step="0.0001"
                value={form.latitude}
                onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Map longitude</label>
              <input
                type="number"
                step="0.0001"
                value={form.longitude}
                onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Project manager</label>
              <input
                value={form.managerName}
                onChange={(e) => setForm({ ...form, managerName: e.target.value })}
                placeholder="Name"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Status</label>
              <SelectDropdown
                value={form.status}
                onChange={(val) => setForm({ ...form, status: val })}
                options={INITIAL_STATUS_OPTIONS}
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-brand-800 mb-1">Description</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-brand-100">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-ink-700 border border-brand-200 rounded-xl hover:bg-brand-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
            >
              {createMutation.isPending ? 'Creating…' : 'Create project'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
