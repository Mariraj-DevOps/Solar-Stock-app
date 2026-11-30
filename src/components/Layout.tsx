import React, { useState, useEffect, useRef } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Home,
  Building2,
  Package,
  ShoppingCart,
  ClipboardCheck,
  Bell,
  BarChart3,
  Settings,
  LogOut,
  Plus,
  Search,
  Sparkles,
  ArrowRight,
  type IconType,
} from './icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ROLE_LABELS, UserRole, Permission } from '../lib/rbac.ts';
import { initialsOf } from '../lib/brand.ts';
import { CompanyMark } from './BrandMark.tsx';
import { AiAssistant } from './AiAssistant.tsx';

interface NavItem {
  to: string;
  label: string;
  icon: IconType;
  exact?: boolean;
  /** Shown if the user has any one of these permissions. */
  anyOf?: Permission[];
}

// The whole app in five places.
const MAIN_NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: Home, exact: true },
  { to: '/projects', label: 'Projects', icon: Building2 },
  { to: '/materials', label: 'Materials', icon: Package, anyOf: ['inventory:read'] },
  { to: '/buying', label: 'Buying', icon: ShoppingCart, anyOf: ['procurement:read', 'procurement:request'] },
  { to: '/site', label: 'Site', icon: ClipboardCheck, anyOf: ['site:update'] },
];

const MORE_NAV: NavItem[] = [
  { to: '/reports', label: 'Reports', icon: BarChart3, anyOf: ['reports:export'] },
  { to: '/settings', label: 'Settings', icon: Settings, anyOf: ['users:manage'] },
];

