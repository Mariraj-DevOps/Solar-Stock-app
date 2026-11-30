import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_LABELS, UserRole } from '../lib/rbac.ts';
import { formatDate } from '../lib/format.ts';
import { Check, Upload, Trash2 } from '../components/icons.ts';
import { applyBrandColor, DEFAULT_BRAND_COLOR, isValidHexColor } from '../lib/brand.ts';
import { CompanyMark } from '../components/BrandMark.tsx';
import {
  LoadingSkeleton,
  FeedbackBanner,
  SelectDropdown,
} from '../components/UiPrimitives.tsx';

const ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'COMPANY_ADMIN',
  'PROJECT_MANAGER',
  'SITE_SUPERVISOR',
  'STOREKEEPER',
  'PROCUREMENT_MANAGER',
  'ENGINEER',
];

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }));

const COLOR_CHOICES = [
  { name: 'Purple', value: DEFAULT_BRAND_COLOR },
  { name: 'Blue', value: '#1D4ED8' },
  { name: 'Teal', value: '#0F766E' },
  { name: 'Green', value: '#15803D' },
  { name: 'Orange', value: '#C2410C' },
  { name: 'Red', value: '#B91C1C' },
  { name: 'Charcoal', value: '#334155' },
];

const SERVICE_NAMES: Record<string, string> = {
  storage: 'File storage',
  pushNotifications: 'Phone notifications',
  emailNotifications: 'Email',
  maps: 'Maps',
};

/** Shrinks any chosen image to a small PNG so it always fits and loads fast. */
function fileToLogoDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 256;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      URL.revokeObjectURL(url);
      if (!ctx) return reject(new Error('This browser cannot read the image.'));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file is not an image we can read. Try a PNG or JPG.'));
    };
    img.src = url;
  });
}

