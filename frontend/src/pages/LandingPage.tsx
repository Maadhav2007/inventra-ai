import React from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BrainCircuit,
  Building2,
  CalendarClock,
  CheckCircle2,
  Database,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { SEOHead } from '../components/SEOHead'

const CORE_FEATURES = [
  {
    icon: Database,
    title: 'Transactional Inventory Ledger',
    description:
      'Track current, available, reserved, incoming, and damaged quantities in MySQL 8+ with an immutable stock movement trail.',
  },
  {
    icon: BrainCircuit,
    title: 'Real ML Demand Forecasting',
    description:
      'Upload CSV or Excel sales history and compare XGBoost, OLS/Ridge regression, and Moving Average across chronological splits.',
  },
  {
    icon: RefreshCw,
    title: 'Smart Reorder Engine',
    description:
      'Transparent reorder points calculated from real daily demand, supplier lead times, safety stock, and incoming purchase orders.',
  },
  {
    icon: CalendarClock,
    title: 'FEFO Batch & Expiry Tracking',
    description:
      'Monitor batch expiration windows with configurable warning thresholds and First-Expired, First-Out dispatch priority.',
  },
  {
    icon: Building2,
    title: 'Multi-Organisation Isolation',
    description:
      'Every business operates in an isolated workspace. Queries, files, ML artifacts, and live updates are verified per organisation.',
  },
  {
    icon: Smartphone,
    title: 'Desktop & Mobile Ready',
    description:
      'Log in from a laptop at the warehouse or a phone on the floor. Every record stays synced persistently in the cloud database.',
  },
]

const WORKFLOW_PREVIEW = [
  { step: '01', label: 'Catalog & Stock', detail: 'Products, SKUs, suppliers & opening balances' },
  { step: '02', label: 'Live Transactions', detail: 'Sales, returns, PO approvals & goods receipts' },
  { step: '03', label: 'Demand Forecasting', detail: 'Chronological ML models with MAE, RMSE & MAPE' },
  { step: '04', label: 'Smart Replenishment', detail: 'Reorder points converted directly to POs' },
]

export function LandingPage() {
  return (
    <PublicLayout>
      <SEOHead
        title="INVENTRA AI — Smart Inventory Management. Intelligent Business Decisions."
        description="AI-powered multi-tenant smart inventory management platform for live stock tracking, sales & purchase orders, demand forecasting, smart reorder automation, and batch expiry monitoring."
        canonicalPath="/"
      />

      {/* Minimal Enterprise Hero */}
      <section className="bg-white border-b border-slate-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24 grid lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 mb-6">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Persistent cloud database · Multi-organisation SaaS
            </div>
            <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight text-slate-900 leading-[1.12]">
              Smart Inventory Management.{' '}
              <span className="text-blue-600">Intelligent Business Decisions.</span>
            </h1>
            <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
              INVENTRA AI replaces fragile spreadsheets with a live, database-backed inventory
              platform. Manage products, record sales and purchase orders, track expiry dates, and
              forecast demand using real machine-learning models — from desktop or mobile.
            </p>
            <div className="mt-8 flex flex-col sm:flex-row gap-3">
              <Link to="/register" className="btn-primary px-6 py-3 text-sm sm:text-base">
                Create Workspace <ArrowRight className="w-4 h-4" />
              </Link>
              <Link to="/login" className="btn-secondary px-6 py-3 text-sm sm:text-base">
                Sign In
              </Link>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Zero fake metrics
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Role-based permissions
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Strict tenant isolation
              </span>
            </div>
          </div>

          {/* Crisp Workflow Architecture Panel (Zero Fake Data) */}
          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 shadow-sm">
              <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-200">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  End-to-End Platform Flow
                </span>
                <span className="text-[11px] font-medium text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100">
                  Live MySQL 8+
                </span>
              </div>
              <ol className="space-y-3">
                {WORKFLOW_PREVIEW.map((item) => (
                  <li
                    key={item.step}
                    className="flex items-start gap-3.5 bg-white border border-slate-200/80 rounded-xl p-3.5"
                  >
                    <span className="font-mono text-xs font-semibold text-blue-600 bg-blue-50 rounded-md px-2 py-1 shrink-0">
                      {item.step}
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{item.label}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{item.detail}</div>
                    </div>
                  </li>
                ))}
              </ol>
              <p className="mt-4 text-[11px] text-slate-500 text-center">
                No fabricated dashboards or sample transactions are shown here. Create a workspace
                to view your organisation's real metrics.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Grid */}
      <section className="py-20 bg-slate-50/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-12">
            <div className="max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
                Designed for clarity, speed, and accountability
              </h2>
              <p className="mt-2 text-sm sm:text-base text-slate-600">
                Every module connects directly to persistent relational storage and updates across
                relevant views in real time.
              </p>
            </div>
            <Link to="/features" className="text-sm font-medium text-blue-600 hover:underline shrink-0">
              View all features →
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {CORE_FEATURES.map(({ icon: Icon, title, description }) => (
              <div key={title} className="card p-6">
                <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center mb-4">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="text-base font-semibold text-slate-900">{title}</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">{description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security Section */}
      <section className="py-20 bg-[#0b1526] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-2 gap-12 items-center">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/10 text-blue-200 px-3 py-1 text-xs font-medium mb-4">
              <Lock className="w-3.5 h-3.5" /> Enterprise-Grade Security
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold leading-tight">
              Your business data stays strictly isolated and persistent
            </h2>
            <p className="mt-4 text-sm text-slate-300 leading-relaxed">
              Every protected API route verifies the authenticated user's active membership on the
              backend. One organisation can never read or modify another organisation's records,
              files, forecasts, or live event streams.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-4 text-sm">
            {[
              { title: 'Argon2 & JWT Rotation', desc: 'Hashed refresh tokens with automatic reuse detection and revocation on logout.' },
              { title: 'Private Object Storage', desc: 'Uploaded datasets and product images are isolated per organisation with signed URLs.' },
              { title: 'Rate Limiting & Headers', desc: 'Auth brute-force throttling, strict CORS allowlists, HSTS, and OWASP headers.' },
              { title: 'Persistent Cloud Stack', desc: 'Netlify frontend + FastAPI cloud API + Managed MySQL 8+ with automated backups.' },
            ].map((item) => (
              <div key={item.title} className="rounded-xl bg-white/[0.04] border border-white/10 p-4">
                <div className="flex items-center gap-2 font-medium text-white">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{item.title}</span>
                </div>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </PublicLayout>
  )
}
