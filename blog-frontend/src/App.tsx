import { AmbientEffects } from "./components/AmbientEffects"
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ClickEffectsCanvas } from './components/ClickEffectsCanvas'
import { AuthProvider } from './context/AuthContext'
import { KoharuProvider } from './context/KoharuContext'
import { ArchivesPage, BloggersPage, CategoriesPage, TagsPage } from './pages/ArchiveBrowsePages'
import { AuthorSpacePage } from './pages/AuthorSpacePage'
import { AboutSitePage, BangumiHubPage, LoginPage, MusicHubPage } from './pages/CommunityExtraPages'
import { HomePage } from './pages/HomePage'
import { MomentsPage } from './pages/MomentsPage'
import { PersonalSettingsPage } from './pages/PersonalSettingsPage'
import { PostDetailPage } from './pages/PostDetailPage'
import { StudioPage, WritePostPage } from './pages/StudioAndEditorPages'

const BASENAME = import.meta.env.BASE_URL.replace(/\/+$/, '') || '/'

export function App() {
  return (
    <AuthProvider>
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
          </Routes>
        </BrowserRouter>
      </KoharuProvider>
    </AuthProvider>
  )
}

export default App
