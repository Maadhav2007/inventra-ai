import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, ArrowRight } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { getApiError } from '../services/api'
import { AlertBanner } from '../components/UI'

export function OnboardingPage() {
  const { createOrganization, user } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [industry, setIndustry] = useState('')
  const [country, setCountry] = useState('')
  const [currencyCode, setCurrencyCode] = useState('USD')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      await createOrganization({ name, industry: industry || undefined, country: country || undefined, currency_code: currencyCode })
      navigate('/app')
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="card p-8 w-full max-w-lg">
        <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mb-4">
          <Building2 className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-bold text-slate-900">Create your organisation</h1>
        <p className="text-sm text-slate-500 mt-1 mb-5">
          Welcome, {user?.full_name}. Set up an isolated workspace for your business inventory, sales,
          and AI forecasting.
        </p>

        <AlertBanner type="error" message={error} onClose={() => setError('')} />

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label">Organisation / Business Name *</label>
            <input required minLength={2} className="input" placeholder="e.g. Northwind Supply Co." value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Industry</label>
              <input className="input" placeholder="Retail, Grocery, Wholesale..." value={industry} onChange={(e) => setIndustry(e.target.value)} />
            </div>
            <div>
              <label className="label">Country</label>
              <input className="input" placeholder="India, USA, UK..." value={country} onChange={(e) => setCountry(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label">Default Currency</label>
            <select className="input" value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)}>
              <option value="USD">USD ($)</option>
              <option value="INR">INR (₹)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
            </select>
          </div>
          <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
            {submitting ? 'Creating workspace...' : 'Launch Workspace'} <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  )
}
