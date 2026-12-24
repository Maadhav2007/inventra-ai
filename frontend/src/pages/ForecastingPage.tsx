import React, { useEffect, useState, useCallback } from 'react'
import { BrainCircuit, Upload, Download, Play, AlertTriangle, CheckCircle2 } from 'lucide-react'
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts'
import { api, API_BASE, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { AlertBanner, EmptyState, PageHeader, StatusBadge } from '../components/UI'

export function ForecastingPage() {
  const { canManageInventory } = useAuth()
  const [products, setProducts] = useState<any[]>([])
  const [selectedProduct, setSelectedProduct] = useState('')
  const [horizon, setHorizon] = useState(30)
  const [forecastResult, setForecastResult] = useState<any>(null)
  const [running, setRunning] = useState(false)
  const [modelsHistory, setModelsHistory] = useState<any[]>([])
  const [imports, setImports] = useState<any[]>([])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Import wizard state
  const [preview, setPreview] = useState<any>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [autoCreate, setAutoCreate] = useState(true)
  const [importing, setImporting] = useState(false)
  const [jobErrors, setJobErrors] = useState<any[] | null>(null)

  const loadBase = useCallback(async () => {
    try {
      const [pRes, mRes, iRes] = await Promise.all([
        api.get('/products'),
        api.get('/forecast/models'),
        api.get('/imports'),
      ])
      const prods = pRes.data.items || []
      setProducts(prods)
      setModelsHistory(mRes.data || [])
      setImports(iRes.data || [])
      if (prods.length > 0 && !selectedProduct) setSelectedProduct(String(prods[0].id))
    } catch (err) {
      setError(getApiError(err))
    }
  }, [selectedProduct])

  useEffect(() => {
    loadBase()
  }, [loadBase])

  useEffect(() => {
    if (!selectedProduct) return
    api.get(`/forecast/product/${selectedProduct}`).then((r) => setForecastResult(r.data)).catch(() => {})
  }, [selectedProduct])

  const runForecast = async () => {
    if (!selectedProduct) return
    setError('')
    setSuccess('')
    setRunning(true)
    try {
      const { data } = await api.post('/forecast/run', {
        product_id: Number(selectedProduct),
        horizon_days: horizon,
      })
      setForecastResult(data)
      if (data.status === 'success') {
        setSuccess(`Forecast generated using ${data.model.model_name} (RMSE: ${data.model.rmse}).`)
      }
      loadBase()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setRunning(false)
    }
  }

  const handleFilePreview = async (file: File) => {
    setError('')
    setSuccess('')
    const fd = new FormData()
    fd.append('file', file)
    try {
      const { data } = await api.post('/imports/preview?dataset_type=sales', fd)
      setPreview(data)
      setMapping(data.suggested_mapping || {})
    } catch (err) {
      setError(getApiError(err))
    }
  }

  const confirmImport = async () => {
    if (!preview) return
    setError('')
    setImporting(true)
    try {
      const { data } = await api.post('/imports/confirm', {
        import_job_id: preview.import_job_id,
        dataset_type: 'sales',
        column_mapping: mapping,
        auto_create_missing_products: autoCreate,
      })
      setSuccess(`Import finished: ${data.imported_rows} imported, ${data.duplicate_rows} duplicates skipped, ${data.error_rows} errors.`)
      setPreview(null)
      setMapping({})
      loadBase()
    } catch (err) {
      setError(getApiError(err))
    } finally {
      setImporting(false)
    }
  }

  const combinedSeries = (() => {
    if (!forecastResult) return []
    const hist = (forecastResult.historical_series || []).map((h: any) => ({
      date: h.date,
      historical: h.demand,
    }))
    const fc = (forecastResult.forecast_series || []).map((f: any) => ({
      date: f.date,
      predicted: f.predicted_demand,
      band: f.lower_bound !== null && f.upper_bound !== null ? [f.lower_bound, f.upper_bound] : undefined,
    }))
    return [...hist, ...fc]
  })()

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Demand Forecasting & Data Import"
        subtitle="Upload validated historical sales CSV/Excel files and train real chronological ML forecasting models."
        actions={
          <a href={`${API_BASE}/imports/template`} className="btn-secondary">
            <Download className="w-4 h-4" /> Blank CSV Template
          </a>
        }
      />

      <AlertBanner type="error" message={error} onClose={() => setError('')} />
      <AlertBanner type="success" message={success} onClose={() => setSuccess('')} />

      {/* Forecasting Controls */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1">
            <label className="label">Product to Forecast</label>
            <select className="input" value={selectedProduct} onChange={(e) => setSelectedProduct(e.target.value)}>
              <option value="">Select product...</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
              ))}
            </select>
          </div>
          <div className="w-44">
            <label className="label">Forecast Horizon</label>
            <select className="input" value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>
              <option value={7}>Next 7 days</option>
              <option value={15}>Next 15 days</option>
              <option value={30}>Next 30 days</option>
              <option value={60}>Next 60 days</option>
            </select>
          </div>
          {canManageInventory && (
            <button onClick={runForecast} disabled={running || !selectedProduct} className="btn-primary">
              <Play className="w-4 h-4" /> {running ? 'Training Models...' : 'Run AI Forecast'}
            </button>
          )}
        </div>

        {forecastResult?.status === 'insufficient_data' && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-4 flex items-start gap-3 text-sm text-amber-800">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Insufficient Historical Data</div>
              <p className="mt-1">{forecastResult.message}</p>
            </div>
          </div>
        )}

        {forecastResult?.model && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-100">
              <div className="text-[11px] uppercase text-blue-600 font-semibold">Selected Model</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">{forecastResult.model.model_name}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border">
              <div className="text-[11px] uppercase text-slate-500 font-semibold">Expected Total ({forecastResult.horizon_days}d)</div>
              <div className="text-lg font-bold text-slate-900">{formatNumber(forecastResult.expected_total_demand)} units</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border">
              <div className="text-[11px] uppercase text-slate-500 font-semibold">MAE</div>
              <div className="text-lg font-bold text-slate-900">{forecastResult.model.mae ?? '—'}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border">
              <div className="text-[11px] uppercase text-slate-500 font-semibold">RMSE</div>
              <div className="text-lg font-bold text-slate-900">{forecastResult.model.rmse ?? '—'}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border">
              <div className="text-[11px] uppercase text-slate-500 font-semibold">MAPE (non-zero days)</div>
              <div className="text-lg font-bold text-slate-900">{forecastResult.model.mape !== null ? `${forecastResult.model.mape}%` : 'N/A (zeros)'}</div>
            </div>
          </div>
        )}

        {combinedSeries.length > 0 ? (
          <div className="h-80 pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={combinedSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="band" fill="#dbeafe" stroke="none" name="90% Empirical Interval" />
                <Line type="monotone" dataKey="historical" stroke="#0f172a" strokeWidth={2} dot={false} name="Historical Demand" />
                <Line type="monotone" dataKey="predicted" stroke="#2563eb" strokeWidth={2} strokeDasharray="5 5" dot={false} name="Predicted Demand" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState
            icon={<BrainCircuit className="w-6 h-6" />}
            title="No historical series available"
            description="Select a product with recorded sales or upload a historical sales CSV/Excel file below."
          />
        )}

        {forecastResult?.candidate_metrics?.length > 0 && (
          <div>
            <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">Chronological Holdout Model Comparison</h4>
            <table className="w-full text-sm border rounded-lg overflow-hidden">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Model</th>
                  <th className="px-3 py-2 text-right">MAE</th>
                  <th className="px-3 py-2 text-right">RMSE</th>
                  <th className="px-3 py-2 text-right">MAPE</th>
                  <th className="px-3 py-2">Selected</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {forecastResult.candidate_metrics.map((c: any) => (
                  <tr key={c.algorithm}>
                    <td className="px-3 py-2 font-medium">{c.model_name}</td>
                    <td className="px-3 py-2 text-right">{c.mae}</td>
                    <td className="px-3 py-2 text-right font-semibold">{c.rmse}</td>
                    <td className="px-3 py-2 text-right">{c.mape !== null ? `${c.mape}%` : 'N/A'}</td>
                    <td className="px-3 py-2 text-center">
                      {c.algorithm === forecastResult.model?.algorithm && <CheckCircle2 className="w-4 h-4 text-emerald-600 inline" />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* CSV / Excel Import Wizard */}
      {canManageInventory && (
        <div className="card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Historical Sales Import (CSV / Excel)</h3>
              <p className="text-xs text-slate-500">Map your file's column names interactively. Duplicates and invalid rows are detected and reported.</p>
            </div>
            <label className="btn-primary cursor-pointer">
              <Upload className="w-4 h-4" /> Upload File
              <input type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={(e) => e.target.files?.[0] && handleFilePreview(e.target.files[0])} />
            </label>
          </div>

          {preview && (
            <div className="space-y-4 border-t pt-4">
              <div className="text-sm font-medium text-slate-700">
                Loaded <strong>{preview.filename}</strong> ({preview.total_rows} rows detected). Map columns below:
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {['date', 'sku', 'product_name', 'quantity', 'unit_price', 'invoice_number', 'customer_name'].map((field) => (
                  <div key={field}>
                    <label className="label capitalize">
                      {field.replace(/_/g, ' ')} {['date', 'quantity'].includes(field) && '*'}
                    </label>
                    <select
                      className="input"
                      value={mapping[field] || ''}
                      onChange={(e) => setMapping({ ...mapping, [field]: e.target.value })}
                    >
                      <option value="">— Skip —</option>
                      {preview.columns.map((c: string) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={autoCreate} onChange={(e) => setAutoCreate(e.target.checked)} />
                Automatically create missing products referenced in the uploaded file
              </label>

              <div className="overflow-x-auto border rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50">
                    <tr>{preview.columns.map((c: string) => <th key={c} className="p-2 whitespace-nowrap">{c}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y">
                    {preview.preview_rows.slice(0, 5).map((r: any, i: number) => (
                      <tr key={i}>{preview.columns.map((c: string) => <td key={c} className="p-2 whitespace-nowrap">{r[c]}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end gap-2">
                <button onClick={() => setPreview(null)} className="btn-secondary">Cancel</button>
                <button onClick={confirmImport} disabled={importing} className="btn-primary">
                  {importing ? 'Importing...' : 'Validate & Confirm Import'}
                </button>
              </div>
            </div>
          )}

          {imports.length > 0 && (
            <div className="border-t pt-4">
              <h4 className="text-xs font-semibold uppercase text-slate-500 mb-2">Import History</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="p-2">File</th>
                      <th className="p-2">Status</th>
                      <th className="p-2 text-right">Total</th>
                      <th className="p-2 text-right">Imported</th>
                      <th className="p-2 text-right">Duplicates</th>
                      <th className="p-2 text-right">Errors</th>
                      <th className="p-2">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {imports.map((j) => (
                      <tr key={j.id}>
                        <td className="p-2 font-medium">{j.filename}</td>
                        <td className="p-2"><StatusBadge status={j.status} /></td>
                        <td className="p-2 text-right">{j.total_rows}</td>
                        <td className="p-2 text-right text-emerald-700 font-semibold">{j.imported_rows}</td>
                        <td className="p-2 text-right">{j.duplicate_rows}</td>
                        <td className="p-2 text-right text-rose-600">{j.error_rows}</td>
                        <td className="p-2">
                          {j.error_rows > 0 && (
                            <button
                              onClick={async () => {
                                const { data } = await api.get(`/imports/${j.id}/errors`)
                                setJobErrors(data)
                              }}
                              className="text-blue-600 underline"
                            >
                              View Errors
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Model Versions History */}
      {modelsHistory.length > 0 && (
        <div className="card p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Trained Model Registry</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 uppercase text-slate-500">
                <tr>
                  <th className="p-2">Product</th>
                  <th className="p-2">Model</th>
                  <th className="p-2">Horizon</th>
                  <th className="p-2">Data Span</th>
                  <th className="p-2 text-right">MAE</th>
                  <th className="p-2 text-right">RMSE</th>
                  <th className="p-2">Active</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {modelsHistory.map((m) => (
                  <tr key={m.id}>
                    <td className="p-2 font-medium">{m.product_name}</td>
                    <td className="p-2">{m.model_name}</td>
                    <td className="p-2">{m.horizon_days}d</td>
                    <td className="p-2 text-slate-500">{m.train_start_date} → {m.train_end_date} ({m.data_points}d)</td>
                    <td className="p-2 text-right">{m.mae}</td>
                    <td className="p-2 text-right font-semibold">{m.rmse}</td>
                    <td className="p-2">{m.is_active ? <StatusBadge status="ready" /> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {jobErrors && (
        <div className="card p-4 border-rose-200 bg-rose-50">
          <div className="flex justify-between items-center mb-2">
            <h4 className="text-sm font-semibold text-rose-800">Import Row Errors</h4>
            <button onClick={() => setJobErrors(null)} className="text-xs underline text-rose-700">Close</button>
          </div>
          <ul className="text-xs text-rose-700 space-y-1 max-h-48 overflow-y-auto">
            {jobErrors.map((e, i) => <li key={i}>Row {e.row_number} ({e.field_name}): {e.error_message}</li>)}
          </ul>
        </div>
      )}
    </div>
  )
}
