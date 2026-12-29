import { FloatingGroup, GlobalBGMPlayer, SearchDialog, SettingsDrawer } from './components/InteractiveWidgets'
import { TwoColumnLayout } from './components/TwoColumnLayout'
import { HeroCover } from './components/HeroCover'
import { AmbientEffects } from "./components/AmbientEffects"
import { BrowserRouter, Link, useMatch, Route, Routes } from 'react-router-dom'
import { ClickEffectsCanvas } from './components/ClickEffectsCanvas'
import { AuthProvider } from './context/AuthContext'
import { I18nProvider } from './context/I18nContext'
import { KoharuProvider } from './context/KoharuContext'
import { SiteConfigProvider } from './context/SiteConfigContext'
import { AdminPlazaPage } from './pages/AdminPlazaPage'
import { ArchivesPage, BloggersPage, CategoriesPage, TagsPage } from './pages/ArchiveBrowsePages'
import { AuthorSpacePage } from './pages/AuthorSpacePage'
import { AboutSitePage, BangumiHubPage, LoginPage, MusicHubPage } from './pages/CommunityExtraPages'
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

function Widgets() {
  const post = useMatch('/post/:slug')
  return <>
    <FloatingGroup showCommentsJump={!!post} />
    <SettingsDrawer />
    <SearchDialog />
    <GlobalBGMPlayer />
  </>
}

export function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <SiteConfigProvider>
          <KoharuProvider>
            <AmbientEffects />
            <ClickEffectsCanvas />
            <BrowserRouter basename={BASENAME}>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/moments" element={<MomentsPage />} />
                <Route path="/archives" element={<ArchivesPage />} />
                <Route path="/categories" element={<CategoriesPage />} />
                <Route path="/tags" element={<TagsPage />} />
                <Route path="/bloggers" element={<BloggersPage />} />
                <Route path="/about" element={<AboutSitePage />} />
                <Route path="/music" element={<MusicHubPage />} />
                <Route path="/bangumi" element={<BangumiHubPage />} />
                <Route path="/studio" element={<StudioPage />} />
                <Route path="/write" element={<WritePostPage />} />
                <Route path="/write/:id" element={<WritePostPage />} />
                <Route path="/settings" element={<PersonalSettingsPage />} />
                <Route path="/media" element={<MediaLibraryPage />} />
                <Route path="/admin" element={<AdminPlazaPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/post/:slug" element={<PostDetailPage />} />

                {/* Personal Blogger Spaces (every member gets their own customizable Koharu site!) */}
                <Route path="/u/:authorKey" element={<AuthorSpacePage section="home" />} />
                <Route path="/u/:authorKey/moments" element={<AuthorSpacePage section="moments" />} />
                <Route path="/u/:authorKey/archives" element={<AuthorSpacePage section="archives" />} />
                <Route path="/u/:authorKey/categories" element={<AuthorSpacePage section="categories" />} />
                <Route path="/u/:authorKey/tags" element={<AuthorSpacePage section="tags" />} />
                <Route path="/u/:authorKey/about" element={<AuthorSpacePage section="about" />} />
                <Route path="/u/:authorKey/music" element={<AuthorSpacePage section="music" />} />
                <Route path="/u/:authorKey/bangumi" element={<AuthorSpacePage section="bangumi" />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
              <Widgets />
            </BrowserRouter>
          </KoharuProvider>
        </SiteConfigProvider>
      </AuthProvider>
    </I18nProvider>
  )
}

export default App
