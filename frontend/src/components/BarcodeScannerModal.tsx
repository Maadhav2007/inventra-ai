import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BrowserMultiFormatReader } from '@zxing/browser'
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
  Search,
  Plus,
  Warehouse,
} from 'lucide-react'
import { api, formatMoney, formatNumber, getApiError } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { Modal, StatusBadge } from './UI'
import { SecureProductImage } from './SecureProductImage'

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
  onAddNewWithBarcode?: (barcode: string) => void
}

const SUPPORTED_ZXING_FORMATS = [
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

const NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
  'data_matrix',
  'pdf417',
]

function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
}

function cleanCode(raw: string): string {
  // Remove invisible scanner control characters and trim whitespace
  return (raw || '').replace(/[\x00-\x1f\x7f]/g, '').trim()
}

export function BarcodeScannerModal({
  open,
  onClose,
  mode = 'lookup',
  title = 'Barcode Scanner — Product Identification',
  onCodeCaptured,
  onSelectProduct,
  onAddNewWithBarcode,
}: Props) {
  const { currency, canManageInventory } = useAuth()
  const navigate = useNavigate()
  const [tab, setTab] = useState<'camera' | 'external'>('camera')

  const [permState, setPermState] = useState<CamPermissionState>('checking')
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('')
  const [cameraActive, setCameraActive] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [cameraBusy, setCameraBusy] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [decoderEngine, setDecoderEngine] = useState('')

  const [manualCode, setManualCode] = useState('')
  const [lastScanned, setLastScanned] = useState('')
  const [lastFormat, setLastFormat] = useState('')
  const [lookupLoading, setLookupLoading] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const [notFoundCode, setNotFoundCode] = useState('')
  const [foundProduct, setFoundProduct] = useState<any | null>(null)
  const [extLoading, setExtLoading] = useState(false)
  const [extResult, setExtResult] = useState<any | null>(null)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const decodingRef = useRef(false)
  const readerRef = useRef<BrowserMultiFormatReader | null>(null)
  const nativeDetectorRef = useRef<any>(null)
  const externalInputRef = useRef<HTMLInputElement | null>(null)
  const lastEmitRef = useRef<{ code: string; at: number }>({ code: '', at: 0 })

  const stopDecoderLoop = useCallback(() => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current)
      scanTimerRef.current = null
    }
    decodingRef.current = false
    setScanning(false)
  }, [])

  const stopCameraAndScanner = useCallback(() => {
    stopDecoderLoop()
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
  }, [stopDecoderLoop])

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
        'This browser does not support camera access (navigator.mediaDevices.getUserMedia). Use a modern browser or switch to the USB / Bluetooth Scanner tab.'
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
    async (rawCode: string, formatLabel = '') => {
      const code = cleanCode(rawCode)
      if (!code) return

      setLastScanned(code)
      setLastFormat(formatLabel)
      setLookupLoading(true)
      setLookupError('')
      setNotFoundCode('')
      setFoundProduct(null)

      try {
        const { data } = await api.get(`/products/lookup/${encodeURIComponent(code)}`)
        setFoundProduct(data)
        if (mode === 'capture' && onCodeCaptured) {
          onCodeCaptured(code, data)
        }
      } catch (err: any) {
        if (err?.response?.status === 404) {
          setNotFoundCode(code)
          setLookupError('Product Not Found – This Barcode Is Not Registered.')
          if (mode === 'capture' && onCodeCaptured) {
            onCodeCaptured(code, null)
          }
        } else {
          setLookupError(getApiError(err, 'Failed to look up barcode in database.'))
        }
      } finally {
        setLookupLoading(false)
      }
    },
    [mode, onCodeCaptured]
  )

  const handleDetectedCode = useCallback(
    (rawText: string, formatLabel = '') => {
      const cleaned = cleanCode(rawText)
      if (!cleaned) return
      const now = Date.now()
      if (lastEmitRef.current.code === cleaned && now - lastEmitRef.current.at < 2500) {
        return
      }
      lastEmitRef.current = { code: cleaned, at: now }
      // Short tactile cue on supported mobile devices
      try {
        if (navigator.vibrate) navigator.vibrate(60)
      } catch {
        // ignore
      }
      lookupBarcode(cleaned, formatLabel)
    },
    [lookupBarcode]
  )

  const initDecoders = useCallback(() => {
    if (!readerRef.current) {
      const hints = new Map()
      hints.set(DecodeHintType.POSSIBLE_FORMATS, SUPPORTED_ZXING_FORMATS)
      hints.set(DecodeHintType.TRY_HARDER, true)
      readerRef.current = new BrowserMultiFormatReader(hints, {
        delayBetweenScanAttempts: 150,
      })
    }

    if (nativeDetectorRef.current === null && typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const BD = (window as any).BarcodeDetector
        nativeDetectorRef.current = new BD({ formats: NATIVE_FORMATS })
        setDecoderEngine('Native BarcodeDetector + ZXing')
      } catch {
        nativeDetectorRef.current = false
        setDecoderEngine('ZXing Multi-Format')
      }
    } else if (!nativeDetectorRef.current) {
      setDecoderEngine('ZXing Multi-Format')
    }
  }, [])

  const startScanningFromVideo = useCallback(() => {
    if (!videoRef.current || !videoRef.current.srcObject) return
    stopDecoderLoop()
    initDecoders()
    setCameraError('')
    setScanning(true)

    let frameCount = 0
    scanTimerRef.current = setInterval(async () => {
      const video = videoRef.current
      if (!video || decodingRef.current || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return
      }
      decodingRef.current = true
      frameCount += 1

      try {
        // Engine 1: Fast native BarcodeDetector (Chrome / Edge / Android)
        if (nativeDetectorRef.current) {
          try {
            const detected = await nativeDetectorRef.current.detect(video)
            if (Array.isArray(detected) && detected.length > 0 && detected[0]?.rawValue) {
              handleDetectedCode(detected[0].rawValue, String(detected[0].format || '').toUpperCase().replace(/_/g, '-'))
              return
            }
          } catch {
            // Fall through to ZXing canvas decode
          }
        }

        // Engine 2: ZXing canvas decode on full frame (every cycle) & center crop (alternating cycles for small barcodes)
        if (!canvasRef.current) canvasRef.current = document.createElement('canvas')
        const canvas = canvasRef.current
        const vw = video.videoWidth
        const vh = video.videoHeight
        const targetW = Math.min(vw, 960)
        const scale = targetW / vw
        const targetH = Math.round(vh * scale)
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW
          canvas.height = targetH
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return
        ctx.drawImage(video, 0, 0, targetW, targetH)

        const reader = readerRef.current
        if (reader) {
          try {
            const res = reader.decodeFromCanvas(canvas)
            if (res?.getText()) {
              handleDetectedCode(res.getText(), BarcodeFormat[res.getBarcodeFormat()]?.replace(/_/g, '-') || '')
              return
            }
          } catch {
            // No barcode found in full frame — try center ROI crop every other frame
          }

          if (frameCount % 2 === 0) {
            if (!cropCanvasRef.current) cropCanvasRef.current = document.createElement('canvas')
            const crop = cropCanvasRef.current
            const cw = Math.round(vw * 0.72)
            const ch = Math.round(vh * 0.48)
            const sx = Math.round((vw - cw) / 2)
            const sy = Math.round((vh - ch) / 2)
            crop.width = Math.min(cw, 800)
            crop.height = Math.round((ch / cw) * crop.width)
            const cctx = crop.getContext('2d', { willReadFrequently: true })
            if (cctx) {
              cctx.drawImage(video, sx, sy, cw, ch, 0, 0, crop.width, crop.height)
              try {
                const res = reader.decodeFromCanvas(crop)
                if (res?.getText()) {
                  handleDetectedCode(res.getText(), BarcodeFormat[res.getBarcodeFormat()]?.replace(/_/g, '-') || '')
                  return
                }
              } catch {
                // Keep scanning
              }
            }
          }
        }
      } finally {
        decodingRef.current = false
      }
    }, 200)
  }, [initDecoders, stopDecoderLoop, handleDetectedCode])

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
              'No camera device was detected. Connect a webcam or use the USB / Bluetooth Scanner tab.'
            )
          } else if (name === 'NotReadableError' || name === 'TrackStartError') {
            setCameraError(
              'Camera is currently in use by another app or tab (e.g., Zoom, Teams, Camera). Close it and try again.'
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
        const video = videoRef.current
        video.srcObject = stream
        // Wait briefly for metadata/dimensions so decoding starts cleanly on the very first frame
        await new Promise<void>((resolve) => {
          if (video.readyState >= 1 && video.videoWidth > 0) {
            resolve()
            return
          }
          const done = () => {
            video.removeEventListener('loadedmetadata', done)
            resolve()
          }
          video.addEventListener('loadedmetadata', done)
          setTimeout(done, 1200)
        })
        try {
          await video.play()
        } catch {
          // autoplay may settle after interaction
        }
      }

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
        startScanningFromVideo()
      }
    },
    [selectedDeviceId, stopCameraAndScanner, enumerateCameras, startScanningFromVideo]
  )

  useEffect(() => {
    if (!open) {
      stopCameraAndScanner()
      setCameraError('')
      setLookupError('')
      setNotFoundCode('')
      setFoundProduct(null)
      setExtResult(null)
      setLastScanned('')
      setLastFormat('')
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

  const checkExternalDatabase = async (code: string) => {
    setExtLoading(true)
    setExtResult(null)
    try {
      const { data } = await api.get(`/products/external-lookup/${encodeURIComponent(code)}`)
      setExtResult(data)
    } catch {
      setExtResult({
        found: false,
        status: 'unavailable',
        message: 'External barcode lookup unavailable right now. Please enter product details manually.',
      })
    } finally {
      setExtLoading(false)
    }
  }

  const handleAddNewProduct = (code: string, hint?: { name?: string | null; brand?: string | null }) => {
    stopCameraAndScanner()
    if (onAddNewWithBarcode && !hint?.name && !hint?.brand) {
      onAddNewWithBarcode(code)
      onClose()
      return
    }
    if (mode === 'capture' && onCodeCaptured) {
      onCodeCaptured(code, null)
      onClose()
      return
    }
    onClose()
    const qs = new URLSearchParams({ addBarcode: code })
    if (hint?.name) qs.set('addName', hint.name)
    if (hint?.brand) qs.set('addBrand', hint.brand)
    navigate(`/app/products?${qs.toString()}`)
  }

  const handleScanAgain = () => {
    setLookupError('')
    setNotFoundCode('')
    setFoundProduct(null)
    setExtResult(null)
    setLastScanned('')
    setLastFormat('')
    lastEmitRef.current = { code: '', at: 0 }
    if (tab === 'camera' && cameraActive && !scanning) {
      startScanningFromVideo()
    } else if (tab === 'external') {
      setTimeout(() => externalInputRef.current?.focus(), 60)
    }
  }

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
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-2 flex-wrap text-xs text-slate-600">
                <span className="font-medium text-slate-700">Permission:</span>
                {permBadge()}
                {decoderEngine && (
                  <span className="text-[11px] text-slate-400">· {decoderEngine}</span>
                )}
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
                  <div className="w-[72%] h-[46%] border-2 border-blue-400/90 rounded-lg shadow-[0_0_0_9999px_rgba(15,23,42,0.28)] relative">
                    <div className="absolute inset-x-2 top-1/2 -translate-y-1/2 h-0.5 bg-rose-400/80 animate-pulse" />
                  </div>
                </div>
              )}
              {!cameraActive && (
                <div className="text-center px-6 py-8 text-slate-300 space-y-2">
                  <ScanBarcode className="w-10 h-10 mx-auto text-slate-400" />
                  <p className="text-sm font-medium text-white">Camera preview inactive</p>
                  <p className="text-xs text-slate-400 max-w-sm">
                    Supports EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39 & QR Codes. Click{' '}
                    <strong>Enable Camera</strong> to start live barcode product identification.
                  </p>
                </div>
              )}
            </div>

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
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Scanning & decoding live...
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
              <div className="font-semibold">External USB & Bluetooth Scanners + Manual Lookup</div>
              <p>
                Connect any HID (keyboard-mode) USB or Bluetooth scanner, focus the box below, and
                pull the trigger. Decoded barcodes are instantly queried against your live database.
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (manualCode.trim()) {
                  lookupBarcode(manualCode, 'MANUAL/HID')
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
                  placeholder="Scan barcode or enter barcode / SKU..."
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                />
              </div>
              <button type="submit" disabled={!manualCode.trim() || lookupLoading} className="btn-primary">
                Identify Product
              </button>
            </form>
          </div>
        )}

        {/* Live Identification Result Area */}
        {(lastScanned || lookupLoading || lookupError || foundProduct) && (
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
              <div className="flex items-center gap-2 text-slate-500">
                <span>Decoded Barcode:</span>
                <strong className="font-mono text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                  {lastScanned || '—'}
                </strong>
                {lastFormat && (
                  <span className="badge bg-blue-50 text-blue-700 ring-1 ring-blue-200">
                    {lastFormat}
                  </span>
                )}
              </div>
              {lookupLoading && (
                <span className="inline-flex items-center gap-1 text-blue-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Identifying in database...
                </span>
              )}
            </div>

            {lookupError && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-3 text-xs text-amber-900">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600" />
                    <div>
                      <div className="font-semibold text-sm text-amber-950">{lookupError}</div>
                      {notFoundCode && (
                        <div className="text-amber-800 mt-0.5">
                          Barcode <span className="font-mono font-semibold">{notFoundCode}</span> does
                          not match any active product in your organisation.
                        </div>
                      )}
                    </div>
                  </div>
                  <button type="button" onClick={handleScanAgain} className="btn-secondary text-xs py-1.5 px-2.5 shrink-0">
                    <RefreshCw className="w-3.5 h-3.5" /> Scan Again
                  </button>
                </div>

                {notFoundCode && (
                  <div className="flex flex-wrap gap-2">
                    {(canManageInventory || mode === 'capture') && (
                      <button
                        type="button"
                        onClick={() => handleAddNewProduct(notFoundCode)}
                        className="btn-primary text-xs"
                      >
                        <Plus className="w-4 h-4" />
                        {mode === 'capture' ? 'Use This Barcode' : 'Add New Product'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={extLoading}
                      onClick={() => checkExternalDatabase(notFoundCode)}
                      className="btn-secondary text-xs"
                    >
                      {extLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                      Optional External Lookup
                    </button>
                  </div>
                )}

                {extResult && (
                  <div className={`rounded-lg border p-3 ${extResult.found ? 'bg-white border-blue-200' : 'bg-white/70 border-amber-200'}`}>
                    {extResult.found ? (
                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold text-blue-700">
                          Suggestion from {extResult.source} (review before saving — internal DB not modified)
                        </div>
                        <div className="text-slate-800">
                          <div><strong>Name:</strong> {extResult.name || '—'}</div>
                          <div><strong>Brand:</strong> {extResult.brand || '—'}</div>
                          {extResult.category_hint && <div><strong>Category hint:</strong> {extResult.category_hint}</div>}
                          {extResult.quantity_label && <div><strong>Pack size:</strong> {extResult.quantity_label}</div>}
                        </div>
                        {canManageInventory && (
                          <button
                            type="button"
                            onClick={() => handleAddNewProduct(notFoundCode, { name: extResult.name, brand: extResult.brand })}
                            className="btn-primary text-xs py-1.5"
                          >
                            <Plus className="w-3.5 h-3.5" /> Register With These Details
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="text-slate-700">{extResult.message}</div>
                    )}
                  </div>
                )}
              </div>
            )}

            {foundProduct && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <SecureProductImage
                      productId={foundProduct.id}
                      name={foundProduct.name}
                      hasImage={Boolean(foundProduct.image_url)}
                      size="lg"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-base font-semibold text-slate-900">{foundProduct.name}</h4>
                        <StatusBadge status={foundProduct.stock_status} />
                      </div>
                      <div className="text-xs font-mono text-slate-600 mt-0.5">
                        Barcode: <strong>{foundProduct.barcode || '—'}</strong> · SKU:{' '}
                        <strong>{foundProduct.sku}</strong>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap text-xs text-slate-600 mt-1">
                        <span>Category: <strong>{foundProduct.category_name || 'Uncategorized'}</strong></span>
                        <span>· Brand: <strong>{foundProduct.brand || '—'}</strong></span>
                      </div>
                    </div>
                  </div>
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Available Stock</div>
                    <div className="font-semibold text-slate-900 text-sm tabular-nums mt-0.5">
                      {formatNumber(foundProduct.available_stock)} {foundProduct.unit}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Purchase Price</div>
                    <div className="font-semibold text-slate-800 text-sm tabular-nums mt-0.5">
                      {formatMoney(foundProduct.purchase_price, currency)}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Selling Price</div>
                    <div className="font-semibold text-emerald-700 text-sm tabular-nums mt-0.5">
                      {formatMoney(foundProduct.selling_price, currency)}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Unit of Measure</div>
                    <div className="font-medium text-slate-800 mt-0.5">{foundProduct.unit}</div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500">Supplier</div>
                    <div className="font-medium text-slate-800 truncate mt-0.5">
                      {foundProduct.supplier_name || '—'}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-200/80">
                    <div className="text-slate-500 flex items-center gap-1">
                      <Warehouse className="w-3 h-3" /> Warehouse Location
                    </div>
                    <div className="font-medium text-slate-800 truncate mt-0.5">
                      {foundProduct.primary_warehouse || 'General / Unassigned'}
                    </div>
                  </div>
                </div>

                {Array.isArray(foundProduct.warehouse_locations) && foundProduct.warehouse_locations.length > 0 && (
                  <div className="bg-white rounded-lg border border-slate-200/80 px-3 py-2 text-xs">
                    <div className="text-slate-500 font-medium mb-1">Warehouse Stock Breakdown</div>
                    <div className="flex flex-wrap gap-2">
                      {foundProduct.warehouse_locations.map((wl: any) => (
                        <span
                          key={wl.warehouse_id}
                          className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2 py-1 text-slate-700"
                        >
                          <strong className="font-mono text-[11px]">{wl.warehouse_code}</strong>
                          <span>{wl.warehouse_name}:</span>
                          <strong className="tabular-nums">{formatNumber(wl.quantity)}</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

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
                        {mode === 'add_to_sale' ? 'Add to Sale Cart' : 'Open Product'}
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
