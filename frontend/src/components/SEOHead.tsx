import { useEffect } from 'react'

interface SEOProps {
  title: string
  description?: string
  noindex?: boolean
  canonicalPath?: string
}

export function SEOHead({
  title,
  description = 'INVENTRA AI — Smart Inventory Management. Intelligent Business Decisions. Multi-tenant AI-powered inventory management and predictive analytics.',
  noindex = false,
  canonicalPath,
}: SEOProps) {
  useEffect(() => {
    document.title = title

    const setMeta = (name: string, content: string, property = false) => {
      const attr = property ? 'property' : 'name'
      let el = document.querySelector(`meta[${attr}="${name}"]`) as HTMLMetaElement | null
      if (!el) {
        el = document.createElement('meta')
        el.setAttribute(attr, name)
        document.head.appendChild(el)
      }
      el.setAttribute('content', content)
    }

    setMeta('description', description)
    setMeta('robots', noindex ? 'noindex, nofollow' : 'index, follow')
    setMeta('og:title', title, true)
    setMeta('og:description', description, true)

    if (canonicalPath && !noindex) {
      let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null
      if (!link) {
        link = document.createElement('link')
        link.rel = 'canonical'
        document.head.appendChild(link)
      }
      const origin = window.location.origin
      link.href = `${origin}${canonicalPath}`
    }
  }, [title, description, noindex, canonicalPath])

  return null
}
