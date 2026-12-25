import React from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { AppLayout } from './layouts/AppLayout'
import { LandingPage } from './pages/LandingPage'
import { AboutPage, ContactPage, FeaturesPage, HowItWorksPage, NotFoundPage } from './pages/PublicPages'
import { AuthPage } from './pages/AuthPage'
import { OnboardingPage } from './pages/OnboardingPage'
import { DashboardPage } from './pages/DashboardPage'
import { ProductsPage } from './pages/ProductsPage'
import { InventoryPage } from './pages/InventoryPage'
import { WarehousesPage } from './pages/WarehousesPage'
import { SalesPage } from './pages/SalesPage'
import { SuppliersPage } from './pages/SuppliersPage'
import { PurchaseOrdersPage } from './pages/PurchaseOrdersPage'
import { ForecastingPage } from './pages/ForecastingPage'
import { ReorderPage } from './pages/ReorderPage'
import { ExpiryPage } from './pages/ExpiryPage'
import { AnomaliesPage } from './pages/AnomaliesPage'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { SettingsPage } from './pages/SettingsPage'
import { LoadingState } from './components/UI'
import { SEOHead } from './components/SEOHead'

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingState label="Initializing INVENTRA AI..." />
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace />
  return <>{children}</>
}

function RequireOrg({ children }: { children: React.ReactNode }) {
  const { user, activeOrg, loading } = useAuth()
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingState label="Loading workspace..." />
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace />
  if (!activeOrg) return <Navigate to="/onboarding" replace />
  return <>{children}</>
}

function PublicHome() {
  const { user, activeOrg, loading } = useAuth()
  if (loading) return null
  if (user && activeOrg) return <Navigate to="/app" replace />
  return <LandingPage />
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Indexable Website Pages */}
          <Route path="/" element={<PublicHome />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/how-it-works" element={<HowItWorksPage />} />
          <Route path="/contact" element={<ContactPage />} />

          {/* Auth Pages (noindex) */}
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/forgot-password" element={<AuthPage mode="forgot" />} />
          <Route path="/reset-password" element={<AuthPage mode="reset" />} />

          <Route
            path="/onboarding"
            element={
              <RequireAuth>
                <>
                  <SEOHead title="Create Organisation — INVENTRA AI" noindex />
                  <OnboardingPage />
                </>
              </RequireAuth>
            }
          />

          {/* Authenticated Multi-Tenant Application */}
          <Route
            path="/app"
            element={
              <RequireOrg>
                <AppLayout />
              </RequireOrg>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="products" element={<ProductsPage />} />
            <Route path="inventory" element={<InventoryPage />} />
            <Route path="warehouses" element={<WarehousesPage />} />
            <Route path="sales" element={<SalesPage />} />
            <Route path="suppliers" element={<SuppliersPage />} />
            <Route path="purchase-orders" element={<PurchaseOrdersPage />} />
            <Route path="forecasting" element={<ForecastingPage />} />
            <Route path="reorder" element={<ReorderPage />} />
            <Route path="expiry" element={<ExpiryPage />} />
            <Route path="anomalies" element={<AnomaliesPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
