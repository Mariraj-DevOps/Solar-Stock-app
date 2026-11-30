import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Sparkles,
  X,
  Send,
  Microphone,
  Paperclip,
  ShoppingCart,
  Truck,
  Clock,
  Package,
  HardHat,
  FileText,
  Check,
  ArrowUpRight,
  AlertTriangle,
  type IconType,
} from './icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { formatCurrency, formatNumber } from '../lib/format.ts';
import { ProgressRing, StatusLabel } from './UiPrimitives.tsx';

/* ───────────── Types shared with the server (src/server/gemini.ts) ───────────── */

type QuickKind = 'buy' | 'late' | 'deadline' | 'stock' | 'today';

interface BuyItem {
  projectId: number;
  projectName: string;
  materialId: number;
  materialName: string;
  unit: string;
  have: number;
  incoming: number;
  need: number;
  buyQty: number;
  orderBy: string | null;
  neededBy: string | null;
  status: string;
  pendingRequestQty: number;
  supplierId: number | null;
  reason: string;
  calculationBreakdown: unknown;
}

interface DocData {
  summary?: string | null;
  boqItems?: Array<{ description?: string; quantity?: number; unit?: string }>;
  materials?: Array<{ name?: string; quantity?: number; unit?: string }>;
  scheduleMilestones?: Array<{ activity?: string; plannedStart?: string; plannedEnd?: string }>;
  verificationWarnings?: string[];
  error?: string;
}

type Block =
  | { type: 'buy'; items: BuyItem[] }
  | { type: 'orders'; items: Array<{ poNumber: string; supplier: string; project: string; expected: string; status: string; late: boolean; amount: number }> }
  | { type: 'stock'; items: Array<{ material: string; where: string; free: number; min: number; unit: string; low: boolean }> }
  | { type: 'deadline'; items: Array<{ projectId: number; projectName: string; progress: number; deadline: string; forecast: string; onTime: boolean; slipDays: number; delayedTasks: number }> }
  | { type: 'tasks'; items: Array<{ project: string; name: string; start: string; end: string; progress: number; status: string }> }
  | { type: 'suppliers'; items: Array<{ name: string; days: number; onTime: number }> }
  | { type: 'request-created'; prNumber: string; material: string; qty: number; unit: string }
  | { type: 'document'; projectId: number; title: string; status: string; data: DocData | null };

interface Message {
  role: 'user' | 'model';
  text: string;
  blocks?: Block[];
  file?: string;
}

const QUICK: Array<{ kind: QuickKind; label: string; icon: IconType }> = [
  { kind: 'buy', label: 'What to buy', icon: ShoppingCart },
  { kind: 'late', label: 'Late deliveries', icon: Truck },
  { kind: 'deadline', label: 'On time?', icon: Clock },
  { kind: 'stock', label: 'Low stock', icon: Package },
  { kind: 'today', label: 'On site today', icon: HardHat },
];

const DOC_TYPES = [
  { value: 'BOQ', label: 'BOQ' },
  { value: 'STRUCTURAL_BLUEPRINT', label: 'Drawing' },
  { value: 'WORK_ORDER', label: 'Work order' },
  { value: 'QUOTATION', label: 'Quote' },
  { value: 'INVOICE', label: 'Invoice' },
];

const shortDate = (iso: string | null | undefined) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
    : '—';

/* ───────────── The assistant ───────────── */

