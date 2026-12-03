import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../context/auth'
import { useLibrary } from '../context/library'
import { useInfluencers } from '../store'
import { supabaseEnabled } from '../utils/supabase'
import { signedUrls, MAX_FILE_BYTES } from '../utils/library/storage'
import { Btn, G, downloadUrl, slug } from '../components/shorts/ui'

const CATEGORIES = [
  { id: 'all', label: 'All', kinds: null },
  { id: 'recent', label: 'Recent', kinds: null },
  { id: 'shorts', label: 'Shorts', kinds: ['short', 'clip'] },
  { id: 'ugc', label: 'UGC ads', kinds: ['ugc'] },
  { id: 'influencers', label: 'Influencers', kinds: ['influencer', 'influencer_media'] },
  { id: 'dubs', label: 'Dubs', kinds: ['dub'] },
  { id: 'thumbnails', label: 'Thumbnails', kinds: ['thumbnail'] },
]
const KIND_LABEL = { short: 'Shorts project', clip: 'Clip', ugc: 'UGC ad', dub: 'Dub', thumbnail: 'Thumbnail', influencer_media: 'Influencer', influencer: 'Influencer' }
const STATUS_NOTE = {
  pending: 'Saving to your account…',
  local_only: 'Original video stays on the device it came from',
  too_large: `Too big for the Library (over ${Math.round(MAX_FILE_BYTES / 1048576)} MB)`,
  over_quota: 'Library storage is full — not backed up',
  copy_failed: 'The original link had expired — not backed up',
}
const RECENT_DAYS = 14
const PAGE = 60

function fmtBytes(n) {
  if (n >= 1e9) return `${(n / 1073741824).toFixed(2)} GB`
  return `${Math.round(n / 1048576)} MB`
}

