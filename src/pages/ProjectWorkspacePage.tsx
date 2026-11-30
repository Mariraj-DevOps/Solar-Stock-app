import React, { useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Upload,
  CheckCircle2,
  XCircle,
  Plus,
  ShoppingCart,
  Download,
  Printer,
  MapPin,
  AlertTriangle,
  SquaresFour,
  CalendarBlank,
  Cube,
  Wallet,
  FolderSimple,
  type IconType,
} from '../components/icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatCurrency, formatMoneyShort, formatNumber, formatDate, exportRowsToCsv } from '../lib/format.ts';
import {
  StatusLabel,
  LoadingSkeleton,
  FeedbackBanner,
  Modal,
  SelectDropdown,
  ProgressRing,
} from '../components/UiPrimitives.tsx';
import { BuyPlanList } from '../components/BuyPlanList.tsx';

type TabKey =
  | 'overview'
  | 'documents'
  | 'work-orders'
  | 'boq'
  | 'schedule'
  | 'mrp'
  | 'inventory'
  | 'pos'
  | 'suppliers'
  | 'site-progress'
  | 'workforce'
  | 'expenses'
  | 'reports';

type GroupKey = 'overview' | 'plan' | 'materials' | 'money' | 'files';

// Five tabs. Each one opens on its first section; the others are one tap away.
const GROUPS: Array<{ id: GroupKey; label: string; icon: IconType; sections: Array<{ id: TabKey; label: string }> }> = [
  { id: 'overview', label: 'Overview', icon: SquaresFour, sections: [{ id: 'overview', label: 'Overview' }] },
  {
    id: 'plan',
    label: 'Plan',
    icon: CalendarBlank,
    sections: [
      { id: 'schedule', label: 'Schedule' },
      { id: 'site-progress', label: 'Site updates' },
      { id: 'workforce', label: 'Teams' },
    ],
  },
  {
    id: 'materials',
    label: 'Materials',
    icon: Cube,
    sections: [
      { id: 'mrp', label: 'What to buy' },
      { id: 'inventory', label: 'Stock on site' },
      { id: 'pos', label: 'Orders' },
      { id: 'suppliers', label: 'Suppliers' },
    ],
  },
  {
    id: 'money',
    label: 'Money',
    icon: Wallet,
    sections: [
      { id: 'work-orders', label: 'Work order' },
      { id: 'boq', label: 'BOQ' },
      { id: 'expenses', label: 'Expenses' },
      { id: 'reports', label: 'Reports' },
    ],
  },
  { id: 'files', label: 'Files', icon: FolderSimple, sections: [{ id: 'documents', label: 'Files' }] },
];

