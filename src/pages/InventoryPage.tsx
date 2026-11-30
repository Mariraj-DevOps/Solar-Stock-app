import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, ArrowLeftRight, Search, Download } from '../components/icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatCurrency, formatNumber, formatDate, exportRowsToCsv } from '../lib/format.ts';
import {
  Modal,
  LoadingSkeleton,
  FeedbackBanner,
  SelectDropdown,
} from '../components/UiPrimitives.tsx';

interface InventoryPayload {
  warehouses: Array<{ id: number; code: string; name: string; warehouseType: string; projectId: number | null }>;
  materials: Array<{
    id: number;
    materialCode: string;
    name: string;
    category: string;
    brand: string | null;
    specification: string | null;
    unit: string;
    sku: string;
    minStock: number;
    safetyStock: number;
    standardCost: number;
  }>;
  balances: Array<{
    id: number;
    warehouseId: number;
    warehouseName: string;
    warehouseCode: string;
    projectCode: string;
    projectName: string;
    materialId: number;
    materialCode: string;
    materialName: string;
    category: string;
    unit: string;
    physicalQty: number;
    reservedQty: number;
    availableQty: number;
    incomingQty: number;
    safetyStock: number;
    valuation: number;
  }>;
  transactions: Array<{
    id: number;
    warehouseName: string;
    materialName: string;
    materialCode: string;
    projectCode: string;
    txType: string;
    quantity: number;
    balanceAfter: number;
    unit: string;
    unitCost: number;
    referenceCode: string | null;
    notes: string | null;
    createdBy: string;
    createdAt: string;
  }>;
}

const CATEGORIES = [
  'Cement', 'Steel', 'Sand', 'Aggregate', 'Bricks', 'Tiles', 'Granite', 'Marble',
  'Electrical cables', 'Electrical components', 'PVC pipes', 'Plumbing fittings',
  'Paint', 'Primer', 'Hardware', 'Safety materials', 'Tools', 'Equipment', 'Other',
];

const UNITS = ['Bags', 'Pieces', 'Kg', 'Tonnes', 'Metres', 'Kilometres', 'Litres', 'Rolls', 'Sq.ft', 'Sq.m', 'Cu.m', 'Boxes'];

const TX_TYPE_OPTIONS = [
  { value: 'ISSUE', label: 'Give out to site' },
  { value: 'CONSUMPTION', label: 'Used on site' },
  { value: 'RECEIPT', label: 'Received (no order)' },
  { value: 'RETURN', label: 'Returned to store' },
  { value: 'TRANSFER', label: 'Move to another store' },
  { value: 'RESERVATION', label: 'Set aside for a task' },
  { value: 'RELEASE_RESERVATION', label: 'Release set-aside stock' },
  { value: 'DAMAGE', label: 'Damaged' },
  { value: 'WASTAGE', label: 'Wasted' },
  { value: 'ADJUSTMENT', label: 'Correction (add stock)' },
];

