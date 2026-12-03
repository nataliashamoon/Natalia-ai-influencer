import { useState, useEffect, lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import { ThemeProvider, useTheme } from './context/theme'
import { AuthProvider } from './context/auth'
import { StoreProvider } from './store'
import { LibraryProvider } from './context/library'
import { silentRefreshHFToken } from './utils/higgsfieldAuth'
import Nav from './components/Nav'
import Landing from './pages/Landing'
import Influencers from './pages/Influencers'
import Inspiration from './pages/Inspiration'
import BrandDeals from './pages/BrandDeals'
import Create from './pages/Create'
import Settings from './pages/Settings'
const Shorts = lazy(() => import('./pages/Shorts'))
const Library = lazy(() => import('./pages/Library'))
import AuthCallback from './pages/AuthCallback'
import FAQ from './pages/FAQ'
import PrivacyPolicy from './pages/PrivacyPolicy'
import TermsOfService from './pages/TermsOfService'
import Footer from './components/Footer'

const FEEDBACK_FORM_URL = 'https://forms.gle/pU62hcxHzGnJrfxo7'

function FeedbackButton() {
  const { isDark } = useTheme()
  const [hover, setHover] = useState(false)

  return (
    <a
      href={FEEDBACK_FORM_URL}
      target="_blank"
      rel="noopener noreferrer"
      title="Something broke? Have an idea? Send feedback"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: 'fixed', bottom: 24, right: 24, zIndex: 200,
        display: 'flex', alignItems: 'center', gap: 8,
        height: 44, padding: '0 16px', borderRadius: 22,
        background: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)',
        border: isDark ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(0,0,0,0.08)',
        backdropFilter: 'blur(12px)',
        color: isDark ? 'rgba(255,255,255,0.85)' : 'rgba(0,0,0,0.7)',
        fontSize: 14, fontWeight: 600, textDecoration: 'none',
        cursor: 'pointer',
        boxShadow: isDark ? '0 2px 12px rgba(0,0,0,0.4)' : '0 2px 12px rgba(0,0,0,0.10)',
        transform: hover ? 'translateY(-2px)' : 'none',
        transition: 'transform 0.18s cubic-bezier(0.34,1.56,0.64,1), background 0.18s',
      }}
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>
      </svg>
      Feedback
    </a>
  )
}

export default function App() {
  useEffect(() => {
    silentRefreshHFToken()
    function onVisible() {
      if (document.visibilityState === 'visible') silentRefreshHFToken()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  return (
    <ThemeProvider>
    <AuthProvider>
    <StoreProvider>
    <LibraryProvider>
    <BrowserRouter>
      <Nav />
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/influencers" element={<Influencers />} />
        <Route path="/inspiration" element={<Inspiration />} />
        <Route path="/brand-deals" element={<BrandDeals />} />
        <Route path="/create" element={<Create />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/shorts" element={<Suspense fallback={<div style={{ paddingTop: 'var(--nav-h)', minHeight: '100vh' }} />}><Shorts /></Suspense>} />
        <Route path="/library" element={<Suspense fallback={<div style={{ paddingTop: 'var(--nav-h)', minHeight: '100vh' }} />}><Library /></Suspense>} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="/faq" element={<FAQ />} />
        <Route path="/privacy" element={<PrivacyPolicy />} />
        <Route path="/terms" element={<TermsOfService />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Footer />
      <FeedbackButton />
      <Analytics />
    </BrowserRouter>
    </LibraryProvider>
    </StoreProvider>
    </AuthProvider>
    </ThemeProvider>
  )
}
