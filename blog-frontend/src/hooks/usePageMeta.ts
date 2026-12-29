import { useEffect } from 'react'

export interface PageMetaOptions {
  title?: string
  description?: string
  image?: string | null
  type?: string
  url?: string
  canonical?: string
}

const DEFAULT_TITLE = 'USST XCPC 博客园 · Koharu Garden'
const DEFAULT_DESCRIPTION = '上海理工大学 ICPC / XCPC 集训队多人技术博客社区，记录每一道 AC 与每一次成长。'

function upsertMeta(attr: 'name' | 'property', key: string, content: string): () => void {
  const selector = `meta[${attr}="${key}"]`
  const existing = document.head.querySelector<HTMLMetaElement>(selector)
  if (existing) {
    const prev = existing.getAttribute('content')
    existing.setAttribute('content', content)
    return () => {
      if (prev === null) existing.removeAttribute('content')
      else existing.setAttribute('content', prev)
    }
  }
  const el = document.createElement('meta')
  el.setAttribute(attr, key)
  el.setAttribute('content', content)
  document.head.appendChild(el)
  return () => {
    el.remove()
  }
}

function upsertCanonical(href: string): () => void {
  const existing = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  if (existing) {
    const prev = existing.getAttribute('href')
    existing.setAttribute('href', href)
    return () => {
      if (prev === null) existing.removeAttribute('href')
      else existing.setAttribute('href', prev)
    }
  }
  const el = document.createElement('link')
  el.setAttribute('rel', 'canonical')
  el.setAttribute('href', href)
  document.head.appendChild(el)
  return () => {
    el.remove()
  }
}

export function usePageMeta({
  title,
  description,
  image,
  type = 'website',
  url,
  canonical,
}: PageMetaOptions) {
  useEffect(() => {
    const prevTitle = document.title
    const resolvedTitle = title ? `${title} · USST XCPC 博客园` : DEFAULT_TITLE
    const resolvedDescription = (description || DEFAULT_DESCRIPTION).trim()
    const resolvedUrl = url || window.location.href
    const resolvedCanonical = canonical || resolvedUrl

    document.title = resolvedTitle

    const cleanups: Array<() => void> = [
      upsertMeta('name', 'description', resolvedDescription),
      upsertMeta('property', 'og:title', resolvedTitle),
      upsertMeta('property', 'og:description', resolvedDescription),
      upsertMeta('property', 'og:type', type),
      upsertMeta('property', 'og:url', resolvedUrl),
      upsertCanonical(resolvedCanonical),
    ]

    if (image) {
      cleanups.push(upsertMeta('property', 'og:image', image))
    }

    return () => {
      document.title = prevTitle || DEFAULT_TITLE
      cleanups.reverse().forEach((fn) => fn())
    }
  }, [title, description, image, type, url, canonical])
}
