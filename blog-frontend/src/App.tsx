import { useEffect, useLayoutEffect } from 'react'
import { FloatingGroup, SearchDialog, SettingsDrawer } from './components/InteractiveWidgets'
import { TwoColumnLayout } from './components/TwoColumnLayout'
import { HeroCover } from './components/HeroCover'
import { AmbientEffects } from "./components/AmbientEffects"
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider, useLocation, useMatch, useParams } from 'react-router-dom'
import { ClickEffectsCanvas } from './components/ClickEffectsCanvas'
import { AuthProvider } from './context/AuthContext'
import { I18nProvider } from './context/I18nContext'
import { KoharuProvider, useKoharu } from './context/KoharuContext'
import { SiteConfigProvider } from './context/SiteConfigContext'
import { AdminPlazaPage } from './pages/AdminPlazaPage'
import { ArchivesPage, BloggersPage, CategoriesPage, TagsPage } from './pages/ArchiveBrowsePages'
import { AuthorSpacePage } from './pages/AuthorSpacePage'
import { BangumiHubPage, LoginPage } from './pages/CommunityExtraPages'
import { HomePage } from './pages/HomePage'
import { MediaLibraryPage } from './pages/MediaLibraryPage'
import { MomentsPage } from './pages/MomentsPage'
import { PersonalSettingsPage } from './pages/PersonalSettingsPage'
import { PostDetailPage } from './pages/PostDetailPage'
import { StudioPage, WritePostPage } from './pages/StudioAndEditorPages'

const BASENAME = import.meta.env.BASE_URL.replace(/\/+$/, '') || '/'

function NotFoundPage() {
  return <TwoColumnLayout cover={<HeroCover compact><h1 className="cover-title-shadow text-5xl font-bold">404</h1></HeroCover>}>
    <div className="koharu-surface mx-auto max-w-lg rounded-2xl p-10 text-center">
      <p className="mb-6">没找到这个页面，链接可能已失效。</p>
      <Link to="/" className="btn-shoka rounded-full px-5 py-2">返回博客园首页</Link>
    </div>
  </TwoColumnLayout>
}

function RouteScopeBridge() {
  const spaceMatch = useMatch('/u/:authorKey/*')
  const postMatch = useMatch('/post/:slug')
  const settingsMatch = useMatch('/settings')
  const location = useLocation()
  const { setRouteScope, setMobileDrawerOpen } = useKoharu()

  const spaceAuthorKey = spaceMatch?.params.authorKey ?? null
  const postSlug = postMatch?.params.slug ?? null
  const isSettings = Boolean(settingsMatch)

  useLayoutEffect(() => {
    if (spaceAuthorKey) {
      setRouteScope('space', `space:${spaceAuthorKey}`)
    } else if (postSlug) {
      setRouteScope('post', `post:${postSlug}`)
    } else if (isSettings) {
      setRouteScope('settings', 'settings')
    } else {
      setRouteScope('plaza', null)
    }
  }, [spaceAuthorKey, postSlug, isSettings, setRouteScope])

  useEffect(() => {
    setMobileDrawerOpen(false)
  }, [location.pathname, setMobileDrawerOpen])

  return null
}

function AuthorSpaceFallbackRedirect() {
  const { authorKey } = useParams<{ authorKey: string }>()
  return <Navigate to={authorKey ? `/u/${encodeURIComponent(authorKey)}` : '/'} replace />
}

function Widgets() {
  const post = useMatch('/post/:slug')
  return <>
    <FloatingGroup showCommentsJump={!!post} />
    <SettingsDrawer />
    <SearchDialog />
  </>
}

function RootLayout() {
  return (
    <>
      <RouteScopeBridge />
      <Outlet />
      <Widgets />
    </>
  )
}

const router = createBrowserRouter(
  [
    {
      element: <RootLayout />,
      children: [
        { path: '/', element: <HomePage /> },
        { path: '/moments', element: <MomentsPage /> },
        { path: '/archives', element: <ArchivesPage /> },
        { path: '/categories', element: <CategoriesPage /> },
        { path: '/tags', element: <TagsPage /> },
        { path: '/bloggers', element: <BloggersPage /> },
        { path: '/music', element: <Navigate to="/" replace /> },
        { path: '/bangumi', element: <BangumiHubPage /> },
        { path: '/studio', element: <StudioPage /> },
        { path: '/write', element: <WritePostPage /> },
        { path: '/write/:id', element: <WritePostPage /> },
        { path: '/settings', element: <PersonalSettingsPage /> },
        { path: '/media', element: <MediaLibraryPage /> },
        { path: '/admin', element: <AdminPlazaPage /> },
        { path: '/login', element: <LoginPage /> },
        { path: '/post/:slug', element: <PostDetailPage /> },

        // Personal Blogger Spaces (every member gets their own customizable Koharu site!)
        { path: '/u/:authorKey', element: <AuthorSpacePage section="home" /> },
        { path: '/u/:authorKey/moments', element: <AuthorSpacePage section="moments" /> },
        { path: '/u/:authorKey/archives', element: <AuthorSpacePage section="archives" /> },
        { path: '/u/:authorKey/categories', element: <AuthorSpacePage section="categories" /> },
        { path: '/u/:authorKey/tags', element: <AuthorSpacePage section="tags" /> },
        { path: '/u/:authorKey/about', element: <AuthorSpacePage section="about" /> },
        { path: '/u/:authorKey/music', element: <AuthorSpaceFallbackRedirect /> },
        { path: '/u/:authorKey/bangumi', element: <AuthorSpacePage section="bangumi" /> },
        { path: '*', element: <NotFoundPage /> },
      ],
    },
  ],
  { basename: BASENAME }
)

export function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <SiteConfigProvider>
          <KoharuProvider>
            <AmbientEffects />
            <ClickEffectsCanvas />
            <RouterProvider router={router} />
          </KoharuProvider>
        </SiteConfigProvider>
      </AuthProvider>
    </I18nProvider>
  )
}

export default App
