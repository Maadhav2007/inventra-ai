import { useEffect, useRef } from 'react'

interface Options {
  enabled: boolean
  onScan: (code: string) => void
  minLength?: number
  maxInterKeyMs?: number
}

/**
 * Listens for USB and Bluetooth barcode scanners operating as keyboard-wedge (HID) devices.
 * Scanners emit printable characters rapidly (< ~60ms apart) terminated by Enter or Tab.
 * Automatically ignores events when the user is typing inside normal input/textarea/select fields.
 */
export function useExternalBarcodeScanner({
  enabled,
  onScan,
  minLength = 4,
  maxInterKeyMs = 65,
}: Options) {
  const onScanRef = useRef(onScan)
  onScanRef.current = onScan

  useEffect(() => {
    if (!enabled) return

    let buffer = ''
    let lastKeyTime = 0
    let clearTimer: ReturnType<typeof setTimeout> | null = null

    const resetBuffer = () => {
      buffer = ''
      lastKeyTime = 0
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target) {
        const tag = target.tagName
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return
        }
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return

      const now = performance.now()
      const elapsed = lastKeyTime ? now - lastKeyTime : 0

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (buffer.length >= minLength && elapsed <= maxInterKeyMs * 3) {
          e.preventDefault()
          const scanned = buffer.trim()
          resetBuffer()
          if (scanned) onScanRef.current(scanned)
        } else {
          resetBuffer()
        }
        return
      }

      if (e.key.length === 1) {
        if (lastKeyTime && elapsed > maxInterKeyMs) {
          buffer = ''
        }
        buffer += e.key
        lastKeyTime = now

        if (clearTimer) clearTimeout(clearTimer)
        clearTimer = setTimeout(resetBuffer, 350)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      if (clearTimer) clearTimeout(clearTimer)
    }
  }, [enabled, minLength, maxInterKeyMs])
}