export default function Library() {
  const { user, loading, signInWithGoogle } = useAuth()
  const lib = useLibrary()
  const [influencers] = useInfluencers()
  const navigate = useNavigate()
  const [cat, setCat] = useState('all')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [urls, setUrls] = useState({})
  const [open, setOpen] = useState(null)
  const [signInError, setSignInError] = useState(null)

  // Everything in one list: account items plus the user's influencers (which
  // already live in their own table) as cards that open the studio.
  const entries = useMemo(() => {
    const fromItems = lib.items.map(it => ({
      key: it.id, kind: it.kind, title: it.title, date: new Date(it.updated_at || it.created_at).getTime(), item: it,
      mediaType: it.media_type, thumbPath: it.poster_path || (it.media_type === 'image' ? it.media_path : null),
      videoPath: it.media_type === 'video' && !it.poster_path ? it.media_path : null,
      fallback: it.source_url,
    }))
    const fromInfluencers = influencers.map(inf => ({
      key: `influencer:${inf.id}`, kind: 'influencer', title: inf.name || 'Influencer', date: inf.createdAt || 0, influencer: inf,
      mediaType: 'image', fallback: inf.mainImage,
    }))
    return [...fromItems, ...fromInfluencers].sort((a, b) => b.date - a.date)
  }, [lib.items, influencers])

  const counts = useMemo(() => {
    const c = {}
    const recentFrom = Date.now() - RECENT_DAYS * 864e5
    for (const cdef of CATEGORIES) c[cdef.id] = entries.filter(e => cdef.id === 'recent' ? e.date >= recentFrom : !cdef.kinds || cdef.kinds.includes(e.kind)).length
    return c
  }, [entries])

  const shown = useMemo(() => {
    const cdef = CATEGORIES.find(c => c.id === cat)
    const recentFrom = Date.now() - RECENT_DAYS * 864e5
    const needle = q.trim().toLowerCase()
    return entries.filter(e =>
      (cat === 'recent' ? e.date >= recentFrom : !cdef.kinds || cdef.kinds.includes(e.kind)) &&
      (!needle || `${e.title} ${KIND_LABEL[e.kind]}`.toLowerCase().includes(needle)))
  }, [entries, cat, q])

  const page = shown.slice(0, limit)
  useEffect(() => { setLimit(PAGE) }, [cat, q])

  // Private bucket: sign the thumbnails on screen
  const pathsKey = page.flatMap(e => [e.thumbPath, e.videoPath]).filter(Boolean).join('|')
  useEffect(() => {
    if (!pathsKey) return
    let alive = true
    signedUrls(pathsKey.split('|')).then(m => alive && setUrls(u => ({ ...u, ...m }))).catch(() => {})
    return () => { alive = false }
  }, [pathsKey])

  function openEntry(e) {
    if (e.kind === 'influencer') return navigate('/influencers', { state: { selectId: e.influencer.id } })
    if (e.kind === 'short') return navigate(`/shorts?tab=clips&project=${encodeURIComponent(e.key.slice(6))}`)
    if (e.kind === 'clip') return navigate(`/shorts?tab=clips&project=${encodeURIComponent(e.key.split(':')[1])}`)
    setOpen(e)
  }

  async function signIn() {
    setSignInError(null)
    const { error } = await signInWithGoogle().catch(err => ({ error: err }))
    if (error) setSignInError(error.message || 'Sign-in failed. Please try again.')
  }

  const header = (
    <div style={{ marginBottom: 24 }}>
      <h1 style={{ fontSize: 'clamp(30px, 4vw, 42px)', fontWeight: 800, letterSpacing: '-1.4px', lineHeight: 1.05 }}>Library</h1>
      <p style={{ fontSize: 15.5, color: 'var(--text-secondary)', marginTop: 8, maxWidth: 640, lineHeight: 1.55 }}>
        Everything you make in Lavi, saved to your account and on every device you sign in to.
      </p>
    </div>
  )

  if (!supabaseEnabled || (!loading && !user)) {
    return (
      <Shell>
        {header}
        <div style={{ padding: 34, borderRadius: 20, border: '1px solid var(--border-subtle)', background: 'var(--surface)', maxWidth: 560 }}>
          <h3 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>{supabaseEnabled ? 'Sign in to see your Library' : 'The Library needs sign-in'}</h3>
          <p style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 18 }}>
            {supabaseEnabled
              ? 'Your Shorts, UGC ads, dubs, thumbnails and influencer photos are saved to your account so you can pick them up anywhere. Anything already in this browser is brought in the first time you sign in.'
              : 'Sign-in isn’t set up on this deployment, so your work stays in this browser only.'}
          </p>
          {supabaseEnabled && <Btn size="lg" onClick={signIn}>Sign in with Google</Btn>}
          {signInError && <p style={{ color: '#E5372C', fontSize: 13, marginTop: 12 }}>{signInError}</p>}
        </div>
      </Shell>
    )
  }

  const pct = lib.quota ? Math.min(1, lib.usage / lib.quota) : 0
  const s = lib.status

  return (
    <Shell>
      {header}
      <div className="lavi-library" style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 28, alignItems: 'start' }}>
        <aside className="lavi-library-side" style={{ position: 'sticky', top: 'calc(var(--nav-h) + 20px)', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <nav className="lavi-library-cats" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {CATEGORIES.map(c => {
              const on = c.id === cat
              return (
                <button key={c.id} onClick={() => setCat(c.id)} style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderRadius: 10, border: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', whiteSpace: 'nowrap',
                  background: on ? 'var(--surface)' : 'transparent', boxShadow: on ? 'var(--shadow-sm)' : 'none',
                  color: on ? 'var(--text-primary)' : 'var(--text-secondary)', fontSize: 14, fontWeight: on ? 700 : 500,
                }}>
                  <span style={{ flex: 1 }}>{c.label}</span>
                  <span style={{ fontSize: 12, color: 'var(--text-tertiary)', fontVariantNumeric: 'tabular-nums' }}>{counts[c.id] || ''}</span>
                </button>
              )
            })}
          </nav>

          <div className="lavi-library-meta" style={{ padding: 14, borderRadius: 14, border: '1px solid var(--border-subtle)', background: 'var(--surface)', fontSize: 12.5, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>Storage</span>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtBytes(lib.usage)} of {fmtBytes(lib.quota)}</span>
              </div>
              <div style={{ height: 6, borderRadius: 3, background: 'var(--bg-tertiary)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.max(2, pct * 100)}%`, background: pct > 0.85 ? '#E5372C' : G }} />
              </div>
              {pct > 0.85 && <div style={{ marginTop: 6, color: '#E5372C' }}>Almost full — new media will stay on its device until space is freed.</div>}
            </div>
            <SyncLine lib={lib} s={s} />
          </div>
        </aside>

        <main style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 18, flexWrap: 'wrap' }}>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search your Library" aria-label="Search your Library"
              style={{ flex: 1, minWidth: 200, padding: '11px 14px', borderRadius: 12, border: '1.5px solid var(--border)', background: 'var(--bg-tertiary)', fontSize: 14, color: 'var(--text-primary)', outline: 'none', fontFamily: 'inherit' }} />
            <span style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>{shown.length} item{shown.length === 1 ? '' : 's'} · newest first</span>
          </div>
          {lib.error && <div style={{ marginBottom: 14, padding: '10px 14px', borderRadius: 12, background: 'rgba(255,59,48,0.07)', border: '1px solid rgba(255,59,48,0.22)', color: '#E5372C', fontSize: 13, display: 'flex', gap: 10 }}><span style={{ flex: 1 }}>Couldn’t save to your Library: {lib.error}</span><button onClick={lib.clearError} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>×</button></div>}

          {!s.ready && lib.items.length === 0 ? (
            <Grid>{Array.from({ length: 8 }, (_, i) => <div key={i} style={{ aspectRatio: '4/5', borderRadius: 16, background: 'var(--bg-tertiary)', opacity: 0.6 }} />)}</Grid>
          ) : shown.length === 0 ? (
            <Empty cat={cat} q={q} navigate={navigate} />
          ) : (
            <>
              <Grid>{page.map(e => <Tile key={e.key} e={e} urls={urls} onOpen={() => openEntry(e)} onDelete={e.item ? () => { if (confirm(`Delete “${e.title}” from your Library${e.kind === 'short' ? ' and this browser' : ''}? This can’t be undone.`)) lib.remove(e.key) } : null} />)}</Grid>
              {shown.length > limit && <div style={{ textAlign: 'center', marginTop: 22 }}><Btn kind="secondary" onClick={() => setLimit(l => l + PAGE)}>Show more</Btn></div>}
            </>
          )}
        </main>
      </div>
      {open && <Viewer e={open} onClose={() => setOpen(null)} navigate={navigate} lib={lib} />}
    </Shell>
  )
}

