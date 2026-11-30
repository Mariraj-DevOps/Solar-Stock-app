import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Check, X, PackageCheck, ShoppingCart } from '../components/icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatCurrency, formatNumber, formatDate } from '../lib/format.ts';
import {
  Modal,
  StatusLabel,
  LoadingSkeleton,
  FeedbackBanner,
  SelectDropdown,
} from '../components/UiPrimitives.tsx';
import { BuyPlanList } from '../components/BuyPlanList.tsx';

interface ForecastRow {
  projectId: number;
  projectCode: string;
  projectName: string;
  materialId: number;
  materialCode: string;
  materialName: string;
  unit: string;
  unitCost: number;
  physicalStock: number;
  reservedStock: number;
  availableStock: number;
  incomingStock: number;
  remainingRequirement: number;
  nextRequiredDate: string | null;
  safetyStock: number;
  supplierLeadTimeDays: number;
  ropThreshold: number;
  projectedShortage: number;
  recommendedPurchaseQty: number;
  pendingRequestQty?: number;
  recommendedOrderDate: string | null;
  requiredArrivalDate: string | null;
  status: string;
  supplierName: string | null;
  preferredSupplierId: number | null;
  reason: string;
  confidence: string;
  calculationBreakdown: {
    ropFormula: string;
    leadTimeDays: number;
  };
}

interface ProcurementOverview {
  requisitions: Array<{
    id: number;
    prNumber: string;
    projectId: number;
    projectCode: string;
    projectName: string;
    materialName: string;
    materialCode: string;
    supplierId: number | null;
    supplierName: string | null;
    recommendedQty: number;
    unit: string;
    estimatedUnitCost: number;
    recommendedOrderDate: string;
    requiredArrivalDate: string;
    reason: string;
    source: string;
    status: string;
    requestedBy: string;
  }>;
  purchaseOrders: Array<{
    id: number;
    poNumber: string;
    projectId: number;
    projectCode: string;
    projectName: string;
    supplierName: string;
    orderDate: string;
    expectedDeliveryDate: string;
    actualDeliveryDate: string | null;
    totalAmount: number;
    status: string;
    items: Array<{
      id: number;
      materialId: number;
      materialName: string;
      orderedQty: number;
      receivedQty: number;
      pendingQty: number;
      unit: string;
      unitPrice: number;
    }>;
  }>;
  suppliers: Array<{
    id: number;
    supplierCode: string;
    companyName: string;
    contactPerson: string;
    phone: string;
    email: string;
    gstin: string | null;
    suppliedCategories: string;
    paymentTerms: string;
    avgLeadTimeDays: number;
    onTimeRatePct: number;
    rating: number;
  }>;
  materials: Array<{ id: number; materialCode: string; name: string; unit: string; standardCost: number }>;
  projects: Array<{ id: number; projectCode: string; name: string }>;
  warehouses: Array<{ id: number; projectId: number | null; name: string; code: string }>;
}

const SOURCE_WORDS: Record<string, string> = {
  MRP_ENGINE: 'Suggested by the app',
  AI_SUPERVISOR: 'Suggested by AI',
  SITE_REQUEST: 'Asked for by site',
  MANUAL: 'Added by hand',
};

type BuyingTab = 'mrp' | 'requisitions' | 'pos' | 'suppliers';

// Address names (?tab=orders) for each step of buying
const TAB_FROM_URL: Record<string, BuyingTab> = {
  'to-buy': 'mrp',
  requests: 'requisitions',
  orders: 'pos',
  suppliers: 'suppliers',
};
const URL_FROM_TAB: Record<BuyingTab, string> = {
  mrp: 'to-buy',
  requisitions: 'requests',
  pos: 'orders',
  suppliers: 'suppliers',
};

