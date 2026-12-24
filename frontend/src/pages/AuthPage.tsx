import React, { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ShieldCheck, Building2, BrainCircuit, ArrowLeft, Eye, EyeOff } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { api, getApiError } from '../services/api'
import { AlertBanner } from '../components/UI'
import { BrandLogo } from '../components/BrandLogo'
import { SEOHead } from '../components/SEOHead'

export function AuthPage({ mode }: { mode: 'login' | 'register' | 'forgot' | 'reset' }) {
  const { login, register, acceptInvitation } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const inviteToken = params.get('invite') || ''
  const resetToken = params.get('token') || ''

  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [orgName, setOrgName] = useState('')
  const [currencyCode, setCurrencyCode] = useState('USD')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setError('')
    setSuccess('')
    setShowPassword(false)
  }, [mode])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSuccess('')

    if (mode === 'reset' && !resetToken) {
      setError('Reset token is missing from the link. Please request a new password reset email.')
      return
    }

    setSubmitting(true)
    try {
      if (mode === 'login') {
        const res = await login(email.trim(), password)
        if (inviteToken) {
          await acceptInvitation(inviteToken)
          navigate('/app')
        } else if (res.active_organization) {
          navigate('/app')
        } else {
          navigate('/onboarding')
        }
      } else if (mode === 'register') {
        const res = await register({
          full_name: fullName.trim(),
          email: email.trim(),
          password,
          organization_name: inviteToken ? undefined : orgName.trim(),
          currency_code: currencyCode,
        })
        if (inviteToken) {
          await acceptInvitation(inviteToken)
          navigate('/app')
        } else if (res.active_organization) {
          navigate('/app')
        } else {
          navigate('/onboarding')
        }
      } else if (mode === 'forgot') {
        const { data } = await api.post('/auth/forgot-password', { email: email.trim().toLowerCase() })
        setSuccess(data.message)
      } else if (mode === 'reset') {
        const { data } = await api.post('/auth/reset-password', {
          token: resetToken,
          new_password: password,
        })
        setSuccess(data.message)
        setTimeout(() => navigate('/login'), 1500)
      }
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-slate-50">
      <SEOHead title="Account Access — INVENTRA AI" noindex />
      <div className="hidden lg:flex flex-col justify-between bg-navy-900 text-white p-12">
        <Link to="/" className="w-fit">
          <BrandLogo dark showTagline />
        </Link>

        <div className="space-y-5 max-w-md">
          <h1 className="text-3xl font-bold leading-tight">
            Your business inventory, isolated and AI-ready.
          </h1>
          <div className="space-y-3 text-sm text-slate-200">
            <div className="flex items-center gap-3">
              <Building2 className="w-4 h-4 text-blue-300 shrink-0" />
              <span>Dedicated organisation workspace per business</span>
            </div>
            <div className="flex items-center gap-3">
              <BrainCircuit className="w-4 h-4 text-blue-300 shrink-0" />
              <span>Private ML forecasting trained only on your data</span>
            </div>
            <div className="flex items-center gap-3">
              <ShieldCheck className="w-4 h-4 text-blue-300 shrink-0" />
              <span>Rotating refresh sessions & Argon2 security</span>
            </div>
          </div>
        </div>

        <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white w-fit">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to home
        </Link>
      </div>

      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-6 flex justify-center">
            <Link to="/">
              <BrandLogo showTagline />
            </Link>
          </div>
          <div className="card p-7">
            <div className="mb-5">
              <h2 className="text-xl font-bold text-slate-900">
                {mode === 'login'
                  ? 'Sign in to INVENTRA AI'
                  : mode === 'register'
                  ? 'Create your account'
                  : mode === 'forgot'
                  ? 'Reset your password'
                  : 'Set a new password'}
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                {mode === 'login'
                  ? 'Access your organisation inventory dashboard.'
                  : mode === 'register'
                  ? inviteToken
                    ? 'Register to accept your organisation invitation.'
                    : 'Register and set up your isolated business workspace.'
                  : mode === 'forgot'
                  ? 'Enter your email address to request a reset link.'
                  : 'Enter your new password below.'}
              </p>
            </div>

            <AlertBanner type="error" message={error} onClose={() => setError('')} />
            <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="label" htmlFor="auth-fullname">Full Name *</label>
                  <input
                    id="auth-fullname"
                    autoComplete="name"
                    required
                    minLength={2}
                    className="input"
                    placeholder="Your full name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </div>
              )}

              {mode !== 'reset' && (
                <div>
                  <label className="label" htmlFor="auth-email">Email Address *</label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    className="input"
                    placeholder="name@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              )}

              {mode !== 'forgot' && (
                <div>
                  <label className="label" htmlFor="auth-password">
                    {mode === 'reset' ? 'New Password *' : 'Password *'}
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      required
                      minLength={8}
                      className="input pr-10"
                      placeholder="Minimum 8 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 rounded"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'register' && !inviteToken && (
                <div className="pt-2 border-t border-slate-100 space-y-3">
                  <div>
                    <label className="label" htmlFor="auth-org">Organisation / Business Name *</label>
                    <input
                      id="auth-org"
                      autoComplete="organization"
                      required
                      minLength={2}
                      className="input"
                      placeholder="e.g. Acme Retail Ltd."
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="auth-currency">Default Currency</label>
                    <select
                      id="auth-currency"
                      className="input"
                      value={currencyCode}
                      onChange={(e) => setCurrencyCode(e.target.value)}
                    >
                      <option value="USD">USD ($)</option>
                      <option value="INR">INR (₹)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="GBP">GBP (£)</option>
                    </select>
                  </div>
                </div>
              )}

              <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
                {submitting
                  ? 'Please wait...'
                  : mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                  ? 'Create Account & Workspace'
                  : mode === 'forgot'
                  ? 'Request Reset Link'
                  : 'Update Password'}
              </button>
            </form>

            <div className="mt-5 text-center text-xs text-slate-600 space-y-2">
              {mode === 'login' && (
                <>
                  <div>
                    <Link to="/forgot-password" className="text-blue-600 hover:underline">
                      Forgot your password?
                    </Link>
                  </div>
                  <div>
                    Don't have an account?{' '}
                    <Link to="/register" className="text-blue-600 font-medium hover:underline">
                      Register
                    </Link>
                  </div>
                </>
              )}
              {mode === 'register' && (
                <div>
                  Already registered?{' '}
                  <Link to="/login" className="text-blue-600 font-medium hover:underline">
                    Sign In
                  </Link>
                </div>
              )}
              {(mode === 'forgot' || mode === 'reset') && (
                <div>
                  <Link to="/login" className="text-blue-600 font-medium hover:underline">
                    Back to Sign In
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