function Shell({ children }) {
  return (
    <div style={{ paddingTop: 'var(--nav-h)', minHeight: '100vh', background: 'var(--bg)' }}>
      <div style={{ maxWidth: 1280, margin: '0 auto', padding: '34px 24px 90px' }}>{children}</div>
    </div>
  )
}

function Grid({ children }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 16 }}>{children}</div>
}

function SyncLine({ lib, s }) {
  const left = (s.queued || 0) + (s.active ? 1 : 0)
  if (lib.importing) return <div>Bringing in what’s saved in this browser…</div>
  if (s.active) return <div><span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>Saving</span> {s.active}{s.progress != null ? ` · ${Math.round(s.progress * 100)}%` : ''}{left > 1 ? ` · ${left - 1} more` : ''}</div>
  if (!s.ready) return <div>Loading your Library…</div>
  return <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 7, height: 7, borderRadius: '50%', background: '#10B981' }} /> Everything is saved</div>
}

function Tile({ e, urls, onOpen, onDelete }) {
  const img = (e.thumbPath && urls[e.thumbPath]) || (e.mediaType === 'image' && !e.thumbPath && !e.videoPath ? e.fallback : null)
  const vid = !img && ((e.videoPath && urls[e.videoPath]) || (e.mediaType === 'video' && !e.videoPath ? e.fallback : null))
  const note = e.item && STATUS_NOTE[e.item.status]
  const tall = e.kind !== 'thumbnail'
  return (
    <div className="lavi-tile" style={{ position: 'relative', minWidth: 0 }}>
      <button onClick={onOpen} style={{ display: 'block', width: '100%', padding: 0, border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', color: 'var(--text-primary)' }}>
        <div style={{ position: 'relative', aspectRatio: tall ? '4/5' : '16/10', borderRadius: 16, overflow: 'hidden', background: 'var(--bg-tertiary)', border: '1px solid var(--border-subtle)' }}>
          {img && <img src={img} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
          {vid && <video src={`${vid}#t=0.5`} muted playsInline preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
          {!img && !vid && (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-tertiary)' }}>
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>
            </div>
          )}
          <span style={{ position: 'absolute', left: 8, top: 8, padding: '3px 8px', borderRadius: 20, fontSize: 10.5, fontWeight: 800, letterSpacing: '0.3px', background: 'rgba(0,0,0,0.55)', color: '#fff', backdropFilter: 'blur(6px)' }}>{KIND_LABEL[e.kind]}</span>
          {e.mediaType === 'video' && (img || vid) && (
            <span style={{ position: 'absolute', right: 8, bottom: 8, width: 26, height: 26, borderRadius: '50%', background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="10" height="10" viewBox="0 0 10 10"><polygon points="2,1 9,5 2,9" fill="#fff" /></svg>
            </span>
          )}
        </div>
        <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 8, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.title}</div>
        <div style={{ fontSize: 12, color: note ? '#D97706' : 'var(--text-tertiary)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={note || undefined}>
          {note || (e.date ? new Date(e.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '')}
        </div>
      </button>
      {onDelete && (
        <button className="lavi-tile-del" onClick={onDelete} title="Delete" aria-label={`Delete ${e.title}`} style={{ position: 'absolute', right: 8, top: 8, width: 28, height: 28, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.55)', color: '#fff', cursor: 'pointer', fontSize: 15, lineHeight: 1 }}>×</button>
      )}
    </div>
  )
}

function Empty({ cat, q, navigate }) {
  if (q) return <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>Nothing matches “{q}”.</p>
  const go = cat === 'influencers' ? ['/create', 'Create an influencer'] : cat === 'ugc' ? ['/shorts?tab=ugc', 'Make a UGC ad'] : ['/shorts', 'Open Shorts Studio']
  return (
    <div style={{ padding: 40, textAlign: 'center', borderRadius: 20, border: '1px dashed var(--border)' }}>
      <p style={{ color: 'var(--text-secondary)', fontSize: 14, marginBottom: 14 }}>Nothing here yet. What you make is saved here automatically.</p>
      <Btn onClick={() => navigate(go[0])}>{go[1]}</Btn>
    </div>
  )
}

function Viewer({ e, onClose, navigate, lib }) {
  const it = e.item
  const [url, setUrl] = useState(null)
  useEffect(() => {
    let alive = true
    lib.resolveUrl(it.id, it.source_url).then(u => alive && setUrl(u))
    const onKey = ev => ev.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => { alive = false; window.removeEventListener('keydown', onKey) }
  }, [it.id]) // eslint-disable-line
  const parentProject = it.parent_id?.startsWith('short:') ? it.parent_id.slice(6) : null
  const ext = it.media_type === 'image' ? 'png' : 'mp4'
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={ev => ev.stopPropagation()} role="dialog" aria-label={e.title} style={{ background: 'var(--surface)', borderRadius: 20, padding: 18, maxWidth: 'min(920px, 100%)', maxHeight: '100%', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.title}</div>
            <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>{KIND_LABEL[e.kind]} · {new Date(e.date).toLocaleString()}</div>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: 'var(--text-secondary)' }}>×</button>
        </div>
        {url ? (
          it.media_type === 'image'
            ? <img src={url} alt="" style={{ maxWidth: '100%', maxHeight: '70vh', borderRadius: 12, display: 'block', margin: '0 auto' }} />
            : <video src={url} controls autoPlay playsInline style={{ maxWidth: '100%', maxHeight: '70vh', borderRadius: 12, background: '#000', display: 'block', margin: '0 auto' }} />
        ) : <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-tertiary)' }}>{STATUS_NOTE[it.status] || 'Loading…'}</div>}
        {it.status !== 'ok' && STATUS_NOTE[it.status] && url && <div style={{ fontSize: 12.5, color: '#D97706' }}>{STATUS_NOTE[it.status]}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {url && <Btn size="sm" onClick={() => downloadUrl(url, `${slug(e.title)}.${ext}`)}>⬇ Download</Btn>}
          {parentProject && <Btn size="sm" kind="secondary" onClick={() => navigate(`/shorts?tab=${it.kind === 'thumbnail' ? 'youtube' : 'clips'}&project=${encodeURIComponent(parentProject)}`)}>Open project</Btn>}
          {it.kind === 'ugc' && <Btn size="sm" kind="secondary" onClick={() => navigate('/shorts?tab=ugc')}>Open UGC Creator</Btn>}
          {it.influencer_id && <Btn size="sm" kind="secondary" onClick={() => navigate('/influencers', { state: { selectId: it.influencer_id } })}>Open influencer</Btn>}
        </div>
      </div>
    </div>
  )
}
