import React, { useCallback, useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser'
import { BarcodeFormat, DecodeHintType } from '@zxing/library'
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Keyboard,
  Loader2,
  RefreshCw,
  ScanBarcode,
  ShieldAlert,
  AlertTriangle,
  Package,
  Search,
} from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { Modal, StatusBadge } from './UI'

export type ScannerMode = 'lookup' | 'capture' | 'add_to_sale'

type CamPermissionState =
  | 'checking'
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'unsupported'
  | 'insecure'
  | 'no_camera'

interface Props {
  open: boolean
  onClose: () => void
  mode?: ScannerMode
  title?: string
  onCodeCaptured?: (code: string, product?: any | null) => void
  onSelectProduct?: (product: any) => void
}

const SUPPORTED_FORMATS = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.ITF,
  BarcodeFormat.CODABAR,
  BarcodeFormat.QR_CODE,
  BarcodeFormat.DATA_MATRIX,
  BarcodeFormat.PDF_417,
]

function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
}

export function BarcodeScannerModal({
  open,
  onClose,
  mode = 'lookup',
  title = 'Barcode Scanner',
  onCodeCaptured,
  onSelectProduct,
}: Props) {
  const { currency } = useAuth()
  const [tab, setTab] = useState<'camera' | 'external'>('camera')

  const [permState, setPermState] = useState<CamPermissionState>('checking')
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('')
  const [cameraActive, setCameraActive] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [cameraBusy, setCameraBusy] = useState(false)
  const [cameraError, setCameraError] = useState('')

  const [manualCode, setManualCode] = useState('')
  const [lastScanned, setLastScanned] = useState('')
  const [lookupLoading, setLookupLoading] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const [foundProduct, setFoundProduct] = useState<any | null>(null)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const readerRef = useRef<BrowserMultiFormatReader | null>(null)
  const externalInputRef = useRef<HTMLInputElement | null>(null)
  const lastEmitRef = useRef<{ code: string; at: number }>({ code: '', at: 0 })

  const stopCameraAndScanner = useCallback(() => {
    try {
      controlsRef.current?.stop()
    } catch {
      // ignore cleanup errors
    }
    controlsRef.current = null
    setScanning(false)

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {
          // ignore
        }
      })
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraActive(false)
  }, [])

  const enumerateCameras = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return []
    const devices = await navigator.mediaDevices.enumerateDevices()
    const videoInputs = devices.filter((d) => d.kind === 'videoinput')
    setCameras(videoInputs)

    if (videoInputs.length === 0) {
      setPermState((prev) => (prev === 'granted' ? 'no_camera' : prev))
      return videoInputs
    }

    setSelectedDeviceId((current) => {
      if (current && videoInputs.some((d) => d.deviceId === current)) return current
      if (isMobileDevice()) {
        const rear = videoInputs.find((d) => /back|rear|environment/i.test(d.label))
        if (rear) return rear.deviceId
      }
      return videoInputs[0].deviceId
    })
    return videoInputs
  }, [])

  const checkEnvironmentAndPermission = useCallback(async (): Promise<CamPermissionState> => {
    setCameraError('')
    if (typeof window === 'undefined') return 'unsupported'

    if (!window.isSecureContext) {
      setPermState('insecure')
      setCameraError(
        'Camera access requires a secure HTTPS connection (or localhost). Open this site using https://.'
      )
      return 'insecure'
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPermState('unsupported')
      setCameraError(
        'This browser does not support camera access (navigator.mediaDevices.getUserMedia). Use a modern version of Chrome, Edge, Firefox, or Safari, or switch to the USB/Bluetooth Scanner tab.'
      )
      return 'unsupported'
    }

    let resolved: CamPermissionState = 'prompt'
    if (navigator.permissions?.query) {
      try {
        const status = await navigator.permissions.query({ name: 'camera' as PermissionName })
        resolved = status.state as CamPermissionState
        setPermState(resolved)
        status.onchange = () => {
          setPermState(status.state as CamPermissionState)
          if (status.state === 'granted') {
            enumerateCameras().catch(() => {})
          }
        }
      } catch {
        // Safari/Firefox may not support querying 'camera' permission
        setPermState('prompt')
      }
    } else {
      setPermState('prompt')
    }

    try {
      const list = await enumerateCameras()
      if (list.length === 0 && resolved !== 'prompt') {
        resolved = 'no_camera'
        setPermState('no_camera')
      }
    } catch {
      // ignore pre-permission enumerate errors
    }
    return resolved
  }, [enumerateCameras])

  const lookupBarcode = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim()
      if (!code) return

      setLastScanned(code)
      setLookupLoading(true)
      setLookupError('')
      setFoundProduct(null)

      try {
        const { data } = await api.get(`/products/lookup/${encodeURIComponent(code)}`)
        setFoundProduct(data)
        if (mode === 'capture' && onCodeCaptured) {
          onCodeCaptured(code, data)
        }
      } catch (err: any) {
        if (err?.response?.status === 404) {
          setLookupError(`No product found in your organisation for barcode/SKU "${code}".`)
          if (mode === 'capture' && onCodeCaptured) {
            onCodeCaptured(code, null)
          }
        } else {
          setLookupError(getApiError(err, 'Failed to look up barcode.'))
        }
      } finally {
        setLookupLoading(false)
      }
    },
    [mode, onCodeCaptured]
  )

  const handleDetectedCode = useCallback(
    (rawText: string) => {
      const cleaned = rawText.trim()
      if (!cleaned) return
      const now = Date.now()
      if (lastEmitRef.current.code === cleaned && now - lastEmitRef.current.at < 2000) {
        return
      }
      lastEmitRef.current = { code: cleaned, at: now }
      lookupBarcode(cleaned)
    },
    [lookupBarcode]
  )

  const startScanningFromVideo = useCallback(async () => {
    if (!videoRef.current || !videoRef.current.srcObject) return
    setCameraError('')
    try {
      if (!readerRef.current) {
        const hints = new Map()
        hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_FORMATS)
        hints.set(DecodeHintType.TRY_HARDER, true)
        readerRef.current = new BrowserMultiFormatReader(hints, {
          delayBetweenScanAttempts: 200,
        })
      }
      try {
        controlsRef.current?.stop()
      } catch {
        // ignore
      }
      setScanning(true)
      // Decode directly from the active <video> element so we reuse our single MediaStream
      // (avoids opening a duplicate getUserMedia stream that fails on laptop webcams).
      const controls = await readerRef.current.decodeFromVideoElement(
        videoRef.current,
        (result) => {
          if (result) {
            handleDetectedCode(result.getText())
          }
        }
      )
      controlsRef.current = controls
    } catch (err: any) {
      setScanning(false)
      setCameraError(err?.message || 'Unable to start barcode decoder on video feed.')
    }
  }, [handleDetectedCode])

  const enableAndStartCamera = useCallback(
    async (overrideDeviceId?: string, autoStartScan = true) => {
      setCameraError('')
      if (!window.isSecureContext) {
        setPermState('insecure')
        setCameraError('Camera access requires HTTPS (or localhost).')
        return
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setPermState('unsupported')
        setCameraError('Your browser does not support camera access.')
        return
      }

      setCameraBusy(true)
      stopCameraAndScanner()

      const targetDevice = overrideDeviceId ?? selectedDeviceId
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: targetDevice
          ? { deviceId: { exact: targetDevice }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : isMobileDevice()
          ? { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
      }

      let stream: MediaStream | null = null
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints)
      } catch (err: any) {
        // Fallback for laptop webcams that reject ideal/exact resolution constraints
        if (err?.name === 'OverconstrainedError' || err?.name === 'ConstraintNotSatisfiedError') {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true })
          } catch (fallbackErr: any) {
            err = fallbackErr
          }
        }
        if (!stream) {
          setCameraBusy(false)
          const name = err?.name || ''
          if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
            setPermState('denied')
            setCameraError(
              'Camera permission was blocked. Enable camera access for this site in your browser settings and click Retry Permission.'
            )
          } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            setPermState('no_camera')
            setCameraError(
              'No camera device was detected on this computer or phone. Connect a webcam or use the USB / Bluetooth Scanner tab.'
            )
          } else if (name === 'NotReadableError' || name === 'TrackStartError') {
            setCameraError(
              'Camera is currently in use by another application or browser tab (e.g., Zoom, Teams, Camera app). Close it and try again.'
            )
          } else if (name === 'SecurityError') {
            setPermState('insecure')
            setCameraError('Camera access blocked by browser security policy (requires HTTPS).')
          } else {
            setCameraError(err?.message || 'Failed to activate camera device.')
          }
          return
        }
      }

      streamRef.current = stream
      setPermState('granted')
      setCameraActive(true)

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        try {
          await videoRef.current.play()
        } catch {
          // autoplay might settle once metadata loads
        }
      }

      // Re-enumerate AFTER permission is granted so laptop/USB webcam labels appear
      try {
        const list = await enumerateCameras()
        const activeTrack = stream.getVideoTracks()[0]
        const actualId = activeTrack?.getSettings?.()?.deviceId
        if (actualId && list.some((d) => d.deviceId === actualId)) {
          setSelectedDeviceId(actualId)
        }
      } catch {
        // ignore
      }

      setCameraBusy(false)

      if (autoStartScan) {
        await startScanningFromVideo()
      }
    },
    [selectedDeviceId, stopCameraAndScanner, enumerateCameras, startScanningFromVideo]
  )

  useEffect(() => {
    if (!open) {
      stopCameraAndScanner()
      setCameraError('')
      lastEmitRef.current = { code: '', at: 0 }
      return
    }
    lastEmitRef.current = { code: '', at: 0 }
    checkEnvironmentAndPermission()
    return () => {
      stopCameraAndScanner()
    }
  }, [open, checkEnvironmentAndPermission, stopCameraAndScanner])

  useEffect(() => {
    if (!open) return
    if (tab === 'external') {
      stopCameraAndScanner()
      setTimeout(() => externalInputRef.current?.focus(), 80)
    }
  }, [open, tab, stopCameraAndScanner])

  const permBadge = () => {
    const map: Record<CamPermissionState, { label: string; cls: string }> = {
      checking: { label: 'Checking...', cls: 'bg-slate-100 text-slate-600' },
      prompt: { label: 'Permission Required', cls: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200' },
      granted: { label: cameraActive ? 'Granted · Active' : 'Granted', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
      denied: { label: 'Blocked / Denied', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
      no_camera: { label: 'No Camera Found', cls: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200' },
      insecure: { label: 'HTTPS Required', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
      unsupported: { label: 'Unsupported Browser', cls: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200' },
    }
    const item = map[permState]
    return <span className={`badge ${item.cls}`}>{item.label}</span>
  }

  return (
    <Modal
      open={open}
      title={title}
      onClose={() => {
        stopCameraAndScanner()
        onClose()
      }}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        {/* Scanning Method Tabs */}
        <div className="flex rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setTab('camera')}
            className={`flex-1 inline-flex items-center justify-center gap-2 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors ${
              tab === 'camera' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Camera className="w-4 h-4" /> Camera Scanner
          </button>
          <button
            type="button"
            onClick={() => setTab('external')}
            className={`flex-1 inline-flex items-center justify-center gap-2 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors ${
              tab === 'external' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Keyboard className="w-4 h-4" /> USB / Bluetooth & Manual
          </button>
        </div>

        {/* Camera Tab */}
        {tab === 'camera' && (
          <div className="space-y-3">
            {/* Permission Status & Camera Selector */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span className="font-medium text-slate-700">Camera Permission:</span>
                {permBadge()}
              </div>
              {cameras.length > 0 && (
                <div className="flex items-center gap-2 min-w-0">
                  <label htmlFor="cam-select" className="text-xs text-slate-500 shrink-0">
                    Camera:
                  </label>
                  <select
                    id="cam-select"
                    className="input py-1 text-xs min-w-[160px]"
                    value={selectedDeviceId}
                    onChange={(e) => {
                      const id = e.target.value
                      setSelectedDeviceId(id)
                      if (cameraActive) {
                        enableAndStartCamera(id, true)
                      }
                    }}
                  >
                    {cameras.map((cam, idx) => (
                      <option key={cam.deviceId || idx} value={cam.deviceId}>
                        {cam.label || `Camera ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Live Video Preview */}
            <div className="relative rounded-xl overflow-hidden bg-slate-900 aspect-video flex items-center justify-center border border-slate-200">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
              />
              {cameraActive && scanning && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-[70%] h-[42%] border-2 border-blue-400/90 rounded-lg shadow-[0_0_0_9999px_rgba(15,23,42,0.28)]" />
                </div>
              )}
              {!cameraActive && (
                <div className="text-center px-6 py-8 text-slate-300 space-y-2">
                  <ScanBarcode className="w-10 h-10 mx-auto text-slate-400" />
                  <p className="text-sm font-medium text-white">Camera preview inactive</p>
                  <p className="text-xs text-slate-400 max-w-sm">
                    Click <strong>Enable Camera</strong> to trigger your browser's native camera
                    permission prompt. Works with laptop webcams, USB webcams, Android, and iPhone.
                  </p>
                </div>
              )}
            </div>

            {/* Camera Controls */}
            <div className="flex flex-wrap gap-2">
              {!cameraActive ? (
                <button
                  type="button"
                  disabled={cameraBusy || permState === 'insecure' || permState === 'unsupported'}
                  onClick={() => enableAndStartCamera(undefined, true)}
                  className="btn-primary text-xs sm:text-sm"
                >
                  {cameraBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                  Enable Camera
                </button>
              ) : (
                <>
                  {!scanning ? (
                    <button
                      type="button"
                      onClick={startScanningFromVideo}
                      className="btn-primary text-xs sm:text-sm"
                    >
                      <ScanBarcode className="w-4 h-4" /> Start Scanning
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-medium text-emerald-700">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Scanning for barcodes...
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={stopCameraAndScanner}
                    className="btn-secondary text-xs sm:text-sm"
                  >
                    <CameraOff className="w-4 h-4" /> Stop Camera
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={async () => {
                  const fresh = await checkEnvironmentAndPermission()
                  if (fresh !== 'insecure' && fresh !== 'unsupported') {
                    await enableAndStartCamera(undefined, true)
                  }
                }}
                className="btn-secondary text-xs sm:text-sm"
              >
                <RefreshCw className="w-4 h-4" /> Retry Permission
              </button>
            </div>

            {/* Detailed Error / Recovery Instructions */}
            {cameraError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 space-y-2">
                <div className="flex items-start gap-2 font-medium">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{cameraError}</span>
                </div>
                {permState === 'denied' && (
                  <div className="pl-6 space-y-1 text-rose-700">
                    <div className="font-semibold">How to re-enable camera access:</div>
                    <ul className="list-disc pl-4 space-y-0.5">
                      <li><strong>Chrome / Edge (Laptop):</strong> Click the lock/tune icon left of the URL → set <em>Camera</em> to <em>Allow</em> → refresh.</li>
                      <li><strong>Safari (Mac / iPhone):</strong> Settings → Websites / Safari → Camera → set this site to <em>Allow</em>.</li>
                      <li><strong>Android Chrome:</strong> Tap the lock/tune icon in the address bar → Permissions → Camera → <em>Allow</em>.</li>
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* USB / Bluetooth / Manual Tab */}
        {tab === 'external' && (
          <div className="space-y-3">
            <div className="p-3.5 rounded-lg bg-blue-50/70 border border-blue-200 text-xs text-blue-900 space-y-1">
              <div className="font-semibold">External USB & Bluetooth Barcode Scanners</div>
              <p>
                Connect any HID (keyboard-mode) USB or Bluetooth scanner, focus the input below (or
                scan directly on the Products / Sales pages), and pull the trigger. Completed scans
                ending with Enter or Tab are looked up automatically.
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (manualCode.trim()) {
                  lookupBarcode(manualCode)
                  setManualCode('')
                }
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={externalInputRef}
                  className="input pl-9 font-mono"
                  placeholder="Scan barcode or type barcode / SKU..."
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                />
              </div>
              <button type="submit" disabled={!manualCode.trim() || lookupLoading} className="btn-primary">
                Look Up
              </button>
            </form>
          </div>
        )}

        {/* Live Lookup Status & Product Details Card */}
        {(lastScanned || lookupLoading || lookupError || foundProduct) && (
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500">
                Last scanned code: <strong className="font-mono text-slate-900">{lastScanned || '—'}</strong>
              </span>
              {lookupLoading && (
                <span className="inline-flex items-center gap-1 text-blue-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Looking up database...
                </span>
              )}
            </div>

            {lookupError && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 flex items-start justify-between gap-3 text-xs text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>{lookupError}</span>
                </div>
                {mode === 'capture' && lastScanned && (
                  <button
                    type="button"
                    onClick={() => {
                      onCodeCaptured?.(lastScanned, null)
                      onClose()
                    }}
                    className="btn-primary text-xs py-1 px-2.5 shrink-0"
                  >
                    Use Code
                  </button>
                )}
              </div>
            )}

            {foundProduct && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <Package className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-semibold text-slate-900">{foundProduct.name}</h4>
                        <StatusBadge status={foundProduct.stock_status} />
                      </div>
                      <div className="text-xs font-mono text-slate-600 mt-0.5">
                        SKU: {foundProduct.sku} · Barcode: {foundProduct.barcode || '—'}
                      </div>
                    </div>
                  </div>
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Available Qty</div>
                    <div className="font-semibold text-slate-900 text-sm tabular-nums mt-0.5">
                      {formatNumber(foundProduct.available_stock)} {foundProduct.unit}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Selling Price</div>
                    <div className="font-semibold text-slate-900 text-sm tabular-nums mt-0.5">
                      {formatMoney(foundProduct.selling_price, currency)}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Category</div>
                    <div className="font-medium text-slate-800 truncate mt-0.5">
                      {foundProduct.category_name || '—'}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Supplier</div>
                    <div className="font-medium text-slate-800 truncate mt-0.5">
                      {foundProduct.supplier_name || '—'}
                    </div>
                  </div>
                </div>

                {(onSelectProduct || mode === 'capture') && (
                  <div className="flex justify-end gap-2">
                    {onSelectProduct && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectProduct(foundProduct)
                          if (mode !== 'add_to_sale') onClose()
                        }}
                        className="btn-primary text-xs"
                      >
                        {mode === 'add_to_sale' ? 'Add to Sale Cart' : 'Select Product'}
                      </button>
                    )}
                    {mode === 'capture' && (
                      <button
                        type="button"
                        onClick={() => {
                          onCodeCaptured?.(lastScanned, foundProduct)
                          onClose()
                        }}
                        className="btn-secondary text-xs"
                      >
                        Use Barcode
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
