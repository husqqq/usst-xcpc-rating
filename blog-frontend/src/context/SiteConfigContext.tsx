import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../api'
import type { BlogCategoryItem, BlogSiteConfig } from '../types'

const FESTIVAL_OFF_KEY = 'koharu_festival_off'

export const DEFAULT_SITE_CONFIG: BlogSiteConfig = {
  id: 1,
  site_title: 'USST XCPC 博客园',
  site_subtitle: '记录每一道 AC 与每一次成长',
  hero_cover_url: null,
  footer_copyright: '© USST XCPC',
  footer_note: 'USST XCPC Blog Garden · Koharu Style',
  broadcast_enabled: false,
  broadcast_title: '',
  broadcast_content: '',
  broadcast_level: 'info',
  broadcast_version: 1,
  broadcast_expires_at: null,
  broadcast_active: false,
  comments_enabled: true,
  festival_mode: 'none',
  analytics_enabled: true,
  updated_at: null,
}

function readFestivalDismissed(): boolean {
  try {
    return localStorage.getItem(FESTIVAL_OFF_KEY) === '1'
  } catch {
    return false
  }
}

interface SiteConfigContextValue {
  siteConfig: BlogSiteConfig
  siteConfigLoaded: boolean
  siteConfigLoading: boolean
  categories: BlogCategoryItem[]
  categoriesLoaded: boolean
  loading: boolean
  applySiteConfig: (cfg: BlogSiteConfig) => void
  refreshSiteConfig: () => Promise<BlogSiteConfig | null>
  refreshCategories: (includeDisabled?: boolean) => Promise<BlogCategoryItem[]>
  festivalDismissed: boolean
  setFestivalDismissed: (dismissed: boolean) => void
}

const SiteConfigContext = createContext<SiteConfigContextValue>({
  siteConfig: DEFAULT_SITE_CONFIG,
  siteConfigLoaded: false,
  siteConfigLoading: false,
  categories: [],
  categoriesLoaded: false,
  loading: false,
  applySiteConfig: () => {},
  refreshSiteConfig: async () => null,
  refreshCategories: async () => [],
  festivalDismissed: false,
  setFestivalDismissed: () => {},
})

export function SiteConfigProvider({ children }: { children: ReactNode }) {
  const [siteConfig, setSiteConfig] = useState<BlogSiteConfig>(DEFAULT_SITE_CONFIG)
  const [siteConfigLoaded, setSiteConfigLoaded] = useState(false)
  const [siteConfigLoading, setSiteConfigLoading] = useState(true)
  const [categories, setCategories] = useState<BlogCategoryItem[]>([])
  const [categoriesLoaded, setCategoriesLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [festivalDismissed, setFestivalDismissedState] = useState<boolean>(readFestivalDismissed)
  const configReqSeqRef = useRef(0)
  const categoriesReqSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const applySiteConfig = useCallback((cfg: BlogSiteConfig) => {
    ++configReqSeqRef.current
    setSiteConfig(cfg)
    setSiteConfigLoaded(true)
    setSiteConfigLoading(false)
  }, [])

  const refreshSiteConfig = useCallback(async () => {
    const seq = ++configReqSeqRef.current
    setSiteConfigLoading(true)
    try {
      const cfg = await api.getSiteConfig()
      if (!mountedRef.current || seq !== configReqSeqRef.current) return null
      setSiteConfig(cfg)
      setSiteConfigLoaded(true)
      return cfg
    } catch {
      return null
    } finally {
      if (mountedRef.current && seq === configReqSeqRef.current) setSiteConfigLoading(false)
    }
  }, [])

  const refreshCategories = useCallback(async (includeDisabled = false) => {
    const seq = ++categoriesReqSeqRef.current
    try {
      const res = await api.listCategories(includeDisabled)
      if (!mountedRef.current || seq !== categoriesReqSeqRef.current) return []
      setCategories(res.items)
      setCategoriesLoaded(true)
      return res.items
    } catch {
      return []
    }
  }, [])

  useEffect(() => {
    const cfgSeq = ++configReqSeqRef.current
    const catSeq = ++categoriesReqSeqRef.current
    let remaining = 2
    const done = () => {
      remaining -= 1
      if (remaining === 0 && mountedRef.current) setLoading(false)
    }
    api.getSiteConfig()
      .then((cfg) => {
        if (mountedRef.current && cfgSeq === configReqSeqRef.current) {
          setSiteConfig(cfg)
          setSiteConfigLoaded(true)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (mountedRef.current && cfgSeq === configReqSeqRef.current) setSiteConfigLoading(false)
        done()
      })
    api.listCategories()
      .then((res) => {
        if (mountedRef.current && catSeq === categoriesReqSeqRef.current) {
          setCategories(res.items)
          setCategoriesLoaded(true)
        }
      })
      .catch(() => undefined)
      .finally(done)
  }, [])

  const setFestivalDismissed = useCallback((dismissed: boolean) => {
    setFestivalDismissedState(dismissed)
    try {
      localStorage.setItem(FESTIVAL_OFF_KEY, dismissed ? '1' : '0')
    } catch {
      // ignore
    }
  }, [])

  return (
    <SiteConfigContext.Provider
      value={{
        siteConfig,
        siteConfigLoaded,
        siteConfigLoading,
        categories,
        categoriesLoaded,
        loading,
        applySiteConfig,
        refreshSiteConfig,
        refreshCategories,
        festivalDismissed,
        setFestivalDismissed,
      }}
    >
      {children}
    </SiteConfigContext.Provider>
  )
}

export function useSiteConfig() {
  return useContext(SiteConfigContext)
}