const roundBtn =
  'relative w-11 h-11 flex items-center justify-center rounded-full bg-white text-brand-900 shadow-card hover:bg-brand-25 transition-colors shrink-0';

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, company, signOut, can, apiFetch } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState<string | undefined>(undefined);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const findInputRef = useRef<HTMLInputElement>(null);

  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFindOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setFindOpen(false);
        setMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setFindOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (findOpen) {
      setQuery('');
      setTimeout(() => findInputRef.current?.focus(), 30);
    }
  }, [findOpen]);

  const { data: projects = [] } = useQuery<
    Array<{ id: number; projectCode: string; name: string; status: string }>
  >({
    queryKey: ['projects'],
    queryFn: () => apiFetch('/api/projects'),
    staleTime: 60000,
  });

  const { data: alerts = [] } = useQuery<Array<{ id: number; acknowledged: boolean }>>({
    queryKey: ['notifications'],
    queryFn: () => apiFetch('/api/notifications'),
    staleTime: 60000,
  });
  const unread = alerts.filter((a) => !a.acknowledged).length;

  const allowed = (item: NavItem) => !item.anyOf || item.anyOf.some((p) => can(p));
  const mainNav = MAIN_NAV.filter(allowed);
  const moreNav = MORE_NAV.filter(allowed);

  // Site staff live on their phones, so "Site" sits next to Home on the phone bar
  const PHONE_ORDER = ['/', '/site', '/projects', '/materials', '/buying'];
  const phoneNav = [...mainNav].sort((a, b) => PHONE_ORDER.indexOf(a.to) - PHONE_ORDER.indexOf(b.to));

  const roleDisplay =
    user && user.role in ROLE_LABELS ? ROLE_LABELS[user.role as UserRole] : user?.role ?? '';
  const companyName = company?.name || 'Your company';
  const canAi = can('ai:supervisor');

  // When a project is open, the assistant works on that project
  const projectMatch = location.pathname.match(/^\/projects\/(\d+)/);
  const openProject = projectMatch ? projects.find((p) => p.id === Number(projectMatch[1])) : undefined;

  const isActive = (item: NavItem) =>
    item.exact ? location.pathname === item.to : location.pathname.startsWith(item.to);

  const q = query.trim().toLowerCase();
  const foundProjects = q
    ? projects.filter((p) => p.name.toLowerCase().includes(q) || p.projectCode.toLowerCase().includes(q))
    : projects.slice(0, 4);
  const foundScreens = [...mainNav, ...moreNav].filter((n) => !q || n.label.toLowerCase().includes(q));

  const askAi = (prompt?: string) => {
    setFindOpen(false);
    setAiPrompt(prompt);
    setAiOpen(true);
  };

  return (
    <div className="min-h-screen bg-canvas text-brand-900">
      {/* ───────── Top bar ───────── */}
      <header className="sticky top-0 z-30 bg-canvas/80 backdrop-blur-xl no-print">
        <div className="max-w-[1320px] mx-auto h-16 lg:h-20 px-4 lg:px-8 flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 min-w-0 lg:w-56 text-left"
            aria-label={`${companyName} home`}
          >
            <CompanyMark name={company?.name} logoUrl={company?.logoUrl} className="w-10 h-10" />
            <span className="text-[15px] font-semibold tracking-tight text-brand-900 truncate">
              {companyName}
            </span>
          </button>

          {/* Computer: floating pill menu */}
          <nav
            className="hidden lg:flex mx-auto items-center gap-1 p-1.5 bg-white rounded-full shadow-card"
            aria-label="Main"
          >
            {mainNav.map((item) => {
              const active = isActive(item);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.exact}
                  className={`flex items-center gap-2 px-4 h-10 rounded-full text-sm font-medium transition-colors ${
                    active ? 'bg-brand-900 text-white' : 'text-ink-600 hover:text-brand-900 hover:bg-brand-50'
                  }`}
                >
                  <item.icon weight={active ? 'fill' : 'regular'} className="w-[18px] h-[18px]" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="ml-auto lg:ml-0 lg:w-56 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setFindOpen(true)}
              className={`${roundBtn} hidden sm:flex`}
              aria-label="Search"
              title="Search (Ctrl K)"
            >
              <Search className="w-5 h-5" />
            </button>
            {canAi && (
              <button
                type="button"
                onClick={() => askAi()}
                className="h-11 pl-3.5 pr-4 flex items-center gap-1.5 rounded-full text-sm font-semibold text-white bg-gradient-to-br from-brand-500 to-brand-700 shadow-card hover:brightness-110 transition shrink-0"
                aria-haspopup="dialog"
              >
                <Sparkles weight="fill" className="w-4 h-4" />
                <span>AI</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/alerts')}
              className={roundBtn}
              aria-label={unread > 0 ? `Alerts, ${unread} new` : 'Alerts'}
            >
              <Bell className="w-5 h-5" />
              {unread > 0 && (
                <span className="absolute top-2.5 right-2.5 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="w-11 h-11 rounded-full bg-brand-900 text-white text-sm font-semibold flex items-center justify-center shrink-0"
              aria-label="Account menu"
              aria-haspopup="dialog"
            >
              {initialsOf(user?.fullName, 'U')}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1320px] w-full mx-auto px-4 lg:px-8 pt-2 lg:pt-4 pb-safe-nav lg:pb-12">
        {children}
      </main>

      {/* ───────── Phone: floating pill bar ───────── */}
      <nav
        className="lg:hidden fixed left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 p-1.5 bg-brand-900 rounded-full shadow-float no-print"
        style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
        aria-label="Main"
      >
        {phoneNav.map((item) => {
          const active = isActive(item);
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.exact}
              aria-label={item.label}
              className={`h-12 flex items-center justify-center rounded-full transition-all duration-200 ${
                active ? 'bg-white text-brand-900 px-4 gap-2' : 'w-12 text-white/60 hover:text-white'
              }`}
            >
              <item.icon weight={active ? 'fill' : 'regular'} className="w-[22px] h-[22px]" />
              {active && <span className="text-[13px] font-semibold">{item.label}</span>}
            </NavLink>
          );
        })}
      </nav>

      {/* ───────── Account menu ───────── */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 no-print" role="dialog" aria-modal="true" aria-label="Account menu">
          <div className="absolute inset-0 bg-brand-900/30 backdrop-blur-sm" onClick={() => setMenuOpen(false)} />
          <div
            className="absolute inset-x-0 bottom-0 lg:inset-x-auto lg:bottom-auto lg:top-[4.5rem] lg:right-8 lg:w-72 bg-white rounded-t-[28px] lg:rounded-3xl shadow-float p-3 animate-sheet-up lg:animate-rise"
            style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
          >
            <div className="flex items-center gap-3 p-3">
              <div className="w-11 h-11 rounded-full bg-brand-900 text-white flex items-center justify-center text-sm font-semibold shrink-0">
                {initialsOf(user?.fullName, 'U')}
              </div>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-brand-900 truncate">{user?.fullName || 'User'}</p>
                <p className="text-[13px] text-ink-500 truncate">{roleDisplay}</p>
              </div>
            </div>
            <div className="h-px bg-brand-100 mx-3 my-1" />
            {can('projects:write') && (
              <MenuRow icon={Plus} label="New project" onClick={() => navigate('/projects?new=1')} />
            )}
            <MenuRow icon={Search} label="Search" onClick={() => { setMenuOpen(false); setFindOpen(true); }} />
            {moreNav.map((item) => (
              <MenuRow key={item.to} icon={item.icon} label={item.label} onClick={() => navigate(item.to)} />
            ))}
            <div className="h-px bg-brand-100 mx-3 my-1" />
            <MenuRow icon={LogOut} label="Sign out" onClick={signOut} muted />
          </div>
        </div>
      )}

      {/* ───────── Search (Ctrl/⌘ K) ───────── */}
      {findOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[12vh] no-print" role="dialog" aria-modal="true" aria-label="Search">
          <div className="absolute inset-0 bg-brand-900/30 backdrop-blur-sm" onClick={() => setFindOpen(false)} />
          <div className="relative w-full max-w-xl bg-white rounded-[28px] shadow-float overflow-hidden animate-rise">
            <div className="flex items-center gap-3 px-5 h-16 border-b border-brand-100">
              <Search className="w-5 h-5 text-ink-500 shrink-0" />
              <input
                ref={findInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && q && canAi && foundProjects.length === 0 && foundScreens.length === 0) askAi(query);
                }}
                placeholder={canAi ? 'Search or ask anything' : 'Search'}
                aria-label="Search"
                className="flex-1 min-w-0 bg-transparent text-base text-brand-900 placeholder:text-ink-400 border-0 focus:outline-none"
                style={{ boxShadow: 'none' }}
              />
            </div>
            <div className="max-h-[50vh] overflow-y-auto p-2">
              {q && canAi && (
                <button
                  type="button"
                  onClick={() => askAi(query)}
                  className="w-full flex items-center gap-3 px-3 h-12 rounded-2xl hover:bg-tint-50 text-left"
                >
                  <span className="w-8 h-8 rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shrink-0">
                    <Sparkles weight="fill" className="w-4 h-4" />
                  </span>
                  <span className="flex-1 min-w-0 text-sm text-brand-900 truncate">
                    Ask AI: <span className="font-semibold">{query}</span>
                  </span>
                  <ArrowRight className="w-4 h-4 text-ink-400" />
                </button>
              )}
              {foundProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => navigate(`/projects/${p.id}`)}
                  className="w-full flex items-center gap-3 px-3 h-12 rounded-2xl hover:bg-brand-50 text-left"
                >
                  <span className="w-8 h-8 rounded-full bg-brand-100 text-brand-900 flex items-center justify-center shrink-0">
                    <Building2 className="w-4 h-4" />
                  </span>
                  <span className="flex-1 min-w-0 text-sm font-medium text-brand-900 truncate">{p.name}</span>
                  <span className="text-xs text-ink-400">{p.projectCode}</span>
                </button>
              ))}
              {foundScreens.map((n) => (
                <button
                  key={n.to}
                  type="button"
                  onClick={() => navigate(n.to)}
                  className="w-full flex items-center gap-3 px-3 h-12 rounded-2xl hover:bg-brand-50 text-left"
                >
                  <span className="w-8 h-8 rounded-full bg-brand-100 text-brand-900 flex items-center justify-center shrink-0">
                    <n.icon className="w-4 h-4" />
                  </span>
                  <span className="text-sm font-medium text-brand-900">{n.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {canAi && (
        <AiAssistant
          open={aiOpen}
          onClose={() => setAiOpen(false)}
          projectId={openProject?.id}
          projectName={openProject?.name}
          projects={projects}
          initialPrompt={aiPrompt}
        />
      )}
    </div>
  );
};

const MenuRow: React.FC<{ icon: IconType; label: string; onClick: () => void; muted?: boolean }> = ({
  icon: Icon,
  label,
  onClick,
  muted,
}) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full flex items-center gap-3 px-3 h-12 rounded-2xl hover:bg-brand-50 text-left"
  >
    <Icon className={`w-5 h-5 shrink-0 ${muted ? 'text-ink-500' : 'text-brand-900'}`} />
    <span className={`text-[15px] font-medium ${muted ? 'text-ink-600' : 'text-brand-900'}`}>{label}</span>
  </button>
);
