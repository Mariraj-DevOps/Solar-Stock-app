import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Wifi, WifiOff, UploadCloud, Camera } from '../components/icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  getOfflineSiteUpdates,
  saveOfflineSiteUpdate,
  removeOfflineSiteUpdate,
  OfflineSiteUpdate,
  formatDate,
} from '../lib/format.ts';
import { FeedbackBanner, LoadingSkeleton, SelectDropdown } from '../components/UiPrimitives.tsx';

interface SimpleProject {
  id: number;
  projectCode: string;
  name: string;
  siteAddress: string;
}

export const SiteOpsPage: React.FC = () => {
  const { apiFetch, can } = useAuth();
  const qc = useQueryClient();

  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [offlineQueue, setOfflineQueue] = useState<OfflineSiteUpdate[]>(() => getOfflineSiteUpdates());
  const [projectId, setProjectId] = useState('');
  const [progressPct, setProgressPct] = useState('50');
  const [workDoneSummary, setWorkDoneSummary] = useState('');
  const [issuesReported, setIssuesReported] = useState('');
  const [delayHours, setDelayHours] = useState('0');
  const [photoCaption, setPhotoCaption] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; msg: string } | null>(null);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const { data: projects = [], isLoading } = useQuery<SimpleProject[]>({
    queryKey: ['projects'],
    queryFn: () => apiFetch<SimpleProject[]>('/api/projects'),
  });

  useEffect(() => {
    if (!projectId && projects.length > 0) {
      setProjectId(String(projects[0].id));
    }
  }, [projects, projectId]);

  const submitMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/projects/${projectId}/progress`, {
        method: 'POST',
        body: JSON.stringify({
          progressPct: Number(progressPct),
          workDoneSummary,
          issuesReported,
          delayHours: Number(delayHours),
          photoCaption,
          photoDataUrl,
          syncedFromOffline: false,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setWorkDoneSummary('');
      setIssuesReported('');
      setDelayHours('0');
      setPhotoCaption('');
      setPhotoDataUrl(undefined);
      setFeedback({ type: 'success', msg: 'Site update sent.' });
    },
    onError: () => {
      queueOffline();
    },
  });

  const queueOffline = () => {
    const proj = projects.find((p) => String(p.id) === projectId);
    const item: OfflineSiteUpdate = {
      id: `off-${Date.now()}`,
      projectId: Number(projectId),
      projectName: proj?.name ?? 'Site',
      taskId: null,
      progressPct: Number(progressPct),
      workDoneSummary,
      issuesReported,
      delayHours: Number(delayHours),
      photoCaption,
      photoDataUrl,
      capturedAt: new Date().toISOString(),
    };
    saveOfflineSiteUpdate(item);
    setOfflineQueue(getOfflineSiteUpdates());
    setWorkDoneSummary('');
    setIssuesReported('');
    setPhotoDataUrl(undefined);
    setFeedback({
      type: 'info',
      msg: 'Saved safely to offline device queue. Tap "Sync Offline Updates" when internet returns.',
    });
  };

  const syncOfflineQueue = async () => {
    if (!isOnline || offlineQueue.length === 0) return;
    setSyncing(true);
    let syncedCount = 0;
    for (const item of offlineQueue) {
      try {
        await apiFetch(`/api/projects/${item.projectId}/progress`, {
          method: 'POST',
          body: JSON.stringify({
            taskId: item.taskId,
            progressPct: item.progressPct,
            workDoneSummary: item.workDoneSummary,
            issuesReported: item.issuesReported,
            delayHours: item.delayHours,
            photoCaption: item.photoCaption,
            photoDataUrl: item.photoDataUrl,
            syncedFromOffline: true,
          }),
        });
        removeOfflineSiteUpdate(item.id);
        syncedCount++;
      } catch {
        break;
      }
    }
    setOfflineQueue(getOfflineSiteUpdates());
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    setSyncing(false);
    setFeedback({
      type: syncedCount > 0 ? 'success' : 'error',
      msg: syncedCount > 0 ? `${syncedCount} saved update(s) sent.` : 'Could not send. Check your internet and try again.',
    });
  };

  const handlePhotoSelect = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPhotoDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  if (isLoading) return <LoadingSkeleton rows={5} />;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-brand-900">Site update</h1>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold">
          {isOnline ? (
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <Wifi className="w-4 h-4" /> Online
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-amber-700">
              <WifiOff className="w-4 h-4" /> No internet
            </span>
          )}
        </div>
      </div>

      {feedback && (
        <FeedbackBanner type={feedback.type} message={feedback.msg} onDismiss={() => setFeedback(null)} />
      )}

      {offlineQueue.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-semibold text-amber-900">
              {offlineQueue.length} update(s) saved on this phone, not sent yet
            </p>
            <p className="text-amber-800 mt-0.5">
              They will not be lost. Send them when you have internet.
            </p>
          </div>
          <button
            type="button"
            disabled={!isOnline || syncing}
            onClick={syncOfflineQueue}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 rounded-xl whitespace-nowrap"
          >
            <UploadCloud className="w-4 h-4" />
            <span>{syncing ? 'Sending…' : 'Send now'}</span>
          </button>
        </div>
      )}

      {can('site:update') ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!isOnline) {
              queueOffline();
            } else {
              submitMutation.mutate();
            }
          }}
          className="card p-4 sm:p-6 space-y-4 text-sm"
        >
          <h2 className="text-sm font-semibold text-brand-900">Today's report</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Project *</label>
              <SelectDropdown
                required
                value={projectId}
                onChange={setProjectId}
                options={projects.map((p) => ({
                  value: String(p.id),
                  label: `${p.projectCode} — ${p.name}`,
                  hint: p.siteAddress,
                }))}
                placeholder="Choose project"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">How much is done (%) *</label>
              <input
                type="number"
                min="0"
                max="100"
                required
                value={progressPct}
                onChange={(e) => setProgressPct(e.target.value)}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Hours lost to delays</label>
              <input
                type="number"
                min="0"
                value={delayHours}
                onChange={(e) => setDelayHours(e.target.value)}
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Work done today *</label>
              <textarea
                rows={3}
                required
                value={workDoneSummary}
                onChange={(e) => setWorkDoneSummary(e.target.value)}
                placeholder="e.g. Second floor slab concrete poured"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-brand-800 mb-1">Any problems?</label>
              <input
                value={issuesReported}
                onChange={(e) => setIssuesReported(e.target.value)}
                placeholder="e.g. cement not delivered, mixer broken"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25 text-sm"
              />
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Photo</label>
              <label className="flex items-center justify-center gap-2 px-3.5 py-2.5 border border-dashed border-brand-300 bg-brand-50 text-brand-800 font-medium rounded-xl cursor-pointer hover:bg-brand-100 transition-colors">
                <Camera className="w-4 h-4 text-brand-600" />
                <span>{photoDataUrl ? 'Photo added (tap to change)' : 'Take or choose a photo'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => handlePhotoSelect(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
            <div>
              <label className="block font-semibold text-brand-800 mb-1">Photo note</label>
              <input
                value={photoCaption}
                onChange={(e) => setPhotoCaption(e.target.value)}
                placeholder="What does the photo show?"
                className="w-full px-3.5 py-2.5 border border-brand-150 rounded-2xl bg-brand-25 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-brand-100">
            <button
              type="button"
              onClick={queueOffline}
              disabled={!workDoneSummary.trim()}
              className="px-4 h-12 text-sm font-semibold text-brand-800 border border-brand-200 hover:bg-brand-50 rounded-full"
            >
              Save for later
            </button>
            <button
              type="submit"
              disabled={submitMutation.isPending}
              className="px-5 h-12 text-sm font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full flex-1 sm:flex-none"
            >
              {submitMutation.isPending ? 'Sending…' : isOnline ? 'Send update' : 'Save on phone'}
            </button>
          </div>
        </form>
      ) : (
        <FeedbackBanner type="info" message="Your role cannot send site updates. Ask your admin if you need this." />
      )}

      {offlineQueue.length > 0 && (
        <div className="card overflow-hidden divide-y divide-brand-50">
          <div className="px-5 py-3 text-xs font-semibold text-brand-800 bg-brand-50">Saved on this phone</div>
          {offlineQueue.map((item) => (
            <div key={item.id} className="px-5 py-3 text-xs flex items-center justify-between">
              <div>
                <p className="font-semibold text-brand-900">{item.projectName}</p>
                <p className="text-ink-600">{item.workDoneSummary}</p>
                <p className="text-[11px] text-ink-500">Captured {formatDate(item.capturedAt)}</p>
              </div>
              <span className=" font-semibold text-amber-700">{item.progressPct}%</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
