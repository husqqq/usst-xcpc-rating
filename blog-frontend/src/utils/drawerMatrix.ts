export type DrawerPageMode = 'plaza' | 'space' | 'post' | 'no-sider'
export type DrawerViewerRole = 'guest' | 'owner' | 'other' | 'admin'

export interface DrawerNavItem {
  id: string
  to: string
  labelKey: string
  external?: boolean
}

export interface DrawerMatrixInput {
  pageMode: DrawerPageMode
  viewerRole: DrawerViewerRole
  isAdmin?: boolean
  myKey?: string | null
  rssHref?: string
  ratingUrl?: string
  portalUrl?: string
}

export interface DrawerMatrixPlan {
  showClonedSider: boolean
  plazaLinks: DrawerNavItem[]
  accountLinks: DrawerNavItem[]
  externalLinks: DrawerNavItem[]
}

export function resolveDrawerViewerRole(params: {
  user: { id: number; role: 'admin' | 'member' } | null
  spaceAuthorId?: number | null
}): { viewerRole: DrawerViewerRole; isAdmin: boolean } {
  const { user, spaceAuthorId } = params
  if (!user) return { viewerRole: 'guest', isAdmin: false }
  const isAdmin = user.role === 'admin'
  if (spaceAuthorId !== undefined && spaceAuthorId !== null && user.id === spaceAuthorId) {
    return { viewerRole: 'owner', isAdmin }
  }
  return { viewerRole: isAdmin ? 'admin' : 'other', isAdmin }
}

export function resolveDrawerPlan(input: DrawerMatrixInput): DrawerMatrixPlan {
  const {
    pageMode,
    viewerRole,
    isAdmin = viewerRole === 'admin',
    myKey,
    rssHref = '/api/blogs/rss.xml',
    ratingUrl = '',
    portalUrl = '',
  } = input

  const showClonedSider = pageMode !== 'no-sider'

  const plazaLinks: DrawerNavItem[] =
    pageMode === 'plaza'
      ? []
      : [
          { id: 'home', to: '/', labelKey: 'home' },
          { id: 'moments', to: '/moments', labelKey: 'moments' },
          { id: 'archives', to: '/archives', labelKey: 'archives' },
          { id: 'categories', to: '/categories', labelKey: 'categories' },
          { id: 'tags', to: '/tags', labelKey: 'tags' },
          { id: 'bloggers', to: '/bloggers', labelKey: 'authors' },
          { id: 'music', to: '/music', labelKey: 'music' },
          { id: 'bangumi', to: '/bangumi', labelKey: 'bangumi' },
          { id: 'plaza-rss', to: rssHref, labelKey: 'plazaRss', external: true },
        ]

  const accountLinks: DrawerNavItem[] = []
  const encodedKey = myKey ? encodeURIComponent(myKey) : ''

  if (pageMode === 'plaza') {
    if (viewerRole === 'guest') {
      accountLinks.push({ id: 'login', to: '/login', labelKey: 'login' })
    }
  } else if (pageMode === 'space' || pageMode === 'post') {
    if (viewerRole === 'guest') {
      accountLinks.push(
        { id: 'studio', to: '/studio', labelKey: 'studio' },
        { id: 'login', to: '/login', labelKey: 'login' }
      )
    } else if (viewerRole !== 'owner') {
      if (encodedKey) {
        accountLinks.push({ id: 'my-profile', to: `/u/${encodedKey}`, labelKey: 'myProfile' })
      }
      accountLinks.push(
        { id: 'studio', to: '/studio', labelKey: 'studio' },
        { id: 'media', to: '/media', labelKey: 'media' },
        { id: 'settings', to: '/settings', labelKey: 'settings' }
      )
      if (isAdmin) {
        accountLinks.push({ id: 'admin', to: '/admin', labelKey: 'admin' })
      }
    }
  } else {
    // no-sider
    if (viewerRole === 'guest') {
      accountLinks.push(
        { id: 'studio', to: '/studio', labelKey: 'studio' },
        { id: 'login', to: '/login', labelKey: 'login' }
      )
    } else {
      if (encodedKey) {
        accountLinks.push({ id: 'my-profile', to: `/u/${encodedKey}`, labelKey: 'myProfile' })
      }
      accountLinks.push(
        { id: 'studio', to: '/studio', labelKey: 'studio' },
        { id: 'media', to: '/media', labelKey: 'media' },
        { id: 'settings', to: '/settings', labelKey: 'settings' }
      )
      if (isAdmin) {
        accountLinks.push({ id: 'admin', to: '/admin', labelKey: 'admin' })
      }
    }
  }

  const externalLinks: DrawerNavItem[] = []
  if (ratingUrl && ratingUrl.trim()) {
    externalLinks.push({ id: 'rating', to: ratingUrl.trim(), labelKey: 'rating', external: true })
  }
  if (portalUrl && portalUrl.trim()) {
    externalLinks.push({ id: 'portal', to: portalUrl.trim(), labelKey: 'portal', external: true })
  }

  return {
    showClonedSider,
    plazaLinks,
    accountLinks,
    externalLinks,
  }
}