export const ProcurementPage: React.FC = () => {
  const { apiFetch, can } = useAuth();
  const qc = useQueryClient();

  const [searchParams, setSearchParams] = useSearchParams();
  const tab: BuyingTab = TAB_FROM_URL[searchParams.get('tab') ?? ''] ?? 'mrp';
  const setTab = (next: BuyingTab) => setSearchParams({ tab: URL_FROM_TAB[next] }, { replace: true });
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [grnTarget, setGrnTarget] = useState<{
    poId: number;
    poNumber: string;
    projectId: number;
    item: ProcurementOverview['purchaseOrders'][0]['items'][0];
  } | null>(null);
  const [grnForm, setGrnForm] = useState({ warehouseId: '', receivedQty: '', damagedQty: '0', invoiceNumber: '', notes: '' });
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poForm, setPoForm] = useState({
    projectId: '',
    supplierId: '',
    materialId: '',
    orderedQty: '',
    unitPrice: '',
    expectedDeliveryDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
  });
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [supForm, setSupForm] = useState({
    companyName: '',
    contactPerson: '',
    phone: '',
    email: '',
    address: '',
    gstin: '',
    suppliedCategories: '',
    paymentTerms: 'Net 30',
    avgLeadTimeDays: '4',
  });

  const { data: forecast = [], isLoading: loadingMrp } = useQuery<ForecastRow[]>({
    queryKey: ['mrp'],
    queryFn: () => apiFetch<ForecastRow[]>('/api/mrp/forecast'),
  });

  const { data: proc, isLoading: loadingProc } = useQuery<ProcurementOverview>({
    queryKey: ['procurement'],
    queryFn: () => apiFetch<ProcurementOverview>('/api/procurement/overview'),
  });

  const createReqFromMrp = useMutation({
    mutationFn: (row: ForecastRow) =>
      apiFetch('/api/procurement/requisitions', {
        method: 'POST',
        body: JSON.stringify({
          projectId: row.projectId,
          materialId: row.materialId,
          supplierId: row.preferredSupplierId,
          recommendedQty: row.recommendedPurchaseQty,
          recommendedOrderDate: row.recommendedOrderDate || new Date().toISOString().slice(0, 10),
          requiredArrivalDate: row.requiredArrivalDate || new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
          reason: row.reason,
          source: 'MRP_ENGINE',
          calculationBreakdown: row.calculationBreakdown,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procurement'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['mrp'] });
      setFeedback({ type: 'success', msg: 'Requested. Waiting for approval.' });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'The request could not be created.' }),
  });

  const decideReqMutation = useMutation({
    mutationFn: (args: { id: number; decision: 'APPROVE_AND_CREATE_PO' | 'REJECT' }) =>
      apiFetch(`/api/procurement/requisitions/${args.id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision: args.decision }),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['procurement'] });
      qc.invalidateQueries({ queryKey: ['mrp'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setFeedback({
        type: 'success',
        msg:
          vars.decision === 'APPROVE_AND_CREATE_PO'
            ? 'Approved. The purchase order has been created.'
            : 'Request rejected.',
      });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'That did not work. Please try again.' }),
  });

  const receiveGrnMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/procurement/purchase-orders/${grnTarget!.poId}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          purchaseOrderItemId: grnTarget!.item.id,
          warehouseId: grnForm.warehouseId,
          receivedQty: grnForm.receivedQty,
          damagedQty: grnForm.damagedQty,
          invoiceNumber: grnForm.invoiceNumber,
          notes: grnForm.notes,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procurement'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['mrp'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setGrnTarget(null);
      setFeedback({ type: 'success', msg: 'Delivery received. Stock has been updated.' });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'The delivery could not be recorded.' }),
  });

  const createPoMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/procurement/purchase-orders', {
        method: 'POST',
        body: JSON.stringify(poForm),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procurement'] });
      qc.invalidateQueries({ queryKey: ['mrp'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setPoModalOpen(false);
      setFeedback({ type: 'success', msg: 'Purchase order created. It now shows as on the way.' });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'The order could not be created.' }),
  });

  const createSupplierMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/suppliers', {
        method: 'POST',
        body: JSON.stringify(supForm),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procurement'] });
      setSupModalOpen(false);
      setFeedback({ type: 'success', msg: 'Supplier added.' });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'The supplier could not be added.' }),
  });

  if (loadingMrp || loadingProc || !proc) return <LoadingSkeleton rows={7} />;

  const warehouseOptions = proc.warehouses.map((w) => ({
    value: String(w.id),
    label: w.name,
    hint: w.code,
  }));

  const projectOptions = proc.projects.map((p) => ({
    value: String(p.id),
    label: `${p.projectCode} — ${p.name}`,
  }));

  const supplierOptions = proc.suppliers.map((s) => ({
    value: String(s.id),
    label: s.companyName,
    hint: `Delivers in ${s.avgLeadTimeDays} days · ${s.onTimeRatePct.toFixed(0)}% on time`,
  }));

  const materialOptions = proc.materials.map((m) => ({
    value: String(m.id),
    label: `${m.materialCode} — ${m.name}`,
    hint: `${m.unit} · ${formatCurrency(m.standardCost)}`,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-brand-900">
            Buying
          </h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {can('procurement:approve') && (
            <button
              type="button"
              onClick={() => {
                setPoForm((f) => ({
                  ...f,
                  projectId: f.projectId || String(proc.projects[0]?.id ?? ''),
                  supplierId: f.supplierId || String(proc.suppliers[0]?.id ?? ''),
                  materialId: f.materialId || String(proc.materials[0]?.id ?? ''),
                  unitPrice: f.unitPrice || String(proc.materials[0]?.standardCost ?? ''),
                }));
                setPoModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New order</span>
            </button>
          )}
          {can('suppliers:write') && (
            <button
              type="button"
              onClick={() => setSupModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-brand-800 bg-white border border-brand-200 hover:bg-brand-100 rounded-full whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add supplier</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <FeedbackBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-brand-100 rounded-full w-fit overflow-x-auto">
        {[
          { id: 'mrp', label: `To buy · ${forecast.filter((f) => f.recommendedPurchaseQty > 0).length}` },
          { id: 'requisitions', label: `Requests · ${proc.requisitions.filter((r) => r.status === 'PENDING_APPROVAL').length}` },
          { id: 'pos', label: `Orders · ${proc.purchaseOrders.length}` },
          { id: 'suppliers', label: 'Suppliers' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as BuyingTab)}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap ${
              tab === t.id ? 'bg-brand-900 text-white' : 'text-ink-700 hover:text-brand-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Step 1: what to buy */}
      {tab === 'mrp' && (
        <BuyPlanList
          rows={forecast}
          canRequest={can('procurement:request')}
          busyKey={
            createReqFromMrp.isPending && createReqFromMrp.variables
              ? `${createReqFromMrp.variables.projectId}-${createReqFromMrp.variables.materialId}`
              : null
          }
          onRequest={(row) => createReqFromMrp.mutate(row)}
          onOpenRequests={() => setTab('requisitions')}
        />
      )}

      {tab === 'requisitions' && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Request</th>
                  <th className="py-2.5 px-3">Material</th>
                  <th className="py-2.5 px-3 text-right">Quantity and cost</th>
                  <th className="py-2.5 px-3">Why</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-50 text-xs">
                {proc.requisitions.map((r) => (
                  <tr key={r.id} className="hover:bg-brand-25">
                    <td className="py-3 px-4">
                      <p className=" font-semibold text-brand-800">{r.prNumber}</p>
                      <p className="text-[11px] text-ink-500">{SOURCE_WORDS[r.source] ?? 'Added by hand'}</p>
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-brand-900">{r.materialName}</p>
                      <p className="text-[11px] text-ink-500">
                        {r.projectCode} · {r.supplierName || 'Assign Supplier'}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums">
                      <p className="font-semibold text-brand-900">
                        {formatNumber(r.recommendedQty)} {r.unit}
                      </p>
                      <p className="text-[11px] text-ink-500">
                        {formatCurrency(r.recommendedQty * r.estimatedUnitCost)}
                      </p>
                    </td>
                    <td className="py-3 px-3 max-w-xs">
                      <p className="text-[11px] text-ink-700">
                        Order {formatDate(r.recommendedOrderDate)} → Arrive {formatDate(r.requiredArrivalDate)}
                      </p>
                      <p className="text-[11px] text-ink-600 mt-0.5">{r.reason}</p>
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={r.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      {r.status === 'PENDING_APPROVAL' && can('procurement:approve') ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => decideReqMutation.mutate({ id: r.id, decision: 'APPROVE_AND_CREATE_PO' })}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl whitespace-nowrap"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Approve and order</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => decideReqMutation.mutate({ id: r.id, decision: 'REJECT' })}
                            className="p-1.5 text-rose-700 border border-rose-200 hover:bg-rose-50 rounded-xl"
                            title="Reject request"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-ink-400">Done</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Purchase Orders & Partial Goods Receipts */}
      {tab === 'pos' && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Order no.</th>
                  <th className="py-2.5 px-3">Supplier</th>
                  <th className="py-2.5 px-3">Materials (received / ordered)</th>
                  <th className="py-2.5 px-3">Expected on</th>
                  <th className="py-2.5 px-3 text-right">Total (with GST)</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Delivery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-50 text-xs">
                {proc.purchaseOrders.map((po) => (
                  <tr key={po.id} className="hover:bg-brand-25">
                    <td className="py-3 px-4 font-semibold text-brand-800">{po.poNumber}</td>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-brand-900">{po.supplierName}</p>
                      <p className="text-[11px] text-ink-500">
                        {po.projectCode} · {po.projectName}
                      </p>
                    </td>
                    <td className="py-3 px-3 space-y-1">
                      {po.items.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-2">
                          <span className="text-brand-900">{item.materialName}</span>
                          <span className=" tabular-nums text-ink-600">
                            {formatNumber(item.receivedQty)} / {formatNumber(item.orderedQty)} {item.unit}
                          </span>
                        </div>
                      ))}
                    </td>
                    <td className="py-3 px-3 tabular-nums text-ink-700 whitespace-nowrap">
                      {formatDate(po.expectedDeliveryDate)}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums font-semibold text-brand-900">
                      {formatCurrency(po.totalAmount)}
                    </td>
                    <td className="py-3 px-3">
                      <StatusLabel status={po.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      {po.status !== 'RECEIVED' && po.status !== 'CANCELLED' && can('procurement:receive') ? (
                        <div className="space-y-1">
                          {po.items
                            .filter((i) => i.pendingQty > 0)
                            .map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                  const siteWh =
                                    proc.warehouses.find((w) => w.projectId === po.projectId) ??
                                    proc.warehouses[0];
                                  setGrnTarget({ poId: po.id, poNumber: po.poNumber, projectId: po.projectId, item });
                                  setGrnForm({
                                    warehouseId: String(siteWh?.id ?? ''),
                                    receivedQty: String(item.pendingQty),
                                    damagedQty: '0',
                                    invoiceNumber: '',
                                    notes: '',
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full whitespace-nowrap"
                              >
                                <PackageCheck className="w-3.5 h-3.5" />
                                <span>Receive ({item.pendingQty} pending)</span>
                              </button>
                            ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-ink-400">Closed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Suppliers Directory */}
      {tab === 'suppliers' && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Supplier</th>
                  <th className="py-2.5 px-3">Contact</th>
                  <th className="py-2.5 px-3">Supplies</th>
                  <th className="py-2.5 px-3 text-right">Delivery time</th>
                  <th className="py-2.5 px-3 text-right">On time</th>
                  <th className="py-2.5 px-4 text-right">Payment terms</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-50 text-xs">
                {proc.suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-brand-25">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-brand-900">{s.companyName}</p>
                      <p className="text-[11px] text-ink-500">{s.supplierCode}</p>
                    </td>
                    <td className="py-3 px-3">
                      <p className="text-brand-900">{s.contactPerson} · {s.phone}</p>
                      <p className="text-[11px] text-ink-500">{s.gstin || 'Unregistered'}</p>
                    </td>
                    <td className="py-3 px-3 text-ink-700">{s.suppliedCategories}</td>
                    <td className="py-3 px-3 text-right tabular-nums text-brand-900">
                      {s.avgLeadTimeDays} days
                    </td>
                    <td
                      className={`py-3 px-3 text-right tabular-nums font-semibold ${
                        s.onTimeRatePct >= 90 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {s.onTimeRatePct.toFixed(1)}%
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-ink-700">
                      {s.paymentTerms} · {s.rating.toFixed(1)}/5
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Goods Receipt Modal */}
      <Modal
        open={Boolean(grnTarget)}
        title={`Record Goods Receipt — ${grnTarget?.poNumber ?? ''}`}
        subtitle={
          grnTarget
            ? `${grnTarget.item.materialName} · Ordered ${grnTarget.item.orderedQty} · Already Received ${grnTarget.item.receivedQty} · Pending ${grnTarget.item.pendingQty} ${grnTarget.item.unit}`
            : ''
        }
        onClose={() => setGrnTarget(null)}
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            receiveGrnMutation.mutate();
          }}
          className="space-y-4 text-xs"
        >
          <div>
            <label className="block font-semibold text-brand-800 mb-1">Received at *</label>
            <SelectDropdown
              required
              value={grnForm.warehouseId}
              onChange={(val) => setGrnForm({ ...grnForm, warehouseId: val })}
              options={warehouseOptions}
              placeholder="Choose store"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-brand-800 mb-1">
                Received Qty ({grnTarget?.item.unit}) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={grnTarget?.item.pendingQty}
                required
                value={grnForm.receivedQty}
                onChange={(e) => setGrnForm({ ...grnForm, receivedQty: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Damaged (not added to stock)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={grnForm.damagedQty}
                onChange={(e) => setGrnForm({ ...grnForm, damagedQty: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Supplier invoice no.</label>
              <input
                value={grnForm.invoiceNumber}
                onChange={(e) => setGrnForm({ ...grnForm, invoiceNumber: e.target.value })}
                placeholder="INV-2026-..."
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Notes</label>
              <input
                value={grnForm.notes}
                onChange={(e) => setGrnForm({ ...grnForm, notes: e.target.value })}
                placeholder="e.g. weight checked, batch no."
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-brand-100">
            <button
              type="button"
              onClick={() => setGrnTarget(null)}
              className="px-4 py-2 text-xs font-semibold text-ink-700 border border-brand-200 rounded-xl hover:bg-brand-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={receiveGrnMutation.isPending}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl"
            >
              {receiveGrnMutation.isPending ? 'Saving…' : 'Confirm delivery'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Issue Direct PO Modal */}
      <Modal
        open={poModalOpen}
        title="New purchase order"
        onClose={() => setPoModalOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createPoMutation.mutate();
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Project *</label>
              <SelectDropdown
                required
                value={poForm.projectId}
                onChange={(val) => setPoForm({ ...poForm, projectId: val })}
                options={projectOptions}
                placeholder="Choose project"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Supplier *</label>
              <SelectDropdown
                required
                value={poForm.supplierId}
                onChange={(val) => setPoForm({ ...poForm, supplierId: val })}
                options={supplierOptions}
                placeholder="Choose supplier"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Material *</label>
              <SelectDropdown
                required
                searchable
                value={poForm.materialId}
                onChange={(val) => {
                  const mat = proc.materials.find((m) => String(m.id) === val);
                  setPoForm({
                    ...poForm,
                    materialId: val,
                    unitPrice: mat ? String(mat.standardCost) : poForm.unitPrice,
                  });
                }}
                options={materialOptions}
                placeholder="Choose material"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Quantity *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={poForm.orderedQty}
                onChange={(e) => setPoForm({ ...poForm, orderedQty: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Price per unit *</label>
              <input
                type="number"
                step="0.01"
                required
                value={poForm.unitPrice}
                onChange={(e) => setPoForm({ ...poForm, unitPrice: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Expected delivery date *</label>
              <input
                type="date"
                required
                value={poForm.expectedDeliveryDate}
                onChange={(e) => setPoForm({ ...poForm, expectedDeliveryDate: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-brand-100">
            <button
              type="button"
              onClick={() => setPoModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-ink-700 border border-brand-200 rounded-xl hover:bg-brand-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createPoMutation.isPending}
              className="px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
            >
              {createPoMutation.isPending ? 'Creating…' : 'Create order'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Supplier Modal */}
      <Modal
        open={supModalOpen}
        title="Add supplier"
        onClose={() => setSupModalOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createSupplierMutation.mutate();
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Company name *</label>
              <input
                required
                value={supForm.companyName}
                onChange={(e) => setSupForm({ ...supForm, companyName: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Contact person *</label>
              <input
                required
                value={supForm.contactPerson}
                onChange={(e) => setSupForm({ ...supForm, contactPerson: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Phone *</label>
              <input
                required
                value={supForm.phone}
                onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Email *</label>
              <input
                type="email"
                required
                value={supForm.email}
                onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">GSTIN</label>
              <input
                value={supForm.gstin}
                onChange={(e) => setSupForm({ ...supForm, gstin: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">What they supply *</label>
              <input
                required
                value={supForm.suppliedCategories}
                onChange={(e) => setSupForm({ ...supForm, suppliedCategories: e.target.value })}
                placeholder="e.g. Cement, Sand, Ready-Mix Concrete"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Usual delivery time (days)</label>
              <input
                type="number"
                min="1"
                value={supForm.avgLeadTimeDays}
                onChange={(e) => setSupForm({ ...supForm, avgLeadTimeDays: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Payment terms</label>
              <input
                value={supForm.paymentTerms}
                onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-brand-100">
            <button
              type="button"
              onClick={() => setSupModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-ink-700 border border-brand-200 rounded-xl hover:bg-brand-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createSupplierMutation.isPending}
              className="px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
            >
              Save Supplier
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
