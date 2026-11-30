export function formatCurrency(value: number | null | undefined, currency = 'INR'): string {
  const num = Number(value ?? 0);
  if (currency === 'INR') {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(num);
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(num);
}

/** Short money for big tiles: ₹4.85 Cr, ₹51.4 L, ₹90,200. */
export function formatMoneyShort(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  const abs = Math.abs(n);
  const trim = (x: number) => x.toFixed(2).replace(/\.?0+$/, '');
  if (abs >= 1e7) return `₹${trim(n / 1e7)} Cr`;
  if (abs >= 1e5) return `₹${trim(n / 1e5)} L`;
  return formatCurrency(n);
}

export function formatNumber(value: number | null | undefined, decimals = 1): string {
  const num = Number(value ?? 0);
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: decimals,
  }).format(num);
}

export function formatDate(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function exportRowsToCsv(filename: string, rows: Array<Record<string, unknown>>) {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escapeCell = (val: unknown) => {
    const str = val === null || val === undefined ? '' : String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvLines = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escapeCell(r[h])).join(',')),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface OfflineSiteUpdate {
  id: string;
  projectId: number;
  projectName: string;
  taskId: number | null;
  progressPct: number;
  workDoneSummary: string;
  issuesReported: string;
  delayHours: number;
  photoCaption: string;
  photoDataUrl?: string;
  capturedAt: string;
}

const OFFLINE_QUEUE_KEY = 'buildpilot_offline_site_updates_v1';

export function getOfflineSiteUpdates(): OfflineSiteUpdate[] {
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as OfflineSiteUpdate[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineSiteUpdate(item: OfflineSiteUpdate) {
  const list = getOfflineSiteUpdates();
  list.unshift(item);
  window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(list));
}

export function removeOfflineSiteUpdate(id: string) {
  const list = getOfflineSiteUpdates().filter((x) => x.id !== id);
  window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(list));
}
