import React, { useState } from 'react';
import { Package, ChevronDown, Check, ShoppingCart, CheckCircle2 } from './icons.ts';
import { formatNumber } from '../lib/format.ts';
import { StatusLabel } from './UiPrimitives.tsx';

export interface BuyPlanRow {
  projectId: number;
  projectName: string;
  materialId: number;
  materialName: string;
  unit: string;
  availableStock: number;
  incomingStock: number;
  remainingRequirement: number;
  safetyStock: number;
  supplierLeadTimeDays: number;
  recommendedPurchaseQty: number;
  pendingRequestQty?: number;
  recommendedOrderDate: string | null;
  requiredArrivalDate: string | null;
  status: string;
  reason: string;
  confidence?: string;
  calculationBreakdown?: { ropFormula?: string } | null;
}

const shortDate = (iso: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—';

/**
 * The buying plan as a scannable list: one line per material with a
 * have / coming / need bar, the order-by date and one action.
 * The reasoning is one tap away instead of filling the screen.
 */
export function BuyPlanList<T extends BuyPlanRow>({
  rows,
  showProject = true,
  canRequest,
  busyKey,
  onRequest,
  onOpenRequests,
}: {
  rows: T[];
  showProject?: boolean;
  canRequest: boolean;
  /** `${projectId}-${materialId}` of the row being saved */
  busyKey?: string | null;
  onRequest: (row: T) => void;
  onOpenRequests: () => void;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);

  if (rows.length === 0) {
    return (
      <div className="card flex items-center gap-3 p-6">
        <CheckCircle2 weight="fill" className="w-7 h-7 text-emerald-500" />
        <p className="text-[15px] font-medium text-brand-900">Nothing to buy</p>
      </div>
    );
  }

  return (
    <ul className="card p-2 divide-y divide-brand-100">
      {rows.map((f) => {
        const key = `${f.projectId}-${f.materialId}`;
        const open = openKey === key;
        const scale = Math.max(1, f.remainingRequirement, f.availableStock + f.incomingStock);
        const pct = (v: number) => `${Math.min(100, (v / scale) * 100)}%`;
        const waiting = (f.pendingRequestQty ?? 0) > 0;
        const needsBuy = f.recommendedPurchaseQty > 0;

        return (
          <li key={key} className="px-2 lg:px-3 py-3">
            <div className="flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-5">
              {/* What */}
              <div className="flex items-center gap-3 min-w-0 lg:w-[30%]">
                <span className="w-11 h-11 rounded-full bg-brand-50 text-brand-900 flex items-center justify-center shrink-0">
                  <Package className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-brand-900 truncate">{f.materialName}</p>
                  {showProject && <p className="text-[13px] text-ink-500 truncate">{f.projectName}</p>}
                </div>
              </div>

              {/* Have / coming / need */}
              <div className="lg:flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2 text-[13px]">
                  <span className="text-brand-900 font-semibold tabular-nums">
                    {formatNumber(f.availableStock)}
                    {f.incomingStock > 0 && (
                      <span className="text-brand-500"> + {formatNumber(f.incomingStock)}</span>
                    )}
                  </span>
                  <span className="text-ink-500 tabular-nums">
                    of {formatNumber(f.remainingRequirement)} {f.unit}
                  </span>
                </div>
                <div
                  className="mt-1.5 h-2 bg-brand-100 rounded-full overflow-hidden flex gap-px"
                  role="img"
                  aria-label={`${formatNumber(f.availableStock)} in stock, ${formatNumber(f.incomingStock)} on the way, ${formatNumber(f.remainingRequirement)} ${f.unit} needed`}
                >
                  <div className="h-full bg-brand-900 rounded-full" style={{ width: pct(f.availableStock) }} />
                  {f.incomingStock > 0 && (
                    <div className="h-full bg-brand-400 rounded-full" style={{ width: pct(f.incomingStock) }} />
                  )}
                </div>
              </div>

              {/* When + action */}
              <div className="flex items-center justify-between lg:justify-end gap-2 lg:w-[34%] shrink-0">
                {needsBuy ? (
                  <span className="px-2.5 h-7 inline-flex items-center rounded-full bg-brand-100 text-[13px] text-brand-900 whitespace-nowrap">
                    <span className="text-ink-500 mr-1">by</span>
                    <span className="font-semibold">{shortDate(f.recommendedOrderDate)}</span>
                  </span>
                ) : (
                  <StatusLabel status={f.status} />
                )}

                <div className="flex items-center gap-1.5">
                  {waiting ? (
                    <button
                      type="button"
                      onClick={onOpenRequests}
                      className="inline-flex items-center gap-1.5 px-3 h-9 rounded-full bg-amber-50 text-amber-700 text-[13px] font-medium whitespace-nowrap"
                    >
                      <Check weight="bold" className="w-3.5 h-3.5" />
                      Requested
                    </button>
                  ) : needsBuy && canRequest ? (
                    <button
                      type="button"
                      onClick={() => onRequest(f)}
                      disabled={!!busyKey}
                      className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-brand-900 hover:bg-brand-800 text-white text-[13px] font-semibold whitespace-nowrap disabled:opacity-50"
                    >
                      <ShoppingCart className="w-4 h-4" />
                      {busyKey === key ? '…' : `${formatNumber(f.recommendedPurchaseQty)} ${f.unit}`}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setOpenKey(open ? null : key)}
                    aria-expanded={open}
                    aria-label={`Why, for ${f.materialName}`}
                    className="w-9 h-9 flex items-center justify-center rounded-full text-ink-500 hover:bg-brand-100"
                  >
                    <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
                  </button>
                </div>
              </div>
            </div>

            {open && (
              <div className="mt-3 lg:ml-14 p-4 bg-brand-50 rounded-2xl animate-rise">
                <p className="text-sm text-brand-900 leading-relaxed">{f.reason}</p>
                <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                  <div>
                    <dt className="text-ink-500">Needed on site</dt>
                    <dd className="font-semibold text-brand-900">{shortDate(f.requiredArrivalDate)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-500">Delivery takes</dt>
                    <dd className="font-semibold text-brand-900">{f.supplierLeadTimeDays} days</dd>
                  </div>
                  <div>
                    <dt className="text-ink-500">Keep at least</dt>
                    <dd className="font-semibold text-brand-900">
                      {formatNumber(f.safetyStock)} {f.unit}
                    </dd>
                  </div>
                  {f.calculationBreakdown?.ropFormula && (
                    <div>
                      <dt className="text-ink-500">Reorder level</dt>
                      <dd className="font-semibold text-brand-900 tabular-nums">{f.calculationBreakdown.ropFormula}</dd>
                    </div>
                  )}
                </dl>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