export const AiAssistant: React.FC<{
  open: boolean;
  onClose: () => void;
  projectId?: number;
  projectName?: string;
  projects: Array<{ id: number; name: string }>;
  /** A question typed in the search bar; sent as soon as the panel opens. */
  initialPrompt?: string;
}> = ({ open, onClose, projectId, projectName, projects, initialPrompt }) => {
  const { apiFetch, can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState<false | 'thinking' | 'reading'>(false);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);

  // A file waiting to be read: the user picks its type (and project, if none is open)
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [docType, setDocType] = useState('BOQ');
  const [docProjectId, setDocProjectId] = useState<number | undefined>(projectId);

  const feedRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const sentPromptRef = useRef<string | undefined>(undefined);

  const canAttach = can('documents:write');
  const SpeechRecognitionImpl =
    typeof window !== 'undefined'
      ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
      : undefined;

  // Fresh conversation when the user moves to another project
  useEffect(() => {
    setMessages([]);
    setError(null);
    setPendingFile(null);
    setDocProjectId(projectId);
  }, [projectId]);

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy, pendingFile]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const call = async (body: Record<string, unknown>, shown: string) => {
    if (busy) return;
    setError(null);
    const history = messages.filter((m) => m.text).map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, { role: 'user', text: shown }]);
    setInput('');
    setBusy('thinking');
    try {
      const res = await apiFetch<{ reply: string; blocks?: Block[] }>('/api/ai/supervisor', {
        method: 'POST',
        body: JSON.stringify({ ...body, projectId, history }),
      });
      setMessages((prev) => [...prev, { role: 'model', text: res.reply, blocks: res.blocks }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The assistant could not be reached.');
    } finally {
      setBusy(false);
    }
  };

  const ask = (text: string) => {
    const t = text.trim();
    if (t.length >= 2) call({ message: t }, t);
  };
  const quick = (q: (typeof QUICK)[number]) => call({ quick: q.kind }, q.label);

  // A question handed over from the search bar
  useEffect(() => {
    if (open && initialPrompt && sentPromptRef.current !== initialPrompt) {
      sentPromptRef.current = initialPrompt;
      ask(initialPrompt);
    }
    if (!open) sentPromptRef.current = undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPrompt]);

  const readDocument = async () => {
    if (!pendingFile || !docProjectId || busy) return;
    const file = pendingFile;
    const typeLabel = DOC_TYPES.find((d) => d.value === docType)?.label ?? 'File';
    setPendingFile(null);
    setError(null);
    setMessages((prev) => [...prev, { role: 'user', text: `Read this ${typeLabel === 'BOQ' ? 'BOQ' : typeLabel.toLowerCase()}`, file: file.name }]);
    setBusy('reading');
    try {
      const fd = new FormData();
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      fd.append('category', docType);
      fd.append('runAiExtraction', 'true');
      fd.append('file', file);
      const doc = await apiFetch<{ title: string; extractionStatus: string; extractedData: DocData | null }>(
        `/api/projects/${docProjectId}/documents`,
        { method: 'POST', body: fd }
      );
      qc.invalidateQueries({ queryKey: ['project-workspace', docProjectId] });
      const failed = doc.extractionStatus !== 'ANALYZED';
      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: failed
            ? 'Saved to the project, but I could not read it.'
            : 'Here is what I found. An engineer needs to check it before it is used.',
          blocks: [{ type: 'document', projectId: docProjectId, title: doc.title, status: doc.extractionStatus, data: doc.extractedData }],
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The file could not be uploaded.');
    } finally {
      setBusy(false);
    }
  };

  const startListening = () => {
    if (!SpeechRecognitionImpl || listening) return;
    const rec = new SpeechRecognitionImpl();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      const said = e.results[0]?.[0]?.transcript ?? '';
      if (said) ask(said);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  };

  if (!open) return null;

  const scope = projectName ?? 'All projects';
  const started = messages.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex justify-end no-print" role="dialog" aria-modal="true" aria-label="AI assistant">
      <div className="absolute inset-0 bg-brand-900/30 backdrop-blur-sm" onClick={onClose} />

      <div className="relative w-full sm:w-[440px] sm:m-3 bg-canvas sm:rounded-[32px] shadow-float flex flex-col overflow-hidden animate-sheet-in">
        {/* Header */}
        <div className="flex items-center gap-3 pl-5 pr-3 h-16 shrink-0">
          <Orb size={32} active={!!busy} />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-brand-900 leading-tight">Assistant</p>
            <p className="text-xs text-ink-500 truncate">{scope}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 flex items-center justify-center rounded-full bg-white text-brand-900 shadow-card hover:bg-brand-25"
            aria-label="Close assistant"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Conversation */}
        <div ref={feedRef} className="flex-1 overflow-y-auto px-4 pb-4 space-y-3">
          {!started && (
            <div className="pt-6 animate-rise">
              <div className="flex flex-col items-center text-center">
                <Orb size={76} active />
                <h2 className="mt-5 text-2xl font-semibold text-brand-900">How can I help?</h2>
              </div>
              <div className="mt-7 grid grid-cols-2 gap-2.5">
                {QUICK.map((q) => (
                  <ActionTile key={q.kind} icon={q.icon} label={q.label} onClick={() => quick(q)} />
                ))}
                {canAttach && (
                  <ActionTile icon={FileText} label="Read a document" accent onClick={() => fileRef.current?.click()} />
                )}
              </div>
            </div>
          )}

          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="flex justify-end animate-rise">
                <div className="max-w-[85%] bg-brand-900 text-white rounded-[22px] rounded-br-md px-4 py-2.5 text-[15px]">
                  {m.file && (
                    <span className="flex items-center gap-1.5 text-xs text-white/70 mb-0.5">
                      <Paperclip className="w-3.5 h-3.5" />
                      <span className="truncate">{m.file}</span>
                    </span>
                  )}
                  {m.text}
                </div>
              </div>
            ) : (
              <div key={i} className="space-y-2.5 animate-rise">
                {m.text && <RichText text={m.text} />}
                {m.blocks?.map((b, j) => (
                  <BlockCard key={j} block={b} go={(path) => { onClose(); navigate(path); }} />
                ))}
              </div>
            )
          )}

          {busy && (
            <div className="flex items-center gap-3 px-1 py-2 animate-rise" role="status">
              <Orb size={28} active />
              <span className="text-sm text-ink-500">{busy === 'reading' ? 'Reading the document…' : 'Checking your records…'}</span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 p-3.5 bg-rose-50 text-rose-800 rounded-2xl text-sm" role="alert">
              <AlertTriangle weight="fill" className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* A chosen file: pick what it is, then read it */}
          {pendingFile && (
            <div className="card p-4 space-y-3 animate-rise">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-2xl bg-tint-50 text-brand-600 flex items-center justify-center shrink-0">
                  <FileText weight="fill" className="w-5 h-5" />
                </span>
                <p className="flex-1 min-w-0 text-sm font-semibold text-brand-900 truncate">{pendingFile.name}</p>
                <button
                  type="button"
                  onClick={() => setPendingFile(null)}
                  className="w-8 h-8 flex items-center justify-center rounded-full text-ink-500 hover:bg-brand-100"
                  aria-label="Remove file"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ChipRow label="Type" options={DOC_TYPES} value={docType} onChange={setDocType} />
              {!projectId && (
                <ChipRow
                  label="Project"
                  options={projects.map((p) => ({ value: String(p.id), label: p.name }))}
                  value={docProjectId ? String(docProjectId) : ''}
                  onChange={(v) => setDocProjectId(Number(v))}
                />
              )}
              <button
                type="button"
                onClick={readDocument}
                disabled={!docProjectId}
                className="w-full h-11 flex items-center justify-center gap-2 rounded-full text-sm font-semibold text-white bg-gradient-to-br from-brand-500 to-brand-700 disabled:opacity-40"
              >
                <Sparkles weight="fill" className="w-4 h-4" />
                Read it
              </button>
            </div>
          )}
        </div>

        {/* Shortcuts stay within reach once a conversation has started */}
        {started && (
          <div className="flex gap-2 px-4 pb-2 overflow-x-auto no-scrollbar shrink-0">
            {QUICK.map((q) => (
              <button
                key={q.kind}
                type="button"
                disabled={!!busy}
                onClick={() => quick(q)}
                className="flex items-center gap-1.5 px-3 h-9 rounded-full bg-white text-[13px] font-medium text-brand-900 shadow-card whitespace-nowrap disabled:opacity-50"
              >
                <q.icon className="w-4 h-4 text-ink-500" />
                {q.label}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
          className="m-3 mt-1 p-1.5 flex items-center gap-1 bg-white rounded-full shadow-card shrink-0"
          style={{ marginBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
        >
          {canAttach && (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-10 h-10 flex items-center justify-center rounded-full text-ink-600 hover:bg-brand-50 shrink-0"
              aria-label="Attach a document"
            >
              <Paperclip className="w-5 h-5" />
            </button>
          )}
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? 'Listening…' : 'Ask anything'}
            aria-label="Ask the assistant"
            className={`flex-1 min-w-0 h-10 bg-transparent text-[15px] text-brand-900 placeholder:text-ink-400 border-0 focus:outline-none ${canAttach ? '' : 'pl-4'}`}
            style={{ boxShadow: 'none' }}
          />
          {SpeechRecognitionImpl && !input.trim() ? (
            <button
              type="button"
              onClick={startListening}
              className={`w-10 h-10 flex items-center justify-center rounded-full shrink-0 ${
                listening ? 'bg-brand-600 text-white animate-pulse-ring' : 'bg-brand-900 text-white'
              }`}
              aria-label="Speak your question"
            >
              <Microphone weight="fill" className="w-[18px] h-[18px]" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!!busy || input.trim().length < 2}
              className="w-10 h-10 flex items-center justify-center rounded-full bg-brand-900 text-white disabled:opacity-30 shrink-0"
              aria-label="Send"
            >
              <Send weight="fill" className="w-[18px] h-[18px]" />
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.csv,.txt"
            className="hidden"
            onChange={(e) => {
              setPendingFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
        </form>
      </div>
    </div>
  );
};

/* ───────────── Pieces ───────────── */

/** The assistant's "face": a soft gradient sphere that breathes while working. */
const Orb: React.FC<{ size: number; active?: boolean }> = ({ size, active }) => (
  <span
    className={`relative inline-flex items-center justify-center rounded-full shrink-0 ${active ? 'animate-pulse-ring' : ''}`}
    style={{
      width: size,
      height: size,
      background:
        'radial-gradient(circle at 30% 25%, #fff 0%, var(--color-brand-300) 22%, var(--color-brand-500) 55%, var(--color-brand-700) 100%)',
    }}
    aria-hidden="true"
  >
    <Sparkles weight="fill" className="text-white" style={{ width: size * 0.42, height: size * 0.42 }} />
  </span>
);

const ActionTile: React.FC<{ icon: IconType; label: string; onClick: () => void; accent?: boolean }> = ({
  icon: Icon,
  label,
  onClick,
  accent,
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`h-[88px] p-4 flex flex-col justify-between items-start rounded-3xl text-left transition-transform active:scale-[0.98] ${
      accent ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white' : 'bg-white text-brand-900 shadow-card'
    }`}
  >
    <Icon weight={accent ? 'fill' : 'regular'} className={`w-6 h-6 ${accent ? 'text-white' : 'text-brand-600'}`} />
    <span className="text-sm font-semibold">{label}</span>
  </button>
);

const ChipRow: React.FC<{
  label: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (v: string) => void;
}> = ({ label, options, value, onChange }) => (
  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar" role="group" aria-label={label}>
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        aria-pressed={value === o.value}
        onClick={() => onChange(o.value)}
        className={`px-3 h-8 rounded-full text-[13px] font-medium whitespace-nowrap transition-colors ${
          value === o.value ? 'bg-brand-900 text-white' : 'bg-brand-100 text-ink-700 hover:bg-brand-150'
        }`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

/** Short model text: paragraphs, simple bullets and **bold**. */
const RichText: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith('**') ? <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>
    );
  return (
    <div className="px-1 space-y-1.5 text-[15px] leading-relaxed text-brand-900">
      {lines.map((l, i) =>
        /^[-*•]\s+/.test(l) ? (
          <p key={i} className="flex gap-2">
            <span className="mt-2.5 w-1 h-1 rounded-full bg-ink-400 shrink-0" />
            <span>{inline(l.replace(/^[-*•]\s+/, ''))}</span>
          </p>
        ) : (
          <p key={i}>{inline(l.replace(/^#+\s*/, ''))}</p>
        )
      )}
    </div>
  );
};

const CardShell: React.FC<{ children: React.ReactNode; action?: { label: string; onClick: () => void } }> = ({
  children,
  action,
}) => (
  <div className="card overflow-hidden">
    <div className="divide-y divide-brand-100">{children}</div>
    {action && (
      <button
        type="button"
        onClick={action.onClick}
        className="w-full h-11 flex items-center justify-center gap-1.5 text-[13px] font-semibold text-brand-900 bg-brand-25 hover:bg-brand-50 border-t border-brand-100"
      >
        {action.label}
        <ArrowUpRight className="w-3.5 h-3.5" />
      </button>
    )}
  </div>
);

const Row: React.FC<{ title: string; sub?: string; right: React.ReactNode }> = ({ title, sub, right }) => (
  <div className="flex items-center gap-3 px-4 py-3">
    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold text-brand-900 truncate">{title}</p>
      {sub && <p className="text-xs text-ink-500 truncate">{sub}</p>}
    </div>
    <div className="shrink-0">{right}</div>
  </div>
);

/** One "what to buy" line with its own request button. */
const BuyRow: React.FC<{ item: BuyItem }> = ({ item }) => {
  const { apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>(
    item.pendingRequestQty > 0 ? 'done' : 'idle'
  );

  const request = async () => {
    setState('saving');
    try {
      await apiFetch('/api/procurement/requisitions', {
        method: 'POST',
        body: JSON.stringify({
          projectId: item.projectId,
          materialId: item.materialId,
          supplierId: item.supplierId,
          recommendedQty: item.buyQty,
          recommendedOrderDate: item.orderBy || new Date().toISOString().slice(0, 10),
          requiredArrivalDate: item.neededBy || new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
          reason: item.reason || 'Predicted shortage from the work schedule',
          source: 'AI_SUPERVISOR',
          calculationBreakdown: item.calculationBreakdown,
        }),
      });
      setState('done');
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['procurement'] });
      qc.invalidateQueries({ queryKey: ['mrp'] });
    } catch {
      setState('error');
    }
  };

  return (
    <Row
      title={item.materialName}
      sub={`${item.projectName} · ${formatNumber(item.buyQty)} ${item.unit} by ${shortDate(item.orderBy)}`}
      right={
        state === 'done' ? (
          <span className="inline-flex items-center gap-1 px-2.5 h-8 rounded-full bg-amber-50 text-amber-700 text-xs font-medium">
            <Check weight="bold" className="w-3.5 h-3.5" />
            Requested
          </span>
        ) : can('procurement:request') ? (
          <button
            type="button"
            onClick={request}
            disabled={state === 'saving'}
            className="px-3.5 h-8 rounded-full bg-brand-900 text-white text-xs font-semibold disabled:opacity-50"
          >
            {state === 'saving' ? '…' : state === 'error' ? 'Retry' : 'Request'}
          </button>
        ) : (
          <StatusLabel status={item.status} />
        )
      }
    />
  );
};

const BlockCard: React.FC<{ block: Block; go: (path: string) => void }> = ({ block, go }) => {
  switch (block.type) {
    case 'buy':
      if (block.items.length === 0) return null;
      return (
        <CardShell action={{ label: 'Open Buying', onClick: () => go('/buying?tab=to-buy') }}>
          {block.items.map((it) => (
            <BuyRow key={`${it.projectId}-${it.materialId}`} item={it} />
          ))}
        </CardShell>
      );

    case 'orders':
      if (block.items.length === 0) return null;
      return (
        <CardShell action={{ label: 'Open orders', onClick: () => go('/buying?tab=orders') }}>
          {block.items.map((o) => (
            <Row
              key={o.poNumber}
              title={o.supplier || o.poNumber}
              sub={`${o.poNumber} · ${formatCurrency(o.amount)}`}
              right={
                <span
                  className={`px-2.5 h-7 inline-flex items-center rounded-full text-xs font-medium ${
                    o.late ? 'bg-rose-50 text-rose-700' : 'bg-brand-100 text-ink-700'
                  }`}
                >
                  {o.late ? `Late · ${shortDate(o.expected)}` : shortDate(o.expected)}
                </span>
              }
            />
          ))}
        </CardShell>
      );

    case 'stock':
      if (block.items.length === 0) return null;
      return (
        <CardShell action={{ label: 'Open Materials', onClick: () => go('/materials') }}>
          {block.items.map((s, i) => {
            const pct = s.min > 0 ? Math.min(100, (s.free / (s.min * 2)) * 100) : 100;
            return (
              <Row
                key={i}
                title={s.material}
                sub={s.where}
                right={
                  <div className="w-28 text-right">
                    <p className={`text-sm font-semibold tabular-nums ${s.low ? 'text-rose-600' : 'text-brand-900'}`}>
                      {formatNumber(s.free)} <span className="text-xs font-normal text-ink-500">{s.unit}</span>
                    </p>
                    <div className="mt-1 h-1 bg-brand-100 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${s.low ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                }
              />
            );
          })}
        </CardShell>
      );

    case 'deadline':
      if (block.items.length === 0) return null;
      return (
        <div className="space-y-2.5">
          {block.items.map((d) => (
            <button
              key={d.projectId}
              type="button"
              onClick={() => go(`/projects/${d.projectId}?tab=plan`)}
              className="card w-full p-4 flex items-center gap-4 text-left"
            >
              <ProgressRing value={d.progress} size={56} stroke={6} tone={d.onTime ? 'accent' : 'bad'} label="Work done">
                <span className="text-[13px] font-semibold tabular-nums">{d.progress}%</span>
              </ProgressRing>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-brand-900 truncate">{d.projectName}</p>
                <p className="text-xs text-ink-500">
                  Finish {shortDate(d.forecast)}
                  {!d.onTime && ` · due ${shortDate(d.deadline)}`}
                </p>
              </div>
              <span
                className={`px-2.5 h-7 inline-flex items-center rounded-full text-xs font-medium whitespace-nowrap ${
                  d.onTime ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                }`}
              >
                {d.onTime ? 'On time' : `${d.slipDays} days late`}
              </span>
            </button>
          ))}
        </div>
      );

    case 'tasks':
      if (block.items.length === 0) return null;
      return (
        <CardShell>
          {block.items.map((t, i) => (
            <div key={i} className="px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-brand-900 truncate">{t.name}</p>
                <span className="text-xs font-semibold tabular-nums text-brand-900">{t.progress}%</span>
              </div>
              <p className="text-xs text-ink-500 truncate">
                {t.project} · {shortDate(t.start)} – {shortDate(t.end)}
              </p>
              <div className="mt-2 h-1.5 bg-brand-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${t.status === 'DELAYED' ? 'bg-rose-500' : 'bg-brand-600'}`}
                  style={{ width: `${Math.max(3, t.progress)}%` }}
                />
              </div>
            </div>
          ))}
        </CardShell>
      );

    case 'suppliers':
      if (block.items.length === 0) return null;
      return (
        <CardShell action={{ label: 'Open suppliers', onClick: () => go('/buying?tab=suppliers') }}>
          {block.items.map((s, i) => (
            <Row
              key={i}
              title={s.name}
              sub={`Delivers in ${s.days} days`}
              right={<span className="text-sm font-semibold tabular-nums text-brand-900">{s.onTime}% <span className="text-xs font-normal text-ink-500">on time</span></span>}
            />
          ))}
        </CardShell>
      );

    case 'request-created':
      return (
        <div className="card p-4 flex items-center gap-3">
          <span className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <Check weight="bold" className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-brand-900 truncate">
              {formatNumber(block.qty)} {block.unit} {block.material}
            </p>
            <p className="text-xs text-ink-500">{block.prNumber} · needs approval</p>
          </div>
          <button
            type="button"
            onClick={() => go('/buying?tab=requests')}
            className="px-3.5 h-8 rounded-full bg-brand-900 text-white text-xs font-semibold"
          >
            Review
          </button>
        </div>
      );

    case 'document': {
      const d = block.data;
      const items = d?.boqItems ?? [];
      const mats = d?.materials ?? [];
      const dates = d?.scheduleMilestones ?? [];
      const warnings = d?.verificationWarnings ?? [];
      const failed = block.status !== 'ANALYZED' || !d || d.error;
      const preview = [
        ...items.map((x) => ({ name: x.description ?? '', qty: x.quantity, unit: x.unit })),
        ...mats.map((x) => ({ name: x.name ?? '', qty: x.quantity, unit: x.unit })),
      ].slice(0, 5);
      return (
        <div className="card overflow-hidden">
          <div className="p-4 flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-tint-50 text-brand-600 flex items-center justify-center shrink-0">
              <FileText weight="fill" className="w-5 h-5" />
            </span>
            <p className="flex-1 min-w-0 text-sm font-semibold text-brand-900 truncate">{block.title}</p>
            <StatusLabel status={failed ? 'FAILED' : 'UNVERIFIED'} />
          </div>
          {!failed && (
            <>
              <div className="px-4 pb-3 grid grid-cols-3 gap-2">
                {[
                  { n: items.length, l: 'Items' },
                  { n: mats.length, l: 'Materials' },
                  { n: dates.length, l: 'Dates' },
                ].map((c) => (
                  <div key={c.l} className="bg-brand-50 rounded-2xl py-2.5 text-center">
                    <p className="text-xl font-semibold tabular-nums text-brand-900">{c.n}</p>
                    <p className="text-[11px] text-ink-500">{c.l}</p>
                  </div>
                ))}
              </div>
              {d?.summary && <p className="px-4 pb-3 text-[13px] text-ink-600 line-clamp-3">{d.summary}</p>}
              {preview.length > 0 && (
                <div className="border-t border-brand-100 divide-y divide-brand-100">
                  {preview.map((r, i) => (
                    <div key={i} className="flex items-center justify-between gap-3 px-4 py-2.5">
                      <span className="text-[13px] text-brand-900 truncate">{r.name}</span>
                      <span className="text-[13px] font-semibold tabular-nums text-brand-900 whitespace-nowrap">
                        {r.qty != null ? formatNumber(r.qty) : '—'} {r.unit ?? ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {warnings.length > 0 && (
                <p className="mx-4 my-3 flex items-start gap-2 p-3 bg-amber-50 text-amber-800 rounded-2xl text-xs">
                  <AlertTriangle weight="fill" className="w-4 h-4 shrink-0" />
                  <span>{warnings[0]}{warnings.length > 1 ? ` (+${warnings.length - 1} more)` : ''}</span>
                </p>
              )}
            </>
          )}
          <button
            type="button"
            onClick={() => go(`/projects/${block.projectId}?tab=files`)}
            className="w-full h-11 flex items-center justify-center gap-1.5 text-[13px] font-semibold text-brand-900 bg-brand-25 hover:bg-brand-50 border-t border-brand-100"
          >
            {failed ? 'Open project files' : 'Check and approve'}
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    default:
      return null;
  }
};
