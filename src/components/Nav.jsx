import { useState, useEffect } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { BRAND } from '../brand'
import { supabaseEnabled } from '../utils/supabase'
import { useTheme } from '../context/theme'
import { useAuth } from '../context/auth'

const links = [
  { to: '/influencers', label: 'Influencers' },
  { to: '/shorts', label: 'Shorts' },
  { to: '/library', label: 'Library' },
  { to: '/inspiration', label: 'Inspiration' },
  { to: '/brand-deals', label: 'Brand Deals' },
]

export default function Nav() {
  const { pathname } = useLocation()
  const { isDark, toggle } = useTheme()
  const { user, signInWithGoogle, signOut } = useAuth()
  const landing = pathname === '/'
  const [menuOpen, setMenuOpen] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [signInError, setSignInError] = useState(null)
  useEffect(() => {
    if (!signInError) return
    const t = setTimeout(() => setSignInError(null), 8000)
    return () => clearTimeout(t)
  }, [signInError])

  async function signIn() {
    setSignInError(null); setSigningIn(true)
    const { error } = await signInWithGoogle().catch(e => ({ error: e }))
    // On success the browser is already leaving for Google; only failures land here
    if (error) { setSignInError(error.message || 'Sign-in failed. Please try again.'); setSigningIn(false) }
  }
  useEffect(() => { setMenuOpen(false) }, [pathname])
  const dark = isDark

  const navBg = isDark ? 'rgba(7,7,14,0.88)' : 'rgba(255,255,255,0.80)'
  const navBorder = isDark ? '1px solid rgba(255,255,255,0.07)' : '1px solid rgba(0,0,0,0.06)'

  return (
    <nav className="nav-root" style={{
      position: 'fixed',
      top: 0, left: 0, right: 0,
      height: 'var(--nav-h)',
      background: navBg,
      backdropFilter: landing ? 'none' : 'blur(24px) saturate(1.8)',
      WebkitBackdropFilter: landing ? 'none' : 'blur(24px) saturate(1.8)',
      borderBottom: navBorder,
      display: 'flex',
      alignItems: 'center',
      padding: '0 28px',
      zIndex: 100,
      gap: 2,
      transition: 'background 0.4s, border-color 0.4s',
    }}>

      {/* Logo */}
      <NavLink to="/" style={{ marginRight: 'auto', display: 'flex', alignItems: 'center', gap: 9, textDecoration: 'none' }}>
        <span style={{
          width: 28, height: 28, borderRadius: 8, flexShrink: 0,
          background: dark ? 'rgba(255,255,255,0.10)' : 'linear-gradient(135deg,#EC4899,#8B5CF6)',
          border: dark ? '1px solid rgba(255,255,255,0.12)' : 'none',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: dark ? 'none' : '0 2px 8px rgba(139,92,246,0.35)',
          transition: 'background 0.5s',
        }}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <circle cx="7" cy="5" r="3" fill="white" opacity="0.95"/>
            <path d="M1 13c0-3.3 2.7-6 6-6s6 2.7 6 6" stroke="white" strokeWidth="1.5" strokeLinecap="round" opacity="0.95"/>
          </svg>
        </span>
        <span className="nav-brand-label" style={{
          fontWeight: 700, fontSize: 15, letterSpacing: '-0.4px',
          color: dark ? 'rgba(255,255,255,0.90)' : 'var(--text-primary)',
          transition: 'color 0.5s',
        }}>{BRAND.name}</span>
      </NavLink>

      {/* Nav links */}
      <div className="nav-links" style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
        {links.map(l => (
          <NavLink key={l.to} to={l.to} className="nav-link" style={({ isActive }) => ({
            padding: '6px 14px',
            borderRadius: 8,
            fontSize: 14,
            fontWeight: isActive ? 600 : 500,
            color: dark
              ? (isActive ? 'rgba(255,255,255,0.93)' : 'rgba(255,255,255,0.45)')
              : (isActive ? '#EC4899' : 'var(--text-secondary)'),
            background: dark
              ? (isActive ? 'rgba(255,255,255,0.08)' : 'transparent')
              : (isActive ? 'rgba(236,72,153,0.08)' : 'transparent'),
            transition: 'all 0.15s',
          })}>
            {l.label}
          </NavLink>
        ))}
      </div>

      {/* Right actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 8 }}>
        <button className="nav-menu-btn" aria-label="Menu" onClick={() => setMenuOpen(o => !o)} style={{
          width: 38, height: 38, borderRadius: 10, border: 'none', background: menuOpen ? 'var(--bg-tertiary)' : 'transparent',
          display: 'none', alignItems: 'center', justifyContent: 'center', color: 'var(--text-primary)', cursor: 'pointer',
        }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            {menuOpen ? <><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></> : <><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></>}
          </svg>
        </button>
        <NavLink to="/create" style={({ isActive }) => ({
          padding: '7px 16px', borderRadius: 980,
          background: isActive ? (dark ? 'rgba(255,255,255,0.14)' : '#1D1D1F') : dark ? 'rgba(255,255,255,0.12)' : 'linear-gradient(135deg,#EC4899,#8B5CF6)',
          color: '#fff', fontSize: 13, fontWeight: 700,
          textDecoration: 'none', letterSpacing: '-0.1px',
          boxShadow: dark ? 'none' : '0 2px 8px rgba(139,92,246,0.3)',
          transition: 'all 0.15s',
        })}>+ Create</NavLink>

        <button
          onClick={e => toggle(e.clientX, e.clientY)}
          title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          style={{
            width: 40, height: 40, borderRadius: 10, border: 'none',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'transparent', cursor: 'pointer',
            color: dark ? 'rgba(255,255,255,0.65)' : 'var(--text-secondary)',
            transition: 'all 0.15s',
          }}
          onMouseEnter={e => { e.currentTarget.style.background = dark ? 'rgba(255,255,255,0.10)' : 'var(--bg-tertiary)' }}
          onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
        >
          {isDark ? (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
            </svg>
          ) : (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="5"/>
              <line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/>
              <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
              <line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/>
              <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
            </svg>
          )}
        </button>

        {user ? (
          <button
            onClick={signOut}
            title={`Signed in as ${user.email} — click to sign out`}
            style={{
              width: 32, height: 32, borderRadius: '50%', border: 'none',
              cursor: 'pointer', padding: 0, overflow: 'hidden',
              background: dark ? 'rgba(255,255,255,0.15)' : 'linear-gradient(135deg,#EC4899,#8B5CF6)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 13, fontWeight: 700, color: '#fff',
              flexShrink: 0,
            }}
          >
            {user.user_metadata?.avatar_url
              ? <img src={user.user_metadata.avatar_url} style={{ width: '100%', height: '100%', objectFit: 'cover' }} referrerPolicy="no-referrer" />
              : (user.email?.[0] ?? '?').toUpperCase()
            }
          </button>
        ) : supabaseEnabled && (
          <div style={{ position: 'relative' }}>
          <button
            onClick={signIn}
            disabled={signingIn}
            style={{
              padding: '6px 14px', borderRadius: 8, border: 'none', cursor: 'pointer',
              background: dark ? 'rgba(255,255,255,0.10)' : 'var(--bg-tertiary)',
              color: dark ? 'rgba(255,255,255,0.80)' : 'var(--text-primary)',
              fontSize: 13, fontWeight: 600, opacity: signingIn ? 0.6 : 1,
            }}
          >
            {signingIn ? 'Signing in…' : 'Sign in'}
          </button>
          {signInError && (
            <div role="alert" style={{
              position: 'absolute', top: 'calc(100% + 10px)', right: 0, width: 260, padding: '10px 12px', borderRadius: 10,
              background: 'var(--surface)', border: '1px solid var(--border)', boxShadow: 'var(--shadow-md)',
              fontSize: 12.5, lineHeight: 1.45, color: 'var(--text-primary)', zIndex: 20,
            }}>
              {signInError}
            </div>
          )}
          </div>
        )}

        <NavLink to="/settings" title="Settings" style={({ isActive }) => ({
          width: 40, height: 40, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: isActive
            ? (dark ? 'rgba(255,255,255,0.12)' : 'var(--bg-tertiary)')
            : 'transparent',
          color: dark ? 'rgba(255,255,255,0.65)' : 'var(--text-secondary)',
          textDecoration: 'none', transition: 'all 0.15s',
        })}
          onMouseEnter={e => { e.currentTarget.style.background = dark ? 'rgba(255,255,255,0.10)' : 'var(--bg-tertiary)' }}
          onMouseLeave={e => { e.currentTarget.style.background = pathname === '/settings' ? (dark ? 'rgba(255,255,255,0.12)' : 'var(--bg-tertiary)') : 'transparent' }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
        </NavLink>
      </div>
      {menuOpen && (
        <div className="nav-mobile-panel" style={{
          position: 'absolute', top: 'var(--nav-h)', left: 0, right: 0, padding: '10px 14px 16px',
          background: isDark ? 'rgba(7,7,14,0.97)' : 'rgba(255,255,255,0.97)', borderBottom: navBorder,
          display: 'flex', flexDirection: 'column', gap: 2, boxShadow: 'var(--shadow-md)',
        }}>
          {links.map(l => (
            <NavLink key={l.to} to={l.to} style={({ isActive }) => ({
              padding: '12px 12px', borderRadius: 10, fontSize: 15, fontWeight: isActive ? 700 : 500, textDecoration: 'none',
              color: isActive ? '#EC4899' : 'var(--text-primary)', background: isActive ? 'rgba(236,72,153,0.08)' : 'transparent',
            })}>{l.label}</NavLink>
          ))}
        </div>
      )}
    </nav>
  )
}
