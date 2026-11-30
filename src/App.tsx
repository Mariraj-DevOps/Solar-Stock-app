import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { Layout } from './components/Layout.tsx';
import { ProductMark } from './components/BrandMark.tsx';
import { PRODUCT_NAME } from './lib/brand.ts';
import { LoginPage } from './pages/LoginPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { ProjectWorkspacePage } from './pages/ProjectWorkspacePage.tsx';
import { InventoryPage } from './pages/InventoryPage.tsx';
import { ProcurementPage } from './pages/ProcurementPage.tsx';
import { SiteOpsPage } from './pages/SiteOpsPage.tsx';
import { AlertsReportsPage } from './pages/AlertsReportsPage.tsx';
import { TeamSettingsPage } from './pages/TeamSettingsPage.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
    },
  },
});

const AuthenticatedShell: React.FC = () => {
  const { firebaseUser, user, loading, authError, signOut } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="text-center space-y-3" role="status">
          <ProductMark className="w-14 h-14 mx-auto" />
          <p className="text-sm font-medium text-ink-500">Opening {PRODUCT_NAME}…</p>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <LoginPage />;
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="max-w-md w-full card p-6 space-y-4 text-sm">
          <h2 className="text-lg font-semibold text-brand-900">We couldn't open your account</h2>
          <p className="text-rose-700">{authError || 'The server did not respond. Check your connection and try again.'}</p>
          <button
            type="button"
            onClick={signOut}
            className="px-5 h-11 text-sm font-semibold text-white bg-brand-900 hover:bg-brand-800 rounded-full"
          >
            Sign out and try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:id" element={<ProjectWorkspacePage />} />
        <Route path="/materials" element={<InventoryPage />} />
        <Route path="/buying" element={<ProcurementPage />} />
        <Route path="/site" element={<SiteOpsPage />} />
        <Route path="/alerts" element={<AlertsReportsPage section="alerts" />} />
        <Route path="/reports" element={<AlertsReportsPage section="reports" />} />
        <Route path="/settings" element={<TeamSettingsPage />} />

        {/* Old addresses keep working */}
        <Route path="/inventory" element={<Navigate to="/materials" replace />} />
        <Route path="/mrp" element={<Navigate to="/buying?tab=to-buy" replace />} />
        <Route path="/procurement" element={<Navigate to="/buying?tab=orders" replace />} />
        <Route path="/suppliers" element={<Navigate to="/buying?tab=suppliers" replace />} />
        <Route path="/site-ops" element={<Navigate to="/site" replace />} />
        <Route path="/team" element={<Navigate to="/settings" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
};

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <AuthenticatedShell />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