function groupOf(section: TabKey) {
  return GROUPS.find((g) => g.sections.some((x) => x.id === section)) ?? GROUPS[0];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ProjectWorkspacePage: React.FC = () => {
  const { id } = useParams();
  const projectId = Number(id);
  const navigate = useNavigate();
  const { apiFetch, can } = useAuth();
  const qc = useQueryClient();

  // The open section lives in the address (?tab=plan) so links and the back button work
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab');
  const tab: TabKey =
    GROUPS.flatMap((g) => g.sections).find((x) => x.id === requested)?.id ??
    GROUPS.find((g) => g.id === requested)?.sections[0].id ??
    'overview';
  const setTab = (next: TabKey) => setSearchParams(next === 'overview' ? {} : { tab: next }, { replace: true });
  const activeGroup = groupOf(tab);
  const [scheduleView, setScheduleView] = useState<'gantt' | 'kanban' | 'milestones'>('gantt');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // Document upload & AI extraction state
  const [docModal, setDocModal] = useState(false);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState('BOQ');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docText, setDocText] = useState('');
  const [docRunAi, setDocRunAi] = useState(true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [inspectDoc, setInspectDoc] = useState<any | null>(null);

  // Inline creation modals
  const [woModal, setWoModal] = useState(false);
  const [woForm, setWoForm] = useState({
    woNumber: '',
    clientName: '',
    scopeOfWork: '',
    contractValue: '',
    startDate: new Date().toISOString().slice(0, 10),
    completionDeadline: new Date(Date.now() + 120 * 86400000).toISOString().slice(0, 10),
    delayPenalties: '0.25% per week capped at 5%',
  });

  const [boqModal, setBoqModal] = useState(false);
  const [boqForm, setBoqForm] = useState({
    itemCode: '',
    category: 'Structural RCC',
    description: '',
    materialId: '',
    unit: 'Bags',
    quantity: '',
    rate: '',
    linkedPhase: 'Structural work',
  });

  const [taskModal, setTaskModal] = useState(false);
  const [taskForm, setTaskForm] = useState({
    phaseName: 'Structural work',
    name: '',
    plannedStartDate: new Date().toISOString().slice(0, 10),
    plannedEndDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    assignedStaff: '',
    requiredWorkforce: '12',
    priority: 'HIGH',
    isCriticalPath: true,
    isMilestone: false,
  });

  const [linkMatModal, setLinkMatModal] = useState(false);
  const [linkMatForm, setLinkMatForm] = useState({
    taskId: '',
    materialId: '',
    plannedQty: '',
    expectedConsumptionDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
  });

  const [progressForm, setProgressForm] = useState({
    taskId: '',
    progressPct: '50',
    workDoneSummary: '',
    issuesReported: '',
    delayHours: '0',
    photoCaption: '',
  });

  const [workforceForm, setWorkforceForm] = useState({
    teamName: '',
    skillCategory: 'Masonry & Plastering',
    contractorName: '',
    supervisorName: '',
    requiredWorkers: '10',
    availableWorkers: '10',
  });

  const [expenseForm, setExpenseForm] = useState({
    category: 'Material & Freight',
    description: '',
    vendorName: '',
    amount: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    invoiceRef: '',
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, isLoading, error } = useQuery<any>({
    queryKey: ['project-workspace', projectId],
    queryFn: () => apiFetch(`/api/projects/${projectId}/workspace`),
    enabled: Number.isFinite(projectId) && projectId > 0,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['project-workspace', projectId] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['mrp'] });
  };

  const uploadDocMutation = useMutation({
    mutationFn: async () => {
      const fd = new FormData();
      fd.append('title', docTitle);
      fd.append('category', docCategory);
      fd.append('runAiExtraction', String(docRunAi));
      if (docText.trim()) fd.append('textContent', docText.trim());
      if (docFile) fd.append('file', docFile);
      return apiFetch(`/api/projects/${projectId}/documents`, { method: 'POST', body: fd });
    },
    onSuccess: (created) => {
      invalidate();
      setDocModal(false);
      setDocTitle('');
      setDocFile(null);
      setDocText('');
      setInspectDoc(created);
      setFeedback({
        type: 'success',
        msg: 'File uploaded. Check what the AI read before approving it.',
      });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Upload failed' }),
  });

  const verifyDocMutation = useMutation({
    mutationFn: (args: { docId: number; status: 'VERIFIED' | 'REJECTED'; importBoqItems?: boolean }) =>
      apiFetch(`/api/documents/${args.docId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ status: args.status, importBoqItems: args.importBoqItems }),
      }),
    onSuccess: (_, vars) => {
      invalidate();
      setInspectDoc(null);
      setFeedback({
        type: 'success',
        msg:
          vars.status === 'VERIFIED'
            ? vars.importBoqItems
              ? 'File approved and its items added to the BOQ.'
              : 'File approved.'
            : 'AI reading rejected.',
      });
    },
  });

  const createWoMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/projects/${projectId}/work-orders`, { method: 'POST', body: JSON.stringify(woForm) }),
    onSuccess: () => {
      invalidate();
      setWoModal(false);
      setFeedback({ type: 'success', msg: 'Work order saved.' });
    },
  });

  const createBoqMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/projects/${projectId}/boq`, {
        method: 'POST',
        body: JSON.stringify({ ...boqForm, materialId: boqForm.materialId || null }),
      }),
    onSuccess: () => {
      invalidate();
      setBoqModal(false);
      setFeedback({ type: 'success', msg: 'BOQ item added. It needs approval.' });
    },
  });

  const approveBoqMutation = useMutation({
    mutationFn: (boqId: number) => apiFetch(`/api/boq/${boqId}/approve`, { method: 'PATCH' }),
    onSuccess: () => invalidate(),
  });

  const createTaskMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/projects/${projectId}/tasks`, { method: 'POST', body: JSON.stringify(taskForm) }),
    onSuccess: () => {
      invalidate();
      setTaskModal(false);
      setFeedback({ type: 'success', msg: 'Task added to the schedule.' });
    },
  });

  const updateTaskMutation = useMutation({
    mutationFn: (args: { taskId: number; status?: string; progressPct?: number; delayReason?: string }) =>
      apiFetch(`/api/tasks/${args.taskId}`, { method: 'PATCH', body: JSON.stringify(args) }),
    onSuccess: () => {
      invalidate();
      setFeedback({ type: 'success', msg: 'Schedule updated. Finish date recalculated.' });
    },
  });

  const linkMatMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/projects/${projectId}/task-materials`, {
        method: 'POST',
        body: JSON.stringify(linkMatForm),
      }),
    onSuccess: () => {
      invalidate();
      setLinkMatModal(false);
      setFeedback({ type: 'success', msg: 'Saved. The buying plan has been updated.' });
    },
  });

  const draftPrMutation = useMutation({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mutationFn: (f: any) =>
      apiFetch('/api/procurement/requisitions', {
        method: 'POST',
        body: JSON.stringify({
          projectId: f.projectId,
          materialId: f.materialId,
          supplierId: f.preferredSupplierId,
          recommendedQty: f.recommendedPurchaseQty,
          recommendedOrderDate: f.recommendedOrderDate || new Date().toISOString().slice(0, 10),
          requiredArrivalDate: f.requiredArrivalDate || new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
          reason: f.reason,
          source: 'MRP_ENGINE',
          calculationBreakdown: f.calculationBreakdown,
        }),
      }),
    onSuccess: () => {
      invalidate();
      setFeedback({ type: 'success', msg: 'Purchase request created. A manager must approve it before ordering.' });
    },
  });

  const logProgressMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/projects/${projectId}/progress`, {
        method: 'POST',
        body: JSON.stringify({
          ...progressForm,
          taskId: progressForm.taskId || null,
        }),
      }),
    onSuccess: () => {
      invalidate();
      setProgressForm({ taskId: '', progressPct: '50', workDoneSummary: '', issuesReported: '', delayHours: '0', photoCaption: '' });
      setFeedback({ type: 'success', msg: 'Site update saved.' });
    },
  });

  const addWorkforceMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/projects/${projectId}/workforce`, {
        method: 'POST',
        body: JSON.stringify(workforceForm),
      }),
    onSuccess: () => {
      invalidate();
      setWorkforceForm({ teamName: '', skillCategory: 'Masonry & Plastering', contractorName: '', supervisorName: '', requiredWorkers: '10', availableWorkers: '10' });
      setFeedback({ type: 'success', msg: 'Team added.' });
    },
  });

  const addExpenseMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/projects/${projectId}/expenses`, {
        method: 'POST',
        body: JSON.stringify(expenseForm),
      }),
    onSuccess: () => {
      invalidate();
      setExpenseForm({ category: 'Material & Freight', description: '', vendorName: '', amount: '', expenseDate: new Date().toISOString().slice(0, 10), invoiceRef: '' });
      setFeedback({ type: 'success', msg: 'Expense saved.' });
    },
  });

  if (isLoading) return <LoadingSkeleton rows={8} />;
  if (error || !data) {
    return (
      <FeedbackBanner
        type="error"
        message={error instanceof Error ? error.message : 'This project could not be loaded.'}
      />
    );
  }

  const { project, scheduleImpact } = data;
  const boqTotal = data.boqItems.reduce((s: number, b: { amount: number }) => s + b.amount, 0);
  const lat = Number(project.latitude ?? 13.0827);
  const lng = Number(project.longitude ?? 80.2707);

  // Compute Gantt bounds
  const taskStarts = data.tasks.map((t: { plannedStartDate: string }) => new Date(t.plannedStartDate).getTime());
  const taskEnds = data.tasks.map((t: { plannedEndDate: string }) => new Date(t.plannedEndDate).getTime());
  const minTs = taskStarts.length ? Math.min(...taskStarts) : Date.now();
  const maxTs = taskEnds.length ? Math.max(...taskEnds) : Date.now() + 30 * 86400000;
  const totalSpan = Math.max(1, maxTs - minTs);

  return (
    <div className="space-y-5">
      {/* Project header */}
      <div className="relative overflow-hidden rounded-[28px] bg-brand-900 text-white p-5 lg:p-7">
        <div
          className="absolute -top-28 -right-16 w-80 h-80 rounded-full opacity-60 blur-3xl pointer-events-none"
          style={{ background: 'radial-gradient(circle, var(--color-brand-500), transparent 70%)' }}
          aria-hidden="true"
        />
        <div className="relative flex items-start justify-between gap-4">
          <button
            type="button"
            onClick={() => navigate('/projects')}
            className="w-10 h-10 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors"
            aria-label="All projects"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <StatusLabel status={project.status} />
        </div>
        <div className="relative mt-6 flex items-end justify-between gap-5">
          <div className="min-w-0">
            <h1 className="text-[28px] lg:text-4xl leading-[1.1] font-semibold">{project.name}</h1>
            <p className="mt-2 text-sm text-white/60 truncate">
              {project.clientName} · {project.numFloors} floors · {formatNumber(project.buildingAreaSqft, 0)} sq.ft
            </p>
            <p className="mt-4 inline-flex items-center gap-2 pl-3 pr-3.5 h-9 rounded-full bg-white/10 text-[13px] whitespace-nowrap">
              <span
                className={`w-2 h-2 rounded-full ${scheduleImpact?.willMeetDeadline ? 'bg-emerald-400' : 'bg-rose-400'}`}
                aria-hidden="true"
              />
              <span className="text-white/70">Finish</span>
              <span className="font-semibold tabular-nums">{formatDate(scheduleImpact?.forecastCompletionDate)}</span>
              {!scheduleImpact?.willMeetDeadline && (
                <span className="text-rose-300 font-medium">· {scheduleImpact?.estimatedSlipDays}d late</span>
              )}
            </p>
          </div>
          <div className="hidden sm:block">
            <ProgressRing value={scheduleImpact?.avgProgress ?? 0} size={92} stroke={9} tone="light" label="Work done">
              <span className="text-xl font-semibold tabular-nums">{scheduleImpact?.avgProgress ?? 0}%</span>
            </ProgressRing>
          </div>
          <div className="sm:hidden">
            <ProgressRing value={scheduleImpact?.avgProgress ?? 0} size={64} stroke={7} tone="light" label="Work done">
              <span className="text-sm font-semibold tabular-nums">{scheduleImpact?.avgProgress ?? 0}%</span>
            </ProgressRing>
          </div>
        </div>
      </div>

      {feedback && (
        <FeedbackBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
      )}

      {/* Five tabs */}
      <div className="overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
        <div
          className="inline-flex items-center gap-1 p-1.5 bg-white rounded-full shadow-card min-w-max"
          role="tablist"
          aria-label="Project sections"
        >
          {GROUPS.map((g) => {
            const active = activeGroup.id === g.id;
            return (
              <button
                key={g.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(g.sections[0].id)}
                className={`flex items-center gap-2 px-4 h-10 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${
                  active ? 'bg-brand-900 text-white' : 'text-ink-600 hover:text-brand-900 hover:bg-brand-50'
                }`}
              >
                <g.icon weight={active ? 'fill' : 'regular'} className="w-[18px] h-[18px]" />
                {g.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sections inside the open tab */}
      {activeGroup.sections.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0">
          {activeGroup.sections.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={tab === x.id}
              onClick={() => setTab(x.id)}
              className={`px-3.5 h-9 text-[13px] font-medium rounded-full whitespace-nowrap transition-colors ${
                tab === x.id ? 'bg-tint-100 text-brand-700' : 'text-ink-600 hover:bg-brand-100'
              }`}
            >
              {x.label}
            </button>
          ))}
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {tab === 'overview' && (() => {
        const spentPct = project.budget > 0 ? Math.round((project.actualSpend / project.budget) * 100) : 0;
        const shortCount = data.forecast.filter((f: { status: string }) => f.status === 'CRITICAL_SHORTAGE').length;
        const delayedCount = scheduleImpact?.delayedTasks?.length ?? 0;
        const people = [
          { label: 'Manager', value: project.managerName },
          { label: 'Engineers', value: project.assignedEngineers },
          { label: 'Supervisors', value: project.assignedSupervisors },
          { label: 'Work order', value: project.workOrderRef },
        ].filter((x) => x.value);
        return (
          <div className="space-y-4 lg:space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-5">
              <button type="button" onClick={() => setTab('expenses')} className="card p-5 text-left col-span-2 lg:col-span-1">
                <p className="text-[13px] text-ink-500">Budget</p>
                <p className="mt-2 text-[28px] leading-none font-semibold tabular-nums text-brand-900">
                  {formatMoneyShort(project.budget)}
                </p>
                <div className="mt-4 h-1.5 bg-brand-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${spentPct > 100 ? 'bg-rose-500' : 'bg-brand-900'}`}
                    style={{ width: `${Math.min(100, spentPct)}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-ink-500">
                  {formatMoneyShort(project.actualSpend)} spent · {spentPct}%
                </p>
              </button>
              <button type="button" onClick={() => setTab('boq')} className="card p-5 text-left flex flex-col justify-between">
                <p className="text-[13px] text-ink-500">Materials (BOQ)</p>
                <div>
                  <p className="text-[28px] leading-none font-semibold tabular-nums text-brand-900">
                    {formatMoneyShort(boqTotal)}
                  </p>
                  <p className="mt-2 text-xs text-ink-500">{data.boqItems.length} items</p>
                </div>
              </button>
              <button type="button" onClick={() => setTab('mrp')} className="card p-5 text-left flex flex-col justify-between">
                <p className="text-[13px] text-ink-500">Running short</p>
                <div>
                  <p className={`text-[28px] leading-none font-semibold tabular-nums ${shortCount > 0 ? 'text-rose-600' : 'text-brand-900'}`}>
                    {shortCount}
                  </p>
                  <p className="mt-2 text-xs text-ink-500">{data.purchaseOrders.length} orders placed</p>
                </div>
              </button>
              <button type="button" onClick={() => setTab('schedule')} className="card p-5 text-left col-span-2 lg:col-span-1 flex flex-col justify-between">
                <p className="text-[13px] text-ink-500">Schedule</p>
                <div>
                  <p
                    className={`text-[28px] leading-none font-semibold ${
                      scheduleImpact?.willMeetDeadline ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {scheduleImpact?.willMeetDeadline ? 'On track' : `${scheduleImpact?.estimatedSlipDays}d late`}
                  </p>
                  <p className="mt-2 text-xs text-ink-500">
                    {delayedCount} delayed task{delayedCount === 1 ? '' : 's'}
                  </p>
                </div>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:gap-5">
              <div className="lg:col-span-5 card p-5 lg:p-6">
                {project.description && <p className="text-[15px] text-brand-900 leading-relaxed">{project.description}</p>}
                <dl className={`grid grid-cols-2 gap-x-4 gap-y-4 ${project.description ? 'mt-5 pt-5 border-t border-brand-100' : ''}`}>
                  {people.map((x) => (
                    <div key={x.label} className="min-w-0">
                      <dt className="text-xs text-ink-500">{x.label}</dt>
                      <dd className="mt-0.5 text-sm font-medium text-brand-900 truncate">{x.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="lg:col-span-7 card overflow-hidden relative min-h-[260px]">
                <iframe
                  title={`Map for ${project.name}`}
                  className="absolute inset-0 w-full h-full border-0"
                  loading="lazy"
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.015}%2C${lat - 0.01}%2C${lng + 0.015}%2C${lat + 0.01}&layer=mapnik&marker=${lat}%2C${lng}`}
                />
                <div className="absolute left-3 right-3 bottom-3 flex items-center gap-2.5 pl-3 pr-4 h-12 bg-white/95 backdrop-blur rounded-full shadow-card">
                  <span className="w-8 h-8 rounded-full bg-brand-900 text-white flex items-center justify-center shrink-0">
                    <MapPin weight="fill" className="w-4 h-4" />
                  </span>
                  <span className="text-[13px] font-medium text-brand-900 truncate">{project.siteAddress}</span>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* TAB 2: DOCUMENTS & AI DOCUMENT EXTRACTION */}
      {tab === 'documents' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-brand-900">
                Drawings, BOQ, work orders and other files
              </h2>
              <p className="text-xs text-ink-500">
                AI can read quantities from a file, but an engineer must check them before they are used.
              </p>
            </div>
            {can('documents:write') && (
              <button
                type="button"
                onClick={() => setDocModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload file</span>
              </button>
            )}
          </div>

          <div className="card overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">File</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">AI reading</th>
                  <th className="py-2.5 px-3">Checked by engineer</th>
                  <th className="py-2.5 px-4 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {data.documents.map((doc: any) => (
                  <tr key={doc.id} className="hover:bg-brand-25">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-brand-900">{doc.title}</p>
                      <p className="text-[11px] text-ink-500">
                        v{doc.version} · {doc.fileName} · Uploaded {formatDate(doc.createdAt)}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-ink-700">{doc.category.replace(/_/g, ' ')}</td>
                    <td className="py-3 px-3">
                      <StatusLabel status={doc.extractionStatus} />
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={doc.verificationStatus} />
                      {doc.verifiedBy && <p className="text-[11px] text-ink-400">by {doc.verifiedBy}</p>}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setInspectDoc(doc)}
                        className="text-brand-600 hover:text-brand-800 font-medium whitespace-nowrap"
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: WORK ORDERS */}
      {tab === 'work-orders' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-brand-900">Work orders</h2>
            {can('wo:write') && (
              <button
                type="button"
                onClick={() => {
                  setWoForm((f) => ({ ...f, clientName: project.clientName }));
                  setWoModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add work order</span>
              </button>
            )}
          </div>
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          {data.workOrders.map((wo: any) => {
            const pct = wo.contractValue > 0 ? Math.round((wo.completedValue / wo.contractValue) * 100) : 0;
            return (
              <div key={wo.id} className="card p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 pb-3">
                  <div>
                    <span className=" font-semibold text-sm text-brand-900">{wo.woNumber}</span>
                    <span className="text-ink-400 mx-2">·</span>
                    <span className="text-ink-600">Rev {wo.revisionNumber} · {wo.clientName}</span>
                  </div>
                  <StatusLabel status={wo.status} />
                </div>
                <p className="text-ink-700 leading-relaxed">{wo.scopeOfWork}</p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-1">
                  <div>
                    <span className="text-ink-500">Contract value</span>
                    <p className=" tabular-nums font-semibold text-brand-900 text-sm mt-0.5">
                      {formatCurrency(wo.contractValue)}
                    </p>
                  </div>
                  <div>
                    <span className="text-ink-500">Done / left</span>
                    <p className=" tabular-nums font-semibold text-emerald-700 mt-0.5">
                      {formatCurrency(wo.completedValue)} ({pct}%)
                    </p>
                    <p className=" text-[11px] text-ink-500">
                      Rem: {formatCurrency(Math.max(0, wo.contractValue - wo.completedValue))}
                    </p>
                  </div>
                  <div>
                    <span className="text-ink-500">Deadline</span>
                    <p className=" tabular-nums font-semibold text-brand-900 mt-0.5">
                      {formatDate(wo.completionDeadline)}
                    </p>
                  </div>
                  <div>
                    <span className="text-ink-500">Late penalty</span>
                    <p className="text-ink-700 mt-0.5">{wo.delayPenalties || 'Standard'}</p>
                  </div>
                </div>
                {Array.isArray(wo.milestones) && wo.milestones.length > 0 && (
                  <div className="pt-3 border-t border-brand-100">
                    <p className="font-semibold text-ink-700 mb-2">Key dates</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                      {wo.milestones.map((m: any, idx: number) => (
                        <div key={idx} className="p-3 bg-brand-25 border border-brand-100 rounded-md">
                          <p className="font-medium text-brand-900">{m.name}</p>
                          <p className="text-[11px] text-ink-500 mt-1">
                            {formatDate(m.targetDate)} · {m.pctWeight}% · {m.completed ? 'Done' : 'Pending'}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 4: BOQ */}
      {tab === 'boq' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-brand-900">
                Bill of Quantities (Total: <span className="">{formatCurrency(boqTotal)}</span>)
              </h2>
              <p className="text-xs text-ink-500">Each item is linked to a material and a stage of work</p>
            </div>
            {can('boq:write') && (
              <button
                type="button"
                onClick={() => setBoqModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add BOQ item</span>
              </button>
            )}
          </div>
          <div className="card overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Item</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">Quantity</th>
                  <th className="py-2.5 px-3 text-right">Rate</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-right">Approved?</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {data.boqItems.map((b: any) => (
                  <tr key={b.id} className="hover:bg-brand-25">
                    <td className="py-3 px-4">
                      <p className=" font-semibold text-brand-900">{b.itemCode}</p>
                      <p className="text-[11px] text-ink-500">{b.category}</p>
                    </td>
                    <td className="py-3 px-3">
                      <p className="text-brand-900">{b.description}</p>
                      <p className="text-[11px] text-ink-500">
                        Phase: {b.linkedPhase || 'General'} {b.materialName ? `· Master: ${b.materialName}` : ''}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums">
                      {formatNumber(b.quantity)} {b.unit}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums">{formatCurrency(b.rate)}</td>
                    <td className="py-3 px-3 text-right tabular-nums font-semibold text-brand-900">
                      {formatCurrency(b.amount)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {b.approvalStatus === 'APPROVED' ? (
                        <StatusLabel status="APPROVED" />
                      ) : can('documents:verify') ? (
                        <button
                          type="button"
                          onClick={() => approveBoqMutation.mutate(b.id)}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded"
                        >
                          Approve
                        </button>
                      ) : (
                        <StatusLabel status={b.approvalStatus} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: CONSTRUCTION SCHEDULING ENGINE (Gantt, Kanban, Milestones, Critical Path) */}
      {tab === 'schedule' && (
        <div className="space-y-4">
          {scheduleImpact && scheduleImpact.delayedTasks.length > 0 && (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  This project is running about {scheduleImpact.estimatedSlipDays} days late. New expected finish: {formatDate(scheduleImpact.forecastCompletionDate)}
                </p>
                <p className="mt-1 text-rose-800">
                  Late tasks: {scheduleImpact.delayedTasks.map((d: { taskCode: string; name: string }) => `${d.taskCode} ${d.name}`).join(', ')}.
                  {scheduleImpact.affectedDependentTasks.length > 0
                    ? ` Tasks waiting on them: ${scheduleImpact.affectedDependentTasks.map((a: { taskCode: string; name: string }) => `${a.taskCode} ${a.name}`).join(', ')}.`
                    : ''}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-brand-100 rounded-full">
              {[
                { id: 'gantt', label: 'Timeline' },
                { id: 'kanban', label: 'By status' },
                { id: 'milestones', label: 'Key dates' },
              ].map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setScheduleView(v.id as typeof scheduleView)}
                  className={`px-3 py-1.5 text-xs font-medium rounded ${
                    scheduleView === v.id ? 'bg-white text-brand-900 shadow-sm' : 'text-ink-600'
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {can('schedule:write') && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setLinkMatForm((f) => ({
                        ...f,
                        taskId: String(data.tasks[0]?.id ?? ''),
                        materialId: String(data.materials[0]?.id ?? ''),
                      }));
                      setLinkMatModal(true);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-ink-700 bg-white border border-brand-100 hover:bg-brand-25 rounded-md"
                  >
                    + Material for a task
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaskModal(true)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add task</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {scheduleView === 'gantt' && (
            <div className="card overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs min-w-[820px]">
                <thead>
                  <tr className="border-b border-brand-100 text-xs text-ink-500">
                    <th className="py-2.5 px-4 w-72">Task</th>
                    <th className="py-2.5 px-3 w-36">Dates</th>
                    <th className="py-2.5 px-3">Timeline</th>
                    <th className="py-2.5 px-3 w-28">Status</th>
                    <th className="py-2.5 px-4 w-36 text-right">Update</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-100">
                  {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                  {data.tasks.map((t: any) => {
                    const startMs = new Date(t.plannedStartDate).getTime();
                    const endMs = new Date(t.plannedEndDate).getTime();
                    const leftPct = Math.max(0, Math.min(92, ((startMs - minTs) / totalSpan) * 100));
                    const widthPct = Math.max(8, Math.min(100 - leftPct, ((endMs - startMs) / totalSpan) * 100));
                    const barColor =
                      t.status === 'DELAYED'
                        ? 'bg-red-600'
                        : t.status === 'COMPLETED'
                          ? 'bg-emerald-600'
                          : t.isCriticalPath
                            ? 'bg-brand-600'
                            : 'bg-slate-600';
                    return (
                      <tr key={t.id} className="hover:bg-brand-25">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-brand-900">
                            <span className=" text-ink-500 mr-1.5">{t.taskCode}</span>
                            {t.name}
                          </p>
                          <p className="text-[11px] text-ink-500">
                            {t.phaseName} · {t.assignedStaff || 'Team'} {t.isCriticalPath ? '· Affects finish date' : ''}
                          </p>
                        </td>
                        <td className="py-3 px-3 tabular-nums text-[11px] text-ink-600">
                          <div>{formatDate(t.plannedStartDate)}</div>
                          <div>→ {formatDate(t.plannedEndDate)}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="relative h-6 bg-brand-100 rounded overflow-hidden">
                            <div
                              className={`absolute top-1 bottom-1 rounded ${barColor} opacity-85 flex items-center px-1.5 text-[10px] text-white`}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            >
                              {t.progressPct}%
                            </div>
                          </div>
                          {t.delayReason && (
                            <p className="text-[11px] text-rose-600 mt-1">Delay: {t.delayReason}</p>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <StatusLabel status={t.status} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          {can('site:update') && (
                            <div className="w-36 ml-auto">
                              <SelectDropdown
                                size="sm"
                                align="right"
                                value={t.status}
                                onChange={(val) =>
                                  updateTaskMutation.mutate({
                                    taskId: t.id,
                                    status: val,
                                    progressPct: val === 'COMPLETED' ? 100 : t.progressPct,
                                    delayReason:
                                      val === 'DELAYED'
                                        ? 'Marked as delayed from the schedule'
                                        : undefined,
                                  })
                                }
                                options={[
                                  { value: 'NOT_STARTED', label: 'Not started' },
                                  { value: 'IN_PROGRESS', label: 'In progress' },
                                  { value: 'DELAYED', label: 'Delayed' },
                                  { value: 'COMPLETED', label: 'Completed' },
                                  { value: 'ON_HOLD', label: 'On hold' },
                                ]}
                                ariaLabel={`Update status for ${t.name}`}
                              />
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {scheduleView === 'kanban' && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {['NOT_STARTED', 'IN_PROGRESS', 'DELAYED', 'COMPLETED'].map((col) => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const items = data.tasks.filter((t: any) => t.status === col);
                return (
                  <div key={col} className="bg-brand-100/70 border border-brand-150 rounded-2xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-ink-700 px-1">
                      <span>{col.replace(/_/g, ' ')}</span>
                      <span className=" text-ink-500">{items.length}</span>
                    </div>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {items.map((t: any) => (
                      <div key={t.id} className="bg-white border border-brand-100 rounded-md p-3 text-xs space-y-1.5">
                        <p className=" text-[11px] text-ink-500">{t.taskCode} · {t.phaseName}</p>
                        <p className="font-semibold text-brand-900">{t.name}</p>
                        <p className="text-[11px] text-ink-600">
                          Due {formatDate(t.plannedEndDate)} · {t.progressPct}%
                        </p>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {scheduleView === 'milestones' && (
            <div className="card divide-y divide-brand-100">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {data.tasks.filter((t: any) => t.isMilestone || t.isCriticalPath).map((t: any) => (
                <div key={t.id} className="px-5 py-3.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold text-brand-900">
                      <span className=" text-ink-500 mr-1.5">{t.taskCode}</span>
                      {t.name}
                    </p>
                    <p className="text-[11px] text-ink-500">
                      {t.phaseName} · Target {formatDate(t.plannedEndDate)}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className=" tabular-nums font-semibold">{t.progressPct}%</span>
                    <StatusLabel status={t.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* What to buy for this project */}
      {tab === 'mrp' && (
        <BuyPlanList
          rows={data.forecast}
          showProject={false}
          canRequest={can('procurement:request')}
          busyKey={
            draftPrMutation.isPending && draftPrMutation.variables
              ? `${draftPrMutation.variables.projectId}-${draftPrMutation.variables.materialId}`
              : null
          }
          onRequest={(row) => draftPrMutation.mutate(row)}
          onOpenRequests={() => navigate('/buying?tab=requests')}
        />
      )}

      {/* TAB 7: INVENTORY */}
      {tab === 'inventory' && (
        <div className="card overflow-hidden">
          <div className="px-5 py-4 border-b border-brand-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-brand-900">Stock on this site</h2>
            <button
              type="button"
              onClick={() => navigate('/materials')}
              className="text-xs font-medium text-brand-600 hover:text-brand-800"
            >
              All stock and history →
            </button>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-brand-100 text-xs text-ink-500">
                <th className="py-2.5 px-4">Material</th>
                <th className="py-2.5 px-3 text-right">On site</th>
                <th className="py-2.5 px-3 text-right">Set aside</th>
                <th className="py-2.5 px-3 text-right">In stock</th>
                <th className="py-2.5 px-3 text-right">On the way</th>
                <th className="py-2.5 px-4 text-right">Minimum level</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {data.stockBalances.map((b: any) => (
                <tr key={b.id}>
                  <td className="py-3 px-4 font-medium text-brand-900">{b.materialName}</td>
                  <td className="py-3 px-3 text-right tabular-nums">{formatNumber(b.physicalQty)} {b.unit}</td>
                  <td className="py-3 px-3 text-right tabular-nums text-ink-500">{formatNumber(b.reservedQty)}</td>
                  <td className="py-3 px-3 text-right tabular-nums font-semibold text-emerald-700">{formatNumber(b.availableQty)} {b.unit}</td>
                  <td className="py-3 px-3 text-right tabular-nums text-brand-600">{formatNumber(b.incomingQty)}</td>
                  <td className="py-3 px-4 text-right tabular-nums text-ink-500">{formatNumber(b.safetyStock)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 8: PURCHASE ORDERS */}
      {tab === 'pos' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-brand-900">Orders for this project</h2>
            <button
              type="button"
              onClick={() => navigate('/buying?tab=requests')}
              className="text-xs font-medium text-brand-600 hover:text-brand-800"
            >
              Approve requests and receive deliveries →
            </button>
          </div>
          <div className="card overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Order no.</th>
                  <th className="py-2.5 px-3">Supplier</th>
                  <th className="py-2.5 px-3">Expected on</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {data.purchaseOrders.map((po: any) => (
                  <tr key={po.id}>
                    <td className="py-3 px-4 font-semibold text-brand-900">{po.poNumber}</td>
                    <td className="py-3 px-3">{po.supplierName}</td>
                    <td className="py-3 px-3">{formatDate(po.expectedDeliveryDate)}</td>
                    <td className="py-3 px-3 text-right tabular-nums">{formatCurrency(po.totalAmount)}</td>
                    <td className="py-3 px-4"><StatusLabel status={po.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 9: SUPPLIERS */}
      {tab === 'suppliers' && (
        <div className="card overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-brand-100 text-xs text-ink-500">
                <th className="py-2.5 px-4">Supplier</th>
                <th className="py-2.5 px-3">Supplies</th>
                <th className="py-2.5 px-3 text-right">Delivery time</th>
                <th className="py-2.5 px-4 text-right">On time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {data.suppliers.map((s: any) => (
                <tr key={s.id}>
                  <td className="py-3 px-4 font-semibold text-brand-900">{s.companyName}</td>
                  <td className="py-3 px-3 text-ink-600">{s.suppliedCategories}</td>
                  <td className="py-3 px-3 text-right">{s.avgLeadTimeDays} days</td>
                  <td className="py-3 px-4 text-right font-semibold text-emerald-700">{s.onTimeRatePct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 10: SITE PROGRESS */}
      {tab === 'site-progress' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {can('site:update') && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                logProgressMutation.mutate();
              }}
              className="lg:col-span-5 card p-5 space-y-3 text-xs h-fit"
            >
              <h3 className="text-sm font-semibold text-brand-900">Today's site update</h3>
              <div>
                <label className="block font-semibold text-brand-800 mb-1">Task</label>
                <SelectDropdown
                  searchable
                  value={progressForm.taskId}
                  onChange={(val) => setProgressForm({ ...progressForm, taskId: val })}
                  options={[
                    { value: '', label: 'General site work' },
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    ...data.tasks.map((t: any) => ({
                      value: String(t.id),
                      label: `${t.taskCode} — ${t.name}`,
                      hint: t.phaseName,
                    })),
                  ]}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-ink-700 mb-1">How much is done (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    required
                    value={progressForm.progressPct}
                    onChange={(e) => setProgressForm({ ...progressForm, progressPct: e.target.value })}
                    className="w-full px-3 py-2 border border-brand-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-ink-700 mb-1">Hours lost to delays</label>
                  <input
                    type="number"
                    min="0"
                    value={progressForm.delayHours}
                    onChange={(e) => setProgressForm({ ...progressForm, delayHours: e.target.value })}
                    className="w-full px-3 py-2 border border-brand-200 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-ink-700 mb-1">Work done today *</label>
                <textarea
                  rows={3}
                  required
                  value={progressForm.workDoneSummary}
                  onChange={(e) => setProgressForm({ ...progressForm, workDoneSummary: e.target.value })}
                  className="w-full px-3 py-2 border border-brand-200 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-ink-700 mb-1">Any problems?</label>
                <input
                  value={progressForm.issuesReported}
                  onChange={(e) => setProgressForm({ ...progressForm, issuesReported: e.target.value })}
                  className="w-full px-3 py-2 border border-brand-200 rounded-md"
                />
              </div>
              <button
                type="submit"
                disabled={logProgressMutation.isPending}
                className="w-full py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
              >
                {logProgressMutation.isPending ? 'Saving...' : 'Submit Site Update'}
              </button>
            </form>
          )}
          <div className="lg:col-span-7 card divide-y divide-brand-100">
            <div className="px-5 py-4 font-semibold text-sm text-brand-900">Recent updates</div>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {data.progressUpdates.map((u: any) => (
              <div key={u.id} className="px-5 py-4 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-brand-900">{u.supervisorName}</span>
                  <span className=" text-ink-500">
                    {u.progressPct}% · {formatDate(u.createdAt)}
                  </span>
                </div>
                <p className="text-ink-700">{u.workDoneSummary}</p>
                {u.issuesReported && <p className="text-rose-700">Issue: {u.issuesReported}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 11: WORKFORCE ALLOCATION */}
      {tab === 'workforce' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 card overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Team</th>
                  <th className="py-2.5 px-3">Contractor / supervisor</th>
                  <th className="py-2.5 px-3 text-right">Workers: have / need</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {data.workforce.map((w: any) => (
                  <tr key={w.id}>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-brand-900">{w.teamName}</p>
                      <p className="text-[11px] text-ink-500">{w.skillCategory}</p>
                    </td>
                    <td className="py-3 px-3">
                      <p className="text-brand-900">{w.contractorName}</p>
                      <p className="text-[11px] text-ink-500">Sup: {w.supervisorName}</p>
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums font-semibold">
                      {w.availableWorkers} / {w.requiredWorkers}
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel status={w.allocationStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {can('site:update') && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addWorkforceMutation.mutate();
              }}
              className="lg:col-span-4 card p-5 space-y-3 text-xs h-fit"
            >
              <h3 className="text-sm font-semibold text-brand-900">Add a team</h3>
              <input
                required
                placeholder="Team name"
                value={workforceForm.teamName}
                onChange={(e) => setWorkforceForm({ ...workforceForm, teamName: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <input
                required
                placeholder="Type of work (e.g. Masonry)"
                value={workforceForm.skillCategory}
                onChange={(e) => setWorkforceForm({ ...workforceForm, skillCategory: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <input
                required
                placeholder="Contractor name"
                value={workforceForm.contractorName}
                onChange={(e) => setWorkforceForm({ ...workforceForm, contractorName: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <input
                required
                placeholder="Supervisor name"
                value={workforceForm.supervisorName}
                onChange={(e) => setWorkforceForm({ ...workforceForm, supervisorName: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  required
                  placeholder="Workers needed"
                  value={workforceForm.requiredWorkers}
                  onChange={(e) => setWorkforceForm({ ...workforceForm, requiredWorkers: e.target.value })}
                  className="w-full px-3 py-2 border border-brand-200 rounded-md"
                />
                <input
                  type="number"
                  required
                  placeholder="Workers available"
                  value={workforceForm.availableWorkers}
                  onChange={(e) => setWorkforceForm({ ...workforceForm, availableWorkers: e.target.value })}
                  className="w-full px-3 py-2 border border-brand-200 rounded-md"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
              >
                Allocate Workforce
              </button>
            </form>
          )}
        </div>
      )}

      {/* TAB 12: EXPENSES */}
      {tab === 'expenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 card overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">What for</th>
                  <th className="py-2.5 px-3">Paid to</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                {data.expenses.map((ex: any) => (
                  <tr key={ex.id}>
                    <td className="py-3 px-4 text-ink-600">
                      <div>{formatDate(ex.expenseDate)}</div>
                      <div className="text-[11px] text-ink-400">{ex.invoiceRef || '—'}</div>
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-medium text-brand-900">{ex.description}</p>
                      <p className="text-[11px] text-ink-500">{ex.category}</p>
                    </td>
                    <td className="py-3 px-3 text-ink-700">{ex.vendorName || '—'}</td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold text-brand-900">
                      {formatCurrency(ex.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {can('finance:write') && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addExpenseMutation.mutate();
              }}
              className="lg:col-span-4 card p-5 space-y-3 text-xs h-fit"
            >
              <h3 className="text-sm font-semibold text-brand-900">Add an expense</h3>
              <input
                required
                placeholder="Category"
                value={expenseForm.category}
                onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <input
                required
                placeholder="Description"
                value={expenseForm.description}
                onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <input
                placeholder="Paid to"
                value={expenseForm.vendorName}
                onChange={(e) => setExpenseForm({ ...expenseForm, vendorName: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <input
                type="number"
                required
                placeholder="Amount"
                value={expenseForm.amount}
                onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <input
                type="date"
                required
                value={expenseForm.expenseDate}
                onChange={(e) => setExpenseForm({ ...expenseForm, expenseDate: e.target.value })}
                className="w-full px-3 py-2 border border-brand-200 rounded-md"
              />
              <button
                type="submit"
                className="w-full py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
              >
                Record Expense
              </button>
            </form>
          )}
        </div>
      )}

      {/* TAB 13: REPORTS */}
      {tab === 'reports' && (
        <div className="card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-brand-900">
                Downloads for this project
              </h2>
              <p className="text-xs text-ink-500">
                Spreadsheets open in Excel. Use print to save this page as a PDF.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => exportRowsToCsv(`${project.projectCode}_buying_plan.csv`, data.forecast)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-ink-700 border border-brand-100 hover:bg-brand-25 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download buying plan</span>
              </button>
              <button
                type="button"
                onClick={() => exportRowsToCsv(`${project.projectCode}_boq.csv`, data.boqItems)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-ink-700 border border-brand-100 hover:bg-brand-25 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download BOQ</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print or save as PDF</span>
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-brand-100 text-xs">
            <div>
              <p className="text-ink-500">Budget left</p>
              <p className="text-lg font-semibold text-brand-900 mt-1">
                {formatCurrency(Math.max(0, project.budget - project.actualSpend))}
              </p>
            </div>
            <div>
              <p className="text-ink-500">Total ordered</p>
              <p className="text-lg font-semibold text-brand-900 mt-1">
                {formatCurrency(
                  data.purchaseOrders.reduce((s: number, p: { totalAmount: number }) => s + p.totalAmount, 0)
                )}
              </p>
            </div>
            <div>
              <p className="text-ink-500">Finish date</p>
              <p className="text-lg font-semibold text-brand-900 mt-1">
                {scheduleImpact?.avgProgress ?? 0}% Complete
              </p>
            </div>
          </div>
        </div>
      )}


      {/* Upload & AI Analyze Document Modal */}
      <Modal
        open={docModal}
        title="Upload a file"
        subtitle="PDF, drawing image (PNG/JPG), CSV, or pasted text. AI readings must be checked by an engineer."
        onClose={() => setDocModal(false)}
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            uploadDocMutation.mutate();
          }}
          className="space-y-4 text-xs"
        >
          <div>
            <label className="block font-medium text-ink-700 mb-1">File name *</label>
            <input
              required
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              placeholder="e.g. Level 8 Structural BOQ Rev 1"
              className="w-full px-3 py-2 border border-brand-200 rounded-md"
            />
          </div>
          <div>
            <label className="block font-semibold text-brand-800 mb-1">Type of file</label>
            <SelectDropdown
              searchable
              value={docCategory}
              onChange={setDocCategory}
              options={[
                { value: 'ARCHITECTURAL_BLUEPRINT', label: 'Architectural Blueprint' },
                { value: 'STRUCTURAL_BLUEPRINT', label: 'Structural Blueprint' },
                { value: 'ELECTRICAL_BLUEPRINT', label: 'Electrical Blueprint' },
                { value: 'PLUMBING_BLUEPRINT', label: 'Plumbing Blueprint' },
                { value: 'BOQ', label: 'Bill of Quantities (BOQ)' },
                { value: 'WORK_ORDER', label: 'Work Order' },
                { value: 'PURCHASE_ORDER', label: 'Purchase Order' },
                { value: 'QUOTATION', label: 'Supplier Quotation' },
                { value: 'INVOICE', label: 'Invoice' },
              ]}
            />
          </div>
          <div>
            <label className="block font-medium text-ink-700 mb-1">Choose file (PDF, PNG, JPG, CSV, TXT)</label>
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.csv,.txt,.docx,.xlsx"
              onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
              className="w-full text-xs"
            />
          </div>
          <div>
            <label className="block font-medium text-ink-700 mb-1">
              Or Paste BOQ / Specification Text for Instant AI Extraction
            </label>
            <textarea
              rows={4}
              value={docText}
              onChange={(e) => setDocText(e.target.value)}
              placeholder="Paste BOQ table lines, blueprint notes, or quotation items..."
              className="w-full px-3 py-2 border border-brand-200 rounded-md"
            />
          </div>
          <label className="flex items-center gap-2 text-ink-700">
            <input
              type="checkbox"
              checked={docRunAi}
              onChange={(e) => setDocRunAi(e.target.checked)}
            />
            <span>Let AI read quantities and dates from this file (saved as a draft to check)</span>
          </label>
          <div className="flex justify-end gap-2 pt-3 border-t border-brand-100">
            <button
              type="button"
              onClick={() => setDocModal(false)}
              className="px-4 py-2 text-xs font-medium text-ink-700 border border-brand-200 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploadDocMutation.isPending}
              className="px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
            >
              {uploadDocMutation.isPending ? 'Uploading…' : 'Upload'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Human Verification Drawer / Modal for AI Extracted Document Data */}
      <Modal
        open={Boolean(inspectDoc)}
        title={`Document Extraction Review — ${inspectDoc?.title ?? ''}`}
        subtitle="Check what the AI read from this file before it is used."
        onClose={() => setInspectDoc(null)}
      >
        {inspectDoc && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between p-3 bg-brand-25 border border-brand-100 rounded-md">
              <div>
                <span className=" font-semibold">v{inspectDoc.version}</span> · {inspectDoc.fileName}
              </div>
              <StatusLabel status={inspectDoc.verificationStatus} />
            </div>
            <pre className="p-4 bg-slate-950 text-brand-100 rounded-md overflow-x-auto text-[11px] max-h-80">
              {JSON.stringify(inspectDoc.extractedData ?? { info: 'No structured extraction stored.' }, null, 2)}
            </pre>
            {inspectDoc.verificationStatus === 'UNVERIFIED' && can('documents:verify') && (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-brand-100">
                <button
                  type="button"
                  onClick={() => verifyDocMutation.mutate({ docId: inspectDoc.id, status: 'REJECTED' })}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-rose-700 border border-rose-200 hover:bg-rose-50 rounded-md"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Reject</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    verifyDocMutation.mutate({ docId: inspectDoc.id, status: 'VERIFIED', importBoqItems: false })
                  }
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-brand-900 border border-brand-200 hover:bg-brand-25 rounded-md"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Approve file only</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    verifyDocMutation.mutate({ docId: inspectDoc.id, status: 'VERIFIED', importBoqItems: true })
                  }
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Approve and add items to BOQ</span>
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Work Order Modal */}
      <Modal open={woModal} title="Add work order" onClose={() => setWoModal(false)} maxWidthClass="max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createWoMutation.mutate();
          }}
          className="space-y-3 text-xs"
        >
          <input required placeholder="Work order no. (e.g. WO-2026-205)" value={woForm.woNumber} onChange={(e) => setWoForm({ ...woForm, woNumber: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
          <input required placeholder="Client name" value={woForm.clientName} onChange={(e) => setWoForm({ ...woForm, clientName: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
          <textarea required rows={3} placeholder="What work is covered" value={woForm.scopeOfWork} onChange={(e) => setWoForm({ ...woForm, scopeOfWork: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
          <input type="number" required placeholder="Contract value" value={woForm.contractValue} onChange={(e) => setWoForm({ ...woForm, contractValue: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
          <div className="grid grid-cols-2 gap-3">
            <input type="date" required value={woForm.startDate} onChange={(e) => setWoForm({ ...woForm, startDate: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
            <input type="date" required value={woForm.completionDeadline} onChange={(e) => setWoForm({ ...woForm, completionDeadline: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setWoModal(false)} className="px-3 py-2 border border-brand-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-white bg-brand-900 hover:bg-brand-800 rounded-full">Save</button>
          </div>
        </form>
      </Modal>

      {/* BOQ Modal */}
      <Modal open={boqModal} title="Add BOQ item" onClose={() => setBoqModal(false)} maxWidthClass="max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createBoqMutation.mutate();
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Item no. (e.g. BOQ-04.1)" value={boqForm.itemCode} onChange={(e) => setBoqForm({ ...boqForm, itemCode: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
            <input required placeholder="Category" value={boqForm.category} onChange={(e) => setBoqForm({ ...boqForm, category: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
          </div>
          <input required placeholder="Description" value={boqForm.description} onChange={(e) => setBoqForm({ ...boqForm, description: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
          <SelectDropdown
            searchable
            value={boqForm.materialId}
            onChange={(val) => setBoqForm({ ...boqForm, materialId: val })}
            options={[
              { value: '', label: 'Link to a material (optional)' },
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              ...data.materials.map((m: any) => ({
                value: String(m.id),
                label: `${m.materialCode} — ${m.name}`,
                hint: m.unit,
              })),
            ]}
          />
          <div className="grid grid-cols-3 gap-3">
            <input type="number" step="0.01" required placeholder="Quantity" value={boqForm.quantity} onChange={(e) => setBoqForm({ ...boqForm, quantity: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-xl" />
            <input required placeholder="Unit" value={boqForm.unit} onChange={(e) => setBoqForm({ ...boqForm, unit: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-xl" />
            <input type="number" step="0.01" required placeholder="Rate" value={boqForm.rate} onChange={(e) => setBoqForm({ ...boqForm, rate: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-xl" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setBoqModal(false)} className="px-3.5 py-2 border border-brand-200 rounded-xl text-ink-700 font-semibold">Cancel</button>
            <button type="submit" className="px-4 py-2 text-white bg-brand-900 hover:bg-brand-800 rounded-full font-semibold">Save</button>
          </div>
        </form>
      </Modal>

      {/* WBS Task Modal */}
      <Modal open={taskModal} title="Add task" onClose={() => setTaskModal(false)} maxWidthClass="max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createTaskMutation.mutate();
          }}
          className="space-y-3 text-xs"
        >
          <SelectDropdown
            searchable
            value={taskForm.phaseName}
            onChange={(val) => setTaskForm({ ...taskForm, phaseName: val })}
            options={[
              'Site preparation',
              'Excavation',
              'Foundation',
              'Structural work',
              'Brickwork',
              'Electrical work',
              'Plumbing',
              'Plastering',
              'Flooring',
              'Painting',
              'Finishing',
              'Inspection',
              'Handover',
            ].map((ph) => ({ value: ph, label: ph }))}
          />
          <input required placeholder="Task name" value={taskForm.name} onChange={(e) => setTaskForm({ ...taskForm, name: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-xl" />
          <div className="grid grid-cols-2 gap-3">
            <input type="date" required value={taskForm.plannedStartDate} onChange={(e) => setTaskForm({ ...taskForm, plannedStartDate: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-xl" />
            <input type="date" required value={taskForm.plannedEndDate} onChange={(e) => setTaskForm({ ...taskForm, plannedEndDate: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-xl" />
          </div>
          <input placeholder="Who is responsible" value={taskForm.assignedStaff} onChange={(e) => setTaskForm({ ...taskForm, assignedStaff: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-xl" />
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={taskForm.isCriticalPath} onChange={(e) => setTaskForm({ ...taskForm, isCriticalPath: e.target.checked })} />
              <span>A delay here delays the whole project</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={taskForm.isMilestone} onChange={(e) => setTaskForm({ ...taskForm, isMilestone: e.target.checked })} />
              <span>Key date</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setTaskModal(false)} className="px-3.5 py-2 border border-brand-200 rounded-xl text-ink-700 font-semibold">Cancel</button>
            <button type="submit" className="px-4 py-2 text-white bg-brand-900 hover:bg-brand-800 rounded-full font-semibold">Add Task</button>
          </div>
        </form>
      </Modal>

      {/* Link Material to Task Modal */}
      <Modal open={linkMatModal} title="Material needed for a task" subtitle="This tells the app when to buy it." onClose={() => setLinkMatModal(false)} maxWidthClass="max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            linkMatMutation.mutate();
          }}
          className="space-y-3 text-xs"
        >
          <SelectDropdown
            required
            searchable
            value={linkMatForm.taskId}
            onChange={(val) => setLinkMatForm({ ...linkMatForm, taskId: val })}
            options={
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              data.tasks.map((t: any) => ({
                value: String(t.id),
                label: `${t.taskCode} — ${t.name}`,
                hint: t.phaseName,
              }))
            }
            placeholder="Choose task"
          />
          <SelectDropdown
            required
            searchable
            value={linkMatForm.materialId}
            onChange={(val) => setLinkMatForm({ ...linkMatForm, materialId: val })}
            options={
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              data.materials.map((m: any) => ({
                value: String(m.id),
                label: `${m.materialCode} — ${m.name}`,
                hint: m.unit,
              }))
            }
            placeholder="Choose material"
          />
          <div className="grid grid-cols-2 gap-3">
            <input type="number" step="0.01" required placeholder="Quantity needed" value={linkMatForm.plannedQty} onChange={(e) => setLinkMatForm({ ...linkMatForm, plannedQty: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
            <input type="date" required value={linkMatForm.expectedConsumptionDate} onChange={(e) => setLinkMatForm({ ...linkMatForm, expectedConsumptionDate: e.target.value })} className="w-full px-3 py-2 border border-brand-200 rounded-md" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setLinkMatModal(false)} className="px-3 py-2 border border-brand-200 rounded-md">Cancel</button>
            <button type="submit" className="px-4 py-2 text-white bg-brand-900 hover:bg-brand-800 rounded-full">Save</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
