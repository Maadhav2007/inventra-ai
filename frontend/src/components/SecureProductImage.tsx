import React, { useEffect, useState } from 'react'
import { api } from '../services/api'

/**
 * Fetches private organisation-scoped product images via authenticated API request
 * so images are never exposed on a public unauthenticated static URL.
 */
export function SecureProductImage({
  productId,
  name,
  hasImage,
  size = 'sm',
}: {
  productId: number
  name: string
  hasImage: boolean
  size?: 'sm' | 'lg'
}) {
  const [src, setSrc] = useState<string | null>(null)
  const dims = size === 'lg' ? 'w-14 h-14 text-sm' : 'w-9 h-9 text-xs'

  useEffect(() => {
    if (!hasImage) {
      setSrc(null)
      return
    }
    let active = true
    let objectUrl: string | null = null
    api
      .get(`/products/${productId}/image`, { responseType: 'blob' })
      .then((res) => {
        if (!active) return
        objectUrl = URL.createObjectURL(res.data)
        setSrc(objectUrl)
      })
      .catch(() => {
        if (active) setSrc(null)
      })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [productId, hasImage])

  if (!src) {
    return (
      <div className={`${dims} rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center font-semibold shrink-0`}>
        {(name || 'PR').slice(0, 2).toUpperCase()}
      </div>
    )
  }
  return <img src={src} alt={name} className={`${dims} rounded-lg object-cover border shrink-0`} />
}
