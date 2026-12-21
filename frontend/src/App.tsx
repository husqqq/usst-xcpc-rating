import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { SheetsPage } from './pages/SheetsPage'
import { SheetDetailPage } from './pages/SheetDetailPage'
import { Navbar } from './components/Navbar'
import { AuthProvider } from './context/AuthContext'
import { AdminPage } from './pages/AdminPage'
import { ContestDetailPage } from './pages/ContestDetailPage'
import { ContestsPage } from './pages/ContestsPage'
import { HonorsPage } from './pages/HonorsPage'
import { LeaderboardPage } from './pages/LeaderboardPage'
import { LoginPage } from './pages/LoginPage'
import { OnlineContestDetailPage } from './pages/OnlineContestDetailPage'
import { OnlineContestsPage } from './pages/OnlineContestsPage'
import { ProfilePage } from './pages/ProfilePage'
import { SettingsPage } from './pages/SettingsPage'

const ROUTER_BASENAME = import.meta.env.BASE_URL.replace(/\/+$/, '') || '/'

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={ROUTER_BASENAME}>
        <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F]">
          <Navbar />
          <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8 sm:py-10">
            <Routes>
              <Route path="/" element={<LeaderboardPage />} />
              <Route path="/contests" element={<ContestsPage />} />
              <Route path="/contests/:slug" element={<ContestDetailPage />} />
              <Route path="/online-contests" element={<OnlineContestsPage />} />
              <Route path="/online-contests/:platform/:externalId" element={<OnlineContestDetailPage />} />
              <Route path="/sheets" element={<SheetsPage />} />
              <Route path="/sheets/:slug" element={<SheetDetailPage />} />
              <Route path="/honors" element={<HonorsPage />} />
              <Route path="/u/:studentId" element={<ProfilePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/admin" element={<AdminPage />} />
            </Routes>
          </main>
        </div>
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