export const TeamSettingsPage: React.FC = () => {
  const { apiFetch, adapters, user: currentUser, company, refreshProfile, can } = useAuth();
  const allowed = can('users:manage');
  const qc = useQueryClient();
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: team = [], isLoading } = useQuery<any[]>({
    queryKey: ['users'],
    queryFn: () => apiFetch('/api/users'),
    enabled: allowed,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: logs = [] } = useQuery<any[]>({
    queryKey: ['audit-logs'],
    queryFn: () => apiFetch('/api/audit-logs'),
    enabled: allowed,
  });

  const updateRoleMutation = useMutation({
    mutationFn: (args: { id: number; role: string }) =>
      apiFetch(`/api/users/${args.id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: args.role }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
      setFeedback({ type: 'success', msg: 'Role changed. It applies the next time they open the app.' });
    },
    onError: (err) => setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'The role could not be changed.' }),
  });

  // ── Company name, colour and logo ──
  const [companyName, setCompanyName] = useState(company?.name ?? '');
  const [brandColor, setBrandColor] = useState(company?.brandColor || DEFAULT_BRAND_COLOR);
  const [logoUrl, setLogoUrl] = useState<string | null>(company?.logoUrl ?? null);

  const savedColor = company?.brandColor || DEFAULT_BRAND_COLOR;
  const brandingChanged =
    companyName.trim() !== (company?.name ?? '') ||
    brandColor.toUpperCase() !== savedColor.toUpperCase() ||
    logoUrl !== (company?.logoUrl ?? null);

  // Show the chosen colour straight away; go back to the saved one on leaving without saving
  useEffect(() => {
    if (isValidHexColor(brandColor)) applyBrandColor(brandColor);
  }, [brandColor]);
  useEffect(() => () => applyBrandColor(savedColor), [savedColor]);

  const saveCompanyMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/company', {
        method: 'PATCH',
        body: JSON.stringify({
          name: companyName.trim(),
          brandColor: brandColor.toUpperCase() === DEFAULT_BRAND_COLOR ? null : brandColor,
          logoUrl,
        }),
      }),
    onSuccess: async () => {
      await refreshProfile();
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
      setFeedback({ type: 'success', msg: 'Company details saved. Everyone in your company will see the new look.' });
    },
    onError: (err) =>
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Company details could not be saved.' }),
  });

  const onLogoPicked = async (file: File | null) => {
    if (!file) return;
    try {
      setLogoUrl(await fileToLogoDataUrl(file));
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'The logo could not be read.' });
    }
  };

  if (!allowed) {
    return <FeedbackBanner type="info" message="Only company admins can open Settings." />;
  }
  if (isLoading) return <LoadingSkeleton rows={6} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-brand-900">Settings</h1>
      </div>

      {feedback && (
        <FeedbackBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
      )}

      {/* Company look */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveCompanyMutation.mutate();
        }}
        className="card p-5 space-y-5"
      >
        <div>
          <h2 className="text-base font-semibold text-brand-900">Company</h2>
          <p className="text-sm text-ink-500">Shown to everyone in your company, in the menu and on reports.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label htmlFor="company-name" className="block text-sm font-semibold text-brand-800 mb-1.5">
              Company name
            </label>
            <input
              id="company-name"
              required
              minLength={2}
              maxLength={80}
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3.5 h-11 border border-brand-150 rounded-2xl bg-brand-25 text-sm"
            />
          </div>

          <div>
            <p className="block text-sm font-semibold text-brand-800 mb-1.5">Logo</p>
            <div className="flex items-center gap-3">
              <CompanyMark name={companyName} logoUrl={logoUrl} className="w-11 h-11" />
              <label className="inline-flex items-center gap-1.5 px-3.5 h-11 text-sm font-semibold text-brand-800 bg-white border border-brand-200 hover:bg-brand-50 rounded-full cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>{logoUrl ? 'Change' : 'Upload'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => {
                    onLogoPicked(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
              </label>
              {logoUrl && (
                <button
                  type="button"
                  onClick={() => setLogoUrl(null)}
                  className="inline-flex items-center gap-1.5 px-3 h-11 text-sm font-semibold text-ink-600 hover:text-rose-700 rounded-xl"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div>
          <p className="block text-sm font-semibold text-brand-800 mb-2">Colour</p>
          <div className="flex flex-wrap items-center gap-2.5">
            {COLOR_CHOICES.map((c) => {
              const selected = brandColor.toUpperCase() === c.value.toUpperCase();
              return (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setBrandColor(c.value)}
                  aria-label={c.name}
                  aria-pressed={selected}
                  title={c.name}
                  className={`w-10 h-10 rounded-full flex items-center justify-center text-white ring-offset-2 ${
                    selected ? 'ring-2 ring-brand-600' : ''
                  }`}
                  style={{ backgroundColor: c.value }}
                >
                  {selected && <Check className="w-4 h-4" />}
                </button>
              );
            })}
            <label className="inline-flex items-center gap-2 pl-2 text-sm text-ink-600">
              <span>Other</span>
              <input
                type="color"
                value={brandColor}
                onChange={(e) => setBrandColor(e.target.value)}
                aria-label="Pick another colour"
                className="w-10 h-10 p-0 border border-brand-200 rounded-lg bg-white cursor-pointer"
              />
            </label>
          </div>
          <p className="text-xs text-ink-500 mt-2">
            The app changes colour as you choose, so you can see it before saving. Very light colours are darkened a little so text stays readable.
          </p>
        </div>

        <div className="flex items-center justify-end gap-3 pt-4 border-t border-brand-100">
          {brandingChanged && <span className="text-sm text-ink-500">Not saved yet</span>}
          <button
            type="submit"
            disabled={!brandingChanged || saveCompanyMutation.isPending}
            className="px-5 h-11 text-sm font-semibold text-white bg-brand-900 hover:bg-brand-800 disabled:opacity-50 rounded-full"
          >
            {saveCompanyMutation.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>

      {/* Team and roles */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-brand-100 bg-brand-50">
          <h2 className="text-sm font-semibold text-brand-900">Team</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-brand-100 text-xs text-ink-500">
                <th className="py-2.5 px-4">Name</th>
                <th className="py-2.5 px-3">Email</th>
                <th className="py-2.5 px-3">Role now</th>
                <th className="py-2.5 px-4 text-right w-56">Change role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {team.map((u) => (
                <tr key={u.id} className="hover:bg-brand-25">
                  <td className="py-3 px-4 font-semibold text-brand-900">
                    {u.fullName} {u.id === currentUser?.id ? '(you)' : ''}
                  </td>
                  <td className="py-3 px-3 text-ink-600">{u.email}</td>
                  <td className="py-3 px-3 text-brand-800 font-medium">
                    {u.role in ROLE_LABELS ? ROLE_LABELS[u.role as UserRole] : u.role}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="w-48 ml-auto">
                      <SelectDropdown
                        size="sm"
                        align="right"
                        value={u.role}
                        disabled={u.id === currentUser?.id}
                        onChange={(val) => updateRoleMutation.mutate({ id: u.id, role: val })}
                        options={ROLE_OPTIONS}
                        ariaLabel={`Role for ${u.fullName}`}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* External Service Adapters Status */}
      {adapters && (
        <div className="card p-5 space-y-3">
          <h2 className="text-sm font-semibold text-brand-900">Connected services</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {Object.entries(adapters).map(([key, cfg]) => (
              <div key={key} className="p-4 bg-brand-25 border border-brand-150 rounded-xl space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-brand-900">
                    {SERVICE_NAMES[key] ?? key} <span className="font-normal text-ink-500">· {cfg.provider}</span>
                  </span>
                  <span className={`text-xs font-semibold ${cfg.configured ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {cfg.configured ? 'Connected' : 'Not set up'}
                  </span>
                </div>
                <p className="text-ink-600 leading-relaxed">{cfg.setupNote}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Audit Trail */}
      <div className="card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-brand-100 bg-brand-50">
          <h2 className="text-sm font-semibold text-brand-900">Activity log</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-brand-100 text-xs text-ink-500">
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-3">Who</th>
                <th className="py-2.5 px-3">What</th>
                <th className="py-2.5 px-4">On</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {logs.slice(0, 15).map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 px-4 text-ink-500">{formatDate(l.createdAt)}</td>
                  <td className="py-2.5 px-3 text-ink-700">{l.userEmail}</td>
                  <td className="py-2.5 px-3 font-semibold text-brand-800">
                    {String(l.action).replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c: string) => c.toUpperCase())}
                  </td>
                  <td className="py-2.5 px-4 text-ink-600">
                    {l.entityType} {l.entityId ? `#${l.entityId}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
