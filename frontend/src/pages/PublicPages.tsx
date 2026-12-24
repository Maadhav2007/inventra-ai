import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BrainCircuit,
  Building2,
  CalendarClock,
  ClipboardList,
  Database,
  Mail,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Upload,
} from 'lucide-react'
import { PublicLayout } from '../layouts/PublicLayout'
import { SEOHead } from '../components/SEOHead'
import { AlertBanner } from '../components/UI'
import { api, getApiError } from '../services/api'

export function AboutPage() {
  return (
    <PublicLayout>
      <SEOHead
        title="About INVENTRA AI — Smart Inventory Management Platform"
        description="Learn how INVENTRA AI replaces spreadsheets and guesswork with live relational inventory tracking, authentic machine-learning demand forecasting, and strict multi-tenant security."
        canonicalPath="/about"
      />
      <section className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-10">
        <div>
          <span className="badge bg-blue-50 text-blue-700 border border-blue-200 mb-3">About Us</span>
          <h1 className="text-4xl font-bold tracking-tight text-slate-900">
            Smart Inventory Management. Intelligent Business Decisions.
          </h1>
          <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-3xl">
            INVENTRA AI is a multi-tenant SaaS inventory platform designed for growing retailers,
            wholesalers, pharmacies, distributors, and operations teams who need accurate live stock
            visibility and transparent, data-driven demand forecasting.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div className="card p-6">
            <h2 className="text-lg font-semibold text-slate-900">Zero Fabricated Metrics</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Every statistic, chart, stock warning, expiry alert, and AI forecast inside INVENTRA AI
              comes exclusively from your organisation's actual database records or validated CSV/Excel
              imports. When historical data is insufficient for ML forecasting, the platform explains
              why honestly instead of inventing numbers.
            </p>
          </div>
          <div className="card p-6">
            <h2 className="text-lg font-semibold text-slate-900">Multi-Organisation Privacy</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Independent businesses run side-by-side inside isolated workspaces. Database queries,
              uploaded datasets, product images, ML model artifacts, and live WebSocket streams are
              all strictly scoped by server-verified organisation membership.
            </p>
          </div>
        </div>

        <div className="card p-8 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">Ready to launch your workspace?</h3>
            <p className="text-sm text-slate-600 mt-1">Create an isolated organisation account in under a minute.</p>
          </div>
          <Link to="/register" className="btn-primary shrink-0">
            Get Started <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </PublicLayout>
  )
}

const ALL_FEATURES = [
  { icon: Package, title: 'Product & Category Management', desc: 'Auto-generated or custom SKUs, barcodes, tax rates, pricing, safety stock, reorder thresholds, and private product images.' },
  { icon: Database, title: 'Live Stock & Movement Ledger', desc: 'Track current, available, reserved, incoming, and damaged quantities across warehouses with immutable movement history.' },
  { icon: ShoppingCart, title: 'Transactional Sales & Returns', desc: 'Multi-item sales with atomic stock checks, discounts, tax calculation, invoices, partial returns, and cancellation reversals.' },
  { icon: Truck, title: 'Supplier Management', desc: 'Lead times, contacts, product-to-supplier mappings, and actual purchase-order delivery performance metrics.' },
  { icon: ClipboardList, title: 'Purchase Orders & Goods Receipt', desc: 'Draft, submit, approve, track partial deliveries, receive goods directly into stock, and log batch expiry dates.' },
  { icon: BrainCircuit, title: 'AI Demand Forecasting', desc: 'Chronological holdout evaluation across 7/15/30/60-day horizons using XGBoost, OLS/Ridge regression, and Moving Average with MAE, RMSE, and safe MAPE.' },
  { icon: RefreshCw, title: 'Smart Reorder Engine', desc: 'Transparent formula: Reorder Point = (Avg Daily Demand × Lead Time) + Safety Stock, with one-click PO conversion.' },
  { icon: CalendarClock, title: 'FEFO Batch Expiry Tracking', desc: 'Configurable warning and critical thresholds with First-Expired, First-Out dispatch ranking and automated alerts.' },
  { icon: ShieldAlert, title: 'Anomaly Detection', desc: 'Rule-based checks for large reductions and frequent adjustments plus statistical/ML outlier detection when sufficient history exists.' },
  { icon: Building2, title: 'Multi-Tenant Organisations', desc: 'Create multiple workspaces, switch seamlessly, invite teammates with role-based permissions, and maintain strict data isolation.' },
  { icon: Upload, title: 'Validated CSV / Excel Import', desc: 'Interactive column mapping, date & quantity validation, duplicate detection, and row-level error reporting.' },
  { icon: ShieldCheck, title: 'Enterprise Security Controls', desc: 'Argon2 password hashing, rotating refresh tokens with reuse detection, rate limiting, OWASP headers, and audit logs.' },
]

