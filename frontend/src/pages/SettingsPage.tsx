import React, { useEffect, useState, useCallback } from 'react'
import { Save, UserPlus, Trash2, Database, ShieldCheck, Activity, Building2, Mail } from 'lucide-react'
import { api, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, Modal, PageHeader, StatusBadge } from '../components/UI'

export function SettingsPage() {
  const { isAdmin, activeOrg, setCurrency, refreshMe } = useAuth()
  const [settingsList, setSettingsList] = useState<any[]>([])
  const [draftValues, setDraftValues] = useState<Record<string, string>>({})
  const [integrations, setIntegrations] = useState<any>(null)
  const [users, setUsers] = useState<any[]>([])
  const [roles, setRoles] = useState<any[]>([])
  const [auditLogs, setAuditLogs] = useState<any[]>([])
  const [orgName, setOrgName] = useState(activeOrg?.name || '')
  const [orgIndustry, setOrgIndustry] = useState(activeOrg?.industry || '')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [userModal, setUserModal] = useState(false)
  const [newUser, setNewUser] = useState({ full_name: '', email: '', password: '', role_name: 'inventory_manager' })

  const [inviteModal, setInviteModal] = useState(false)
  const [inviteForm, setInviteForm] = useState({ email: '', role_name: 'inventory_manager' })
  const [inviteLink, setInviteLink] = useState('')

  const loadData = useCallback(async () => {
    try {
      const [setRes, intRes, rRes] = await Promise.all([
        api.get('/settings'),
        api.get('/integrations/status'),
        api.get('/auth/roles'),
      ])
      setSettingsList(setRes.data || [])
      const dv: Record<string, string> = {}
      ;(setRes.data || []).forEach((s: any) => { dv[s.key] = s.value ?? '' })
      setDraftValues(dv)
      setIntegrations(intRes.data)
      setRoles(rRes.data || [])

      if (isAdmin) {
        const [uRes, aRes] = await Promise.all([api.get('/auth/users'), api.get('/auth/audit-logs?limit=50')])
        setUsers(uRes.data || [])
        setAuditLogs(aRes.data || [])
      }
    } catch (err) {
      setError(getApiError(err))
    }
  }, [isAdmin])

  useEffect(() => {
    loadData()
    setOrgName(activeOrg?.name || '')
    setOrgIndustry(activeOrg?.industry || '')
  }, [loadData, activeOrg])

  const saveOrgProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      await api.patch('/auth/organization', { name: orgName, industry: orgIndustry || undefined })
      setSuccess('Organisation profile updated.')
      await refreshMe()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const saveSetting = async (key: string) => {
    setError('')
    try {
      await api.patch(`/settings/${key}`, { value: draftValues[key] })
      if (key === 'currency_code') setCurrency(draftValues[key])
      setSuccess(`Setting "${key}" updated.`)
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api.post('/auth/users', newUser)
      setSuccess('Team member added to organisation.')
      setUserModal(false)
      setNewUser({ full_name: '', email: '', password: '', role_name: 'inventory_manager' })
      loadData()
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const createInvite = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    try {
      const { data } = await api.post('/auth/invitations', inviteForm)
      setInviteLink(data.invite_url)
      setSuccess(data.invite_note)
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const importDemo = async () => {
    if (!window.confirm('Import clearly labelled demonstration data into THIS organisation (tagged is_demo=true)?')) return
    setError('')
    try {
      const { data } = await api.post('/demo/import', { confirm: true })
      setSuccess(data.message)
      window.dispatchEvent(new CustomEvent('sw:live', { detail: { demo: true } }))
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const clearDemo = async () => {
    if (!window.confirm('Remove all demonstration records for THIS organisation?')) return
    setError('')
    try {
      const { data } = await api.delete('/demo/clear')
      setSuccess(data.message)
      window.dispatchEvent(new CustomEvent('sw:live', { detail: { demo_cleared: true } }))
    } catch (err) {
      setError(getApiError(err))
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Organisation Settings & System Health" subtitle="Manage organisation details, members, invitations, security audit logs, and live integration probes." />
      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      {integrations && (
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-600" /> Live Infrastructure & Integration Status
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 text-sm">
            <div className="p-3 rounded-lg border bg-slate-50">
              <div className="flex justify-between items-center mb-1"><span className="font-medium">Database</span><StatusBadge status={integrations.database.status} /></div>
              <div className="text-xs text-slate-500">Engine: {integrations.database.engine}</div>
            </div>
            <div className="p-3 rounded-lg border bg-slate-50">
              <div className="flex justify-between items-center mb-1"><span className="font-medium">Storage</span><StatusBadge status={integrations.storage?.provider === 's3' ? 'connected' : 'rule_based_fallback'} /></div>
              <div className="text-xs text-slate-500">{integrations.storage?.provider}</div>
            </div>
            <div className="p-3 rounded-lg border bg-slate-50">
              <div className="flex justify-between items-center mb-1"><span className="font-medium">Email SMTP</span><StatusBadge status={integrations.email_smtp?.status === 'configured' ? 'connected' : 'pending'} /></div>
              <div className="text-xs text-slate-500">{integrations.email_smtp?.status}</div>
            </div>
            <div className="p-3 rounded-lg border bg-slate-50">
              <div className="flex justify-between items-center mb-1"><span className="font-medium">ML Engine</span><StatusBadge status={integrations.ml_engine.status} /></div>
              <div className="text-xs text-slate-500">{integrations.ml_engine.algorithms.length} algorithms</div>
            </div>
            <div className="p-3 rounded-lg border bg-slate-50">
              <div className="flex justify-between items-center mb-1"><span className="font-medium">External FX</span><StatusBadge status={integrations.external_fx_api.status} /></div>
              <div className="text-xs text-slate-500 truncate">{integrations.external_fx_api.detail}</div>
            </div>
          </div>
        </div>
      )}

      {isAdmin && (
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" /> Organisation Profile
          </h3>
          <form onSubmit={saveOrgProfile} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div><label className="label">Organisation Name</label><input required className="input" value={orgName} onChange={(e) => setOrgName(e.target.value)} /></div>
            <div><label className="label">Industry</label><input className="input" value={orgIndustry} onChange={(e) => setOrgIndustry(e.target.value)} /></div>
            <button type="submit" className="btn-primary w-fit"><Save className="w-4 h-4" /> Save Profile</button>
          </form>
        </div>
      )}

      <div className="card p-5">
        <h3 className="text-sm font-semibold text-slate-900 mb-4">Organisation Parameters</h3>
        <div className="space-y-3">
          {settingsList.map((s) => (
            <div key={s.key} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2 border-b last:border-0 border-slate-100">
              <div>
                <div className="text-sm font-medium text-slate-900 font-mono">{s.key}</div>
                <div className="text-xs text-slate-500">{s.description}</div>
              </div>
              <div className="flex gap-2">
                <input className="input w-40" disabled={!isAdmin} value={draftValues[s.key] ?? ''} onChange={(e) => setDraftValues({ ...draftValues, [s.key]: e.target.value })} />
                {isAdmin && <button onClick={() => saveSetting(s.key)} className="btn-secondary text-xs"><Save className="w-3.5 h-3.5" /> Save</button>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {isAdmin && (
        <div className="card p-5 border-amber-200 bg-amber-50/40">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><Database className="w-4 h-4 text-amber-600" /> Optional Demonstration Data (Per Organisation)</h3>
          <p className="text-xs text-slate-600 mt-1 mb-3">Every organisation starts empty. You may optionally import clearly labelled demonstration rows scoped solely to <strong>{activeOrg?.name}</strong>.</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={importDemo} className="btn-secondary text-xs">Import Labelled Demo Data</button>
            <button onClick={clearDemo} className="btn-danger text-xs"><Trash2 className="w-3.5 h-3.5" /> Clear Demo Data</button>
          </div>
        </div>
      )}

      {isAdmin && (
        <div className="card p-5">
          <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-blue-600" /> Organisation Members & RBAC</h3>
            <div className="flex gap-2">
              <button onClick={() => { setInviteLink(''); setInviteModal(true) }} className="btn-secondary text-xs"><Mail className="w-3.5 h-3.5" /> Invite Link</button>
              <button onClick={() => setUserModal(true)} className="btn-primary text-xs"><UserPlus className="w-3.5 h-3.5" /> Add Member</button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-2.5">Name</th><th className="p-2.5">Email</th><th className="p-2.5">Role</th><th className="p-2.5">Status</th></tr></thead>
              <tbody className="divide-y">
                {users.map((u) => (
                  <tr key={u.membership_id || u.id}>
                    <td className="p-2.5 font-medium">{u.full_name}</td>
                    <td className="p-2.5 text-xs text-slate-600">{u.email}</td>
                    <td className="p-2.5">{u.role?.display_name}</td>
                    <td className="p-2.5"><StatusBadge status={u.is_active ? 'ready' : 'cancelled'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {isAdmin && auditLogs.length > 0 && (
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Organisation Audit Log</h3>
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 sticky top-0 uppercase text-slate-500"><tr><th className="p-2">Time</th><th className="p-2">User</th><th className="p-2">Action</th><th className="p-2">Entity</th></tr></thead>
              <tbody className="divide-y">
                {auditLogs.map((a) => (
                  <tr key={a.id}><td className="p-2 text-slate-500 whitespace-nowrap">{new Date(a.created_at).toLocaleString()}</td><td className="p-2">{a.user_email || 'System'}</td><td className="p-2 font-mono">{a.action}</td><td className="p-2 text-slate-500">{a.entity_type} {a.entity_id ? `#${a.entity_id}` : ''}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={userModal} title="Add Organisation Member" onClose={() => setUserModal(false)}>
        <form onSubmit={createUser} className="space-y-3">
          <div><label className="label">Full Name *</label><input required className="input" value={newUser.full_name} onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })} /></div>
          <div><label className="label">Email *</label><input type="email" required className="input" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} /></div>
          <div><label className="label">Password (used if account is new) *</label><input type="password" minLength={8} required className="input" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} /></div>
          <div><label className="label">Role *</label><select className="input" value={newUser.role_name} onChange={(e) => setNewUser({ ...newUser, role_name: e.target.value })}>{roles.map((r) => <option key={r.name} value={r.name}>{r.display_name}</option>)}</select></div>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setUserModal(false)} className="btn-secondary">Cancel</button><button type="submit" className="btn-primary">Add Member</button></div>
        </form>
      </Modal>

      <Modal open={inviteModal} title="Create Organisation Invitation Link" onClose={() => setInviteModal(false)}>
        <form onSubmit={createInvite} className="space-y-3">
          <div><label className="label">Invitee Email *</label><input type="email" required className="input" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} /></div>
          <div><label className="label">Role *</label><select className="input" value={inviteForm.role_name} onChange={(e) => setInviteForm({ ...inviteForm, role_name: e.target.value })}>{roles.map((r) => <option key={r.name} value={r.name}>{r.display_name}</option>)}</select></div>
          {inviteLink && (
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs break-all">
              <div className="font-semibold text-blue-800 mb-1">Share securely with invitee:</div>
              <code>{inviteLink}</code>
            </div>
          )}
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setInviteModal(false)} className="btn-secondary">Close</button><button type="submit" className="btn-primary">Generate Link</button></div>
        </form>
      </Modal>
    </div>
  )
}