export const InventoryPage: React.FC = () => {
  const { apiFetch, can } = useAuth();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'balances' | 'ledger' | 'catalog'>('balances');
  const [whFilter, setWhFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [matModalOpen, setMatModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const [txForm, setTxForm] = useState({
    warehouseId: '',
    targetWarehouseId: '',
    materialId: '',
    txType: 'ISSUE',
    quantity: '',
    referenceCode: '',
    notes: '',
  });

  const [matForm, setMatForm] = useState({
    name: '',
    category: 'Cement',
    brand: '',
    specification: '',
    unit: 'Bags',
    sku: '',
    minStock: '100',
    safetyStock: '60',
    reorderLeadDays: '4',
    standardCost: '400',
  });

  const { data, isLoading, error } = useQuery<InventoryPayload>({
    queryKey: ['inventory'],
    queryFn: () => apiFetch<InventoryPayload>('/api/inventory'),
  });

  const txMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/inventory/transaction', {
        method: 'POST',
        body: JSON.stringify({
          ...txForm,
          targetWarehouseId: txForm.txType === 'TRANSFER' ? txForm.targetWarehouseId : undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['mrp'] });
      setTxModalOpen(false);
      setTxForm({ warehouseId: '', targetWarehouseId: '', materialId: '', txType: 'ISSUE', quantity: '', referenceCode: '', notes: '' });
      setFeedback({ type: 'success', msg: 'Stock updated.' });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Stock could not be updated.' }),
  });

  const matMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/materials', {
        method: 'POST',
        body: JSON.stringify(matForm),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventory'] });
      setMatModalOpen(false);
      setFeedback({ type: 'success', msg: 'Material added.' });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'The material could not be added.' }),
  });

  // "Stock in / out" on the home screen links here with ?action=move
  const [searchParams, setSearchParams] = useSearchParams();
  const wantsMove = searchParams.get('action') === 'move';
  const canTransact = can('inventory:transact');
  useEffect(() => {
    if (!wantsMove || !data) return;
    if (canTransact) {
      setTxForm((f) => ({
        ...f,
        warehouseId: f.warehouseId || String(data.warehouses[0]?.id ?? ''),
        materialId: f.materialId || String(data.materials[0]?.id ?? ''),
      }));
      setTxModalOpen(true);
    }
    setSearchParams({}, { replace: true });
  }, [wantsMove, data, canTransact, setSearchParams]);

  if (isLoading) return <LoadingSkeleton rows={7} />;
  if (error || !data) {
    return (
      <FeedbackBanner
        type="error"
        message={error instanceof Error ? error.message : 'Stock could not be loaded.'}
      />
    );
  }

  const filteredBalances = data.balances.filter((b) => {
    if (whFilter !== 'ALL' && String(b.warehouseId) !== whFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      b.materialName.toLowerCase().includes(q) ||
      b.materialCode.toLowerCase().includes(q) ||
      b.warehouseName.toLowerCase().includes(q) ||
      b.category.toLowerCase().includes(q)
    );
  });

  const totalValuation = filteredBalances.reduce((s, b) => s + b.valuation, 0);

  const warehouseFilterOptions = [
    { value: 'ALL', label: 'All stores and sites' },
    ...data.warehouses.map((w) => ({ value: String(w.id), label: w.name, hint: w.code })),
  ];

  const warehouseSelectOptions = data.warehouses.map((w) => ({
    value: String(w.id),
    label: w.name,
    hint: w.code,
  }));

  const destWarehouseOptions = data.warehouses
    .filter((w) => String(w.id) !== txForm.warehouseId)
    .map((w) => ({
      value: String(w.id),
      label: w.name,
      hint: w.code,
    }));

  const materialOptions = data.materials.map((m) => ({
    value: String(m.id),
    label: `${m.materialCode} — ${m.name}`,
    hint: `${m.category} · ${m.unit}`,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-brand-900">Materials</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {can('inventory:transact') && (
            <button
              type="button"
              onClick={() => {
                setTxForm((f) => ({
                  ...f,
                  warehouseId: f.warehouseId || String(data.warehouses[0]?.id ?? ''),
                  materialId: f.materialId || String(data.materials[0]?.id ?? ''),
                }));
                setTxModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full whitespace-nowrap"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Stock in / out</span>
            </button>
          )}
          {can('inventory:adjust') && (
            <button
              type="button"
              onClick={() => setMatModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-brand-800 bg-white border border-brand-200 hover:bg-brand-100 rounded-full whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New material</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <FeedbackBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
      )}

      {/* Tabs + Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-brand-100 rounded-full w-fit">
          <button
            type="button"
            onClick={() => setTab('balances')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
              tab === 'balances' ? 'bg-brand-900 text-white' : 'text-ink-700 hover:text-brand-900'
            }`}
          >
            Stock now
          </button>
          <button
            type="button"
            onClick={() => setTab('ledger')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
              tab === 'ledger' ? 'bg-brand-900 text-white' : 'text-ink-700 hover:text-brand-900'
            }`}
          >
            History
          </button>
          <button
            type="button"
            onClick={() => setTab('catalog')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
              tab === 'catalog' ? 'bg-brand-900 text-white' : 'text-ink-700 hover:text-brand-900'
            }`}
          >
            Material list
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {tab === 'balances' && (
            <div className="w-56">
              <SelectDropdown
                size="sm"
                value={whFilter}
                onChange={setWhFilter}
                options={warehouseFilterOptions}
                ariaLabel="Filter by store"
              />
            </div>
          )}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-ink-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search material"
              className="pl-8 pr-3 py-2 text-xs bg-white border border-brand-200 rounded-xl text-brand-900 placeholder:text-ink-400"
            />
          </div>
          <button
            type="button"
            onClick={() => exportRowsToCsv('stock_now.csv', filteredBalances)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-brand-800 bg-white border border-brand-200 hover:bg-brand-100 rounded-full whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download</span>
          </button>
        </div>
      </div>

      {tab === 'balances' && (
        <div className="card overflow-hidden">
          <div className="px-5 py-4 border-b border-brand-100 flex items-baseline justify-between gap-3">
            <span className="text-[13px] text-ink-500">{filteredBalances.length} lines</span>
            <span className="text-lg font-semibold tabular-nums text-brand-900">{formatCurrency(totalValuation)}</span>
          </div>

          {/* Phone: one compact line per material */}
          <ul className="sm:hidden divide-y divide-brand-100">
            {filteredBalances.map((b) => {
              const isLow = b.availableQty < b.safetyStock;
              const pct = b.safetyStock > 0 ? Math.min(100, (b.availableQty / (b.safetyStock * 2)) * 100) : 100;
              return (
                <li key={b.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-brand-900 truncate">{b.materialName}</p>
                    <p className="text-xs text-ink-500 truncate">{b.warehouseName}</p>
                  </div>
                  <div className="w-28 text-right shrink-0">
                    <p className={`text-sm font-semibold tabular-nums ${isLow ? 'text-rose-600' : 'text-brand-900'}`}>
                      {formatNumber(b.availableQty)} <span className="text-xs font-normal text-ink-500">{b.unit}</span>
                    </p>
                    <div className="mt-1 h-1 bg-brand-100 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${isLow ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
                    </div>
                    {b.incomingQty > 0 && (
                      <p className="mt-1 text-[11px] font-medium text-brand-600">+{formatNumber(b.incomingQty)} coming</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Material</th>
                  <th className="py-2.5 px-3">Where</th>
                  <th className="py-2.5 px-3 text-right">In store</th>
                  <th className="py-2.5 px-3 text-right">Set aside</th>
                  <th className="py-2.5 px-3 text-right">Free to use</th>
                  <th className="py-2.5 px-3 text-right">On the way</th>
                  <th className="py-2.5 px-3 text-right">Minimum</th>
                  <th className="py-2.5 px-4 text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-50 text-xs">
                {filteredBalances.map((b) => {
                  const isLow = b.availableQty < b.safetyStock;
                  return (
                    <tr key={b.id} className="hover:bg-brand-25">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-brand-900">{b.materialName}</p>
                        <p className="text-[11px] text-ink-500">
                          <span className="">{b.materialCode}</span> · {b.category}
                        </p>
                      </td>
                      <td className="py-3 px-3">
                        <p className="text-brand-800 font-medium">{b.warehouseName}</p>
                        <p className="text-[11px] text-ink-500">{b.projectCode}</p>
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-brand-900">
                        {formatNumber(b.physicalQty)} {b.unit}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-ink-500">
                        {formatNumber(b.reservedQty)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right tabular-nums font-semibold ${
                          isLow ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatNumber(b.availableQty)} {b.unit}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums font-semibold text-brand-600">
                        {b.incomingQty > 0 ? `+${formatNumber(b.incomingQty)} ${b.unit}` : '—'}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums text-ink-500">
                        {formatNumber(b.safetyStock)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums font-semibold text-brand-900">
                        {formatCurrency(b.valuation)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">When</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Material</th>
                  <th className="py-2.5 px-3 text-right">Change</th>
                  <th className="py-2.5 px-3 text-right">Stock after</th>
                  <th className="py-2.5 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-50 text-xs">
                {data.transactions.map((t) => (
                  <tr key={t.id} className="hover:bg-brand-25">
                    <td className="py-3 px-4 tabular-nums text-ink-600 whitespace-nowrap">
                      {formatDate(t.createdAt)}
                    </td>
                    <td className="py-3 px-3 font-semibold text-brand-800 whitespace-nowrap">
                      {t.txType.replace(/_/g, ' ')}
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-brand-900">{t.materialName}</p>
                      <p className="text-[11px] text-ink-500">{t.warehouseName}</p>
                    </td>
                    <td
                      className={`py-3 px-3 text-right tabular-nums font-semibold ${
                        t.quantity >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {t.quantity >= 0 ? '+' : ''}
                      {formatNumber(t.quantity)} {t.unit}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-brand-900">
                      {formatNumber(t.balanceAfter)} {t.unit}
                    </td>
                    <td className="py-3 px-4 text-ink-600">
                      <span className=" text-brand-800 mr-1.5">{t.referenceCode || '—'}</span>
                      <span>{t.notes}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'catalog' && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-brand-100 text-xs text-ink-500">
                  <th className="py-2.5 px-4">Code</th>
                  <th className="py-2.5 px-3">Material</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Unit</th>
                  <th className="py-2.5 px-3 text-right">Minimum level</th>
                  <th className="py-2.5 px-4 text-right">Usual cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-50 text-xs">
                {data.materials.map((m) => (
                  <tr key={m.id} className="hover:bg-brand-25">
                    <td className="py-3 px-4 text-brand-800">
                      <div className="font-semibold">{m.materialCode}</div>
                      <div className="text-[11px] text-ink-500">{m.sku}</div>
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-semibold text-brand-900">{m.name}</p>
                      <p className="text-[11px] text-ink-500">
                        {m.brand || 'Standard'} · {m.specification || 'Standard construction grade'}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-ink-700">{m.category}</td>
                    <td className="py-3 px-3 text-ink-700">{m.unit}</td>
                    <td className="py-3 px-3 text-right tabular-nums text-ink-600">
                      {m.safetyStock} / {m.minStock}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold text-brand-900">
                      {formatCurrency(m.standardCost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Record Stock Transaction Modal */}
      <Modal
        open={txModalOpen}
        title="Stock in / out"
        subtitle="Every change is saved in the history and cannot be deleted. Stock can never go below zero."
        onClose={() => setTxModalOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            txMutation.mutate();
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-brand-800 mb-1">What happened? *</label>
              <SelectDropdown
                value={txForm.txType}
                onChange={(val) => setTxForm({ ...txForm, txType: val })}
                options={TX_TYPE_OPTIONS}
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Quantity *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={txForm.quantity}
                onChange={(e) => setTxForm({ ...txForm, quantity: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Store *</label>
              <SelectDropdown
                required
                value={txForm.warehouseId}
                onChange={(val) => setTxForm({ ...txForm, warehouseId: val })}
                options={warehouseSelectOptions}
                placeholder="Choose store"
              />
            </div>
            {txForm.txType === 'TRANSFER' && (
              <div className="sm:col-span-2">
                <label className="block font-semibold text-brand-800 mb-1">Move to *</label>
                <SelectDropdown
                  required
                  value={txForm.targetWarehouseId}
                  onChange={(val) => setTxForm({ ...txForm, targetWarehouseId: val })}
                  options={destWarehouseOptions}
                  placeholder="Choose store"
                />
              </div>
            )}
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Material *</label>
              <SelectDropdown
                required
                searchable
                value={txForm.materialId}
                onChange={(val) => setTxForm({ ...txForm, materialId: val })}
                options={materialOptions}
                placeholder="Choose material"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Challan / slip no.</label>
              <input
                value={txForm.referenceCode}
                onChange={(e) => setTxForm({ ...txForm, referenceCode: e.target.value })}
                placeholder="e.g. ISS-204 / T-001"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Notes</label>
              <input
                value={txForm.notes}
                onChange={(e) => setTxForm({ ...txForm, notes: e.target.value })}
                placeholder="Reason or task"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-brand-100">
            <button
              type="button"
              onClick={() => setTxModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-ink-700 border border-brand-200 rounded-xl hover:bg-brand-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={txMutation.isPending}
              className="px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
            >
              {txMutation.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </Modal>

      {/* New Material Modal */}
      <Modal
        open={matModalOpen}
        title="New material"
        onClose={() => setMatModalOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            matMutation.mutate();
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Material name *</label>
              <input
                required
                value={matForm.name}
                onChange={(e) => setMatForm({ ...matForm, name: e.target.value })}
                placeholder="e.g. Polymer Tile Adhesive C2TE (20kg)"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Category</label>
              <SelectDropdown
                searchable
                value={matForm.category}
                onChange={(val) => setMatForm({ ...matForm, category: val })}
                options={CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Unit</label>
              <SelectDropdown
                searchable
                value={matForm.unit}
                onChange={(val) => setMatForm({ ...matForm, unit: val })}
                options={UNITS.map((u) => ({ value: u, label: u }))}
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Code *</label>
              <input
                required
                value={matForm.sku}
                onChange={(e) => setMatForm({ ...matForm, sku: e.target.value })}
                placeholder="ADH-C2TE-20"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Brand</label>
              <input
                value={matForm.brand}
                onChange={(e) => setMatForm({ ...matForm, brand: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Minimum level</label>
              <input
                type="number"
                value={matForm.safetyStock}
                onChange={(e) => setMatForm({ ...matForm, safetyStock: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Usual cost</label>
              <input
                type="number"
                value={matForm.standardCost}
                onChange={(e) => setMatForm({ ...matForm, standardCost: e.target.value })}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-brand-100">
            <button
              type="button"
              onClick={() => setMatModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-ink-700 border border-brand-200 rounded-xl hover:bg-brand-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={matMutation.isPending}
              className="px-4 py-2 text-xs font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
            >
              {matMutation.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