export function FeaturesPage() {
  return (
    <PublicLayout>
      <SEOHead
        title="Features — INVENTRA AI Smart Inventory Management"
        description="Explore INVENTRA AI features: live stock tracking, sales & purchase orders, AI demand forecasting, smart reorder recommendations, FEFO expiry alerts, anomaly detection, and multi-tenant RBAC."
        canonicalPath="/features"
      />
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="max-w-2xl mb-12">
          <span className="badge bg-blue-50 text-blue-700 border border-blue-200 mb-3">Capabilities</span>
          <h1 className="text-4xl font-bold tracking-tight text-slate-900">
            Complete inventory intelligence in one platform
          </h1>
          <p className="mt-3 text-base text-slate-600">
            Every module connects live to your organisation's MySQL database and refreshes in real time.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {ALL_FEATURES.map(({ icon: Icon, title, desc }) => (
            <div key={title} className="card p-6">
              <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center mb-4">
                <Icon className="w-5 h-5" />
              </div>
              <h2 className="text-base font-semibold text-slate-900">{title}</h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
      </section>
    </PublicLayout>
  )
}

const STEPS = [
  { num: '01', title: 'Register & Create Your Organisation', desc: 'Sign up with your email and create your dedicated business workspace. You become the Organisation Admin with full control over members and settings.' },
  { num: '02', title: 'Add Products, Suppliers & Stock', desc: 'Enter your product catalogue, categories, warehouses, suppliers with lead times, and opening stock balances — or import validated CSV/Excel files.' },
  { num: '03', title: 'Record Live Sales & Purchases', desc: 'Log multi-item sales transactions, returns, purchase orders, and goods receipts. Every transaction updates inventory balances atomically inside MySQL.' },
  { num: '04', title: 'Forecast Demand & Automate Reorders', desc: 'Run chronological ML forecasts over your real historical sales, compare MAE/RMSE/MAPE across models, and convert Smart Reorder suggestions directly into Purchase Orders.' },
]

export function HowItWorksPage() {
  return (
    <PublicLayout>
      <SEOHead
        title="How It Works — INVENTRA AI"
        description="See how INVENTRA AI turns your inventory transactions and sales history into real-time analytics, accurate demand forecasts, and smart reorder decisions in four clear steps."
        canonicalPath="/how-it-works"
      />
      <section className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="max-w-2xl mb-12">
          <span className="badge bg-blue-50 text-blue-700 border border-blue-200 mb-3">Workflow</span>
          <h1 className="text-4xl font-bold tracking-tight text-slate-900">How INVENTRA AI works</h1>
          <p className="mt-3 text-base text-slate-600">
            From initial workspace onboarding to AI-assisted purchasing decisions.
          </p>
        </div>

        <div className="space-y-5">
          {STEPS.map((st) => (
            <div key={st.num} className="card p-6 flex flex-col sm:flex-row gap-5 items-start">
              <div className="w-12 h-12 rounded-xl bg-navy-900 text-blue-300 font-mono font-bold text-lg flex items-center justify-center shrink-0">
                {st.num}
              </div>
              <div>
                <h2 className="text-lg font-semibold text-slate-900">{st.title}</h2>
                <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{st.desc}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-10 text-center">
          <Link to="/register" className="btn-primary px-6 py-3">
            Start Your Workspace <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
      </section>
    </PublicLayout>
  )
}

export function ContactPage() {
  const [form, setForm] = useState({ full_name: '', email: '', company: '', subject: '', message: '' })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    setSubmitting(true)
    try {
      const { data } = await api.post('/public/contact', form)
      setSuccess(data.message)
      setForm({ full_name: '', email: '', company: '', subject: '', message: '' })
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <PublicLayout>
      <SEOHead
        title="Contact — INVENTRA AI"
        description="Get in touch with the INVENTRA AI team for product questions, onboarding assistance, or deployment inquiries."
        canonicalPath="/contact"
      />
      <section className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="mb-8">
          <span className="badge bg-blue-50 text-blue-700 border border-blue-200 mb-3">Contact</span>
          <h1 className="text-4xl font-bold tracking-tight text-slate-900">Contact INVENTRA AI</h1>
          <p className="mt-3 text-base text-slate-600">
            Have a question about inventory workflows, multi-organisation setup, or AI forecasting?
            Submit your inquiry below — it is stored securely in our backend database.
          </p>
        </div>

        <div className="card p-7">
          <AlertBanner type="error" message={error} onClose={() => setError('')} />
          <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="label">Full Name *</label>
                <input required minLength={2} className="input" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
              </div>
              <div>
                <label className="label">Email Address *</label>
                <input type="email" required className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="label">Company / Organisation</label>
                <input className="input" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
              </div>
              <div>
                <label className="label">Subject *</label>
                <input required minLength={3} className="input" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="label">Message *</label>
              <textarea required minLength={10} rows={5} className="input" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
            </div>
            <button type="submit" disabled={submitting} className="btn-primary px-6 py-2.5">
              <Mail className="w-4 h-4" /> {submitting ? 'Sending...' : 'Send Inquiry'}
            </button>
          </form>
        </div>
      </section>
    </PublicLayout>
  )
}

export function NotFoundPage() {
  return (
    <PublicLayout>
      <SEOHead title="Page Not Found — INVENTRA AI" noindex />
      <section className="max-w-xl mx-auto px-4 py-24 text-center">
        <div className="text-6xl font-bold text-blue-600">404</div>
        <h1 className="mt-4 text-2xl font-bold text-slate-900">Page not found</h1>
        <p className="mt-2 text-sm text-slate-600">
          The page you're looking for doesn't exist or has moved.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link to="/" className="btn-primary">Return Home</Link>
          <Link to="/login" className="btn-secondary">Sign In</Link>
        </div>
      </section>
    </PublicLayout>
  )
}
