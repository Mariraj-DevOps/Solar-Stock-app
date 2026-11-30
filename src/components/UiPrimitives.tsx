import React, { useEffect } from 'react';
import { X, CheckCircle2, AlertCircle, Info } from './icons.ts';

export { SelectDropdown } from './SelectDropdown.tsx';
export type { DropdownOption } from './SelectDropdown.tsx';

// Plain words for the codes stored in the database
const STATUS_WORDS: Record<string, string> = {
  CRITICAL_SHORTAGE: 'Running short',
  ORDER_SOON: 'Order soon',
  COVERED: 'Enough',
  EXCESS_STOCK: 'Too much',
  PENDING_APPROVAL: 'Needs approval',
  CONVERTED_TO_PO: 'Ordered',
  SENT: 'Sent',
  PARTIALLY_RECEIVED: 'Part received',
  RECEIVED: 'Received',
  OVERDUE: 'Late',
  UNVERIFIED: 'To check',
  VERIFIED: 'Checked',
  CRITICAL: 'Urgent',
  AT_RISK: 'At risk',
  UNDERSTAFFED: 'Short of workers',
  ALLOCATED: 'Staffed',
  STANDBY_MATERIAL: 'Waiting for material',
  IN_PROGRESS: 'In progress',
  NOT_STARTED: 'Not started',
  ON_HOLD: 'On hold',
  AWAITING_APPROVAL: 'Awaiting approval',
  READY_TO_START: 'Ready',
};

const GOOD = ['ACTIVE', 'COMPLETED', 'APPROVED', 'VERIFIED', 'RECEIVED', 'COVERED', 'ALLOCATED', 'CONVERTED_TO_PO', 'ANALYZED'];
const BAD = ['DELAYED', 'CRITICAL_SHORTAGE', 'CRITICAL', 'OVERDUE', 'REJECTED', 'AT_RISK', 'UNDERSTAFFED', 'FAILED'];
const WAIT = ['PLANNING', 'IN_PROGRESS', 'PARTIALLY_RECEIVED', 'ORDER_SOON', 'WARNING', 'PENDING_APPROVAL', 'UNVERIFIED', 'SENT', 'STANDBY_MATERIAL', 'EXCESS_STOCK', 'AWAITING_APPROVAL'];

export function statusTone(status: string): 'good' | 'bad' | 'wait' | 'idle' {
  const norm = status.toUpperCase();
  if (GOOD.includes(norm)) return 'good';
  if (BAD.includes(norm)) return 'bad';
  if (WAIT.includes(norm)) return 'wait';
  return 'idle';
}

export function statusWord(status: string): string {
  const norm = status.toUpperCase();
  return (
    STATUS_WORDS[norm] ??
    norm
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/^\w/, (c) => c.toUpperCase())
  );
}

const TONE_CLASS = {
  good: 'bg-emerald-50 text-emerald-700',
  bad: 'bg-rose-50 text-rose-700',
  wait: 'bg-amber-50 text-amber-700',
  idle: 'bg-brand-100 text-ink-600',
};
const DOT_CLASS = {
  good: 'bg-emerald-500',
  bad: 'bg-rose-500',
  wait: 'bg-amber-500',
  idle: 'bg-ink-400',
};

/** A soft coloured pill: dot + one or two plain words. */
export const StatusLabel: React.FC<{ status: string }> = ({ status }) => {
  const tone = statusTone(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 pl-2 pr-2.5 h-6 rounded-full text-xs font-medium whitespace-nowrap ${TONE_CLASS[tone]}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${DOT_CLASS[tone]}`} aria-hidden="true" />
      {statusWord(status)}
    </span>
  );
};

/** Circular progress with the number in the middle. */
export const ProgressRing: React.FC<{
  value: number;
  size?: number;
  stroke?: number;
  tone?: 'accent' | 'bad' | 'light';
  children?: React.ReactNode;
  label?: string;
}> = ({ value, size = 64, stroke = 6, tone = 'accent', children, label }) => {
  const pct = Math.min(100, Math.max(0, value));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const track = tone === 'light' ? 'rgb(255 255 255 / 0.22)' : 'var(--color-brand-100)';
  const bar = tone === 'light' ? '#fff' : tone === 'bad' ? '#e11d48' : 'var(--color-brand-600)';
  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={bar}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
};

/** Centered dialog on a computer, bottom sheet on a phone. */
export const Modal: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}> = ({ open, title, onClose, children, maxWidthClass = 'max-w-2xl' }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-brand-900/40 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="absolute inset-0" onClick={onClose} />
      <div
        className={`relative w-full ${maxWidthClass} bg-white rounded-t-[28px] sm:rounded-[28px] shadow-float max-h-[92vh] flex flex-col animate-sheet-up sm:animate-rise`}
      >
        <div className="flex items-center justify-between gap-4 pl-6 pr-4 pt-5 pb-3 shrink-0">
          <h2 className="text-lg font-semibold text-brand-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center text-ink-600 bg-brand-100 hover:bg-brand-200 rounded-full transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div
          className="px-6 pb-6 overflow-y-auto"
          style={{ paddingBottom: 'calc(1.5rem + env(safe-area-inset-bottom))' }}
        >
          {children}
        </div>
      </div>
    </div>
  );
};

export const EmptyState: React.FC<{
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ title, description, actionLabel, onAction }) => (
  <div className="card py-12 px-6 text-center">
    <p className="text-base font-semibold text-brand-900">{title}</p>
    {description && <p className="text-sm text-ink-500 mt-1 max-w-sm mx-auto">{description}</p>}
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-5 px-5 h-11 text-sm font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full transition-colors whitespace-nowrap"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div className="space-y-4 animate-pulse" role="status" aria-label="Loading">
    <div className="h-8 w-56 bg-brand-150 rounded-full" />
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-28 bg-white/70 rounded-3xl" />
      ))}
    </div>
    <div className="card p-5 space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-10 bg-brand-50 rounded-2xl" />
      ))}
    </div>
  </div>
);

/** One-line message: what happened, with a close button. */
export const FeedbackBanner: React.FC<{
  type: 'success' | 'error' | 'info';
  message: string;
  onDismiss?: () => void;
}> = ({ type, message, onDismiss }) => {
  const Icon = type === 'error' ? AlertCircle : type === 'success' ? CheckCircle2 : Info;
  const tone =
    type === 'error' ? 'text-rose-400' : type === 'success' ? 'text-emerald-400' : 'text-brand-300';
  return (
    <div
      className="flex items-center gap-3 pl-4 pr-2 py-2 min-h-12 text-sm font-medium bg-brand-900 text-white rounded-2xl shadow-card animate-rise"
      role={type === 'error' ? 'alert' : 'status'}
    >
      <Icon weight="fill" className={`w-5 h-5 shrink-0 ${tone}`} />
      <span className="flex-1 min-w-0">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="w-8 h-8 flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 rounded-full shrink-0"
          aria-label="Dismiss"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
