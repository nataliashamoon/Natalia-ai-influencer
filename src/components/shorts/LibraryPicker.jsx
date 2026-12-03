import { useEffect, useMemo, useState } from 'react'
import { useLibrary, useLibraryUrl } from '../../context/library'
import { Btn, inputStyle } from './ui'

const KIND_LABEL = { clip: 'Clip', ugc: 'UGC ad', dub: 'Dub', influencer_media: 'Influencer' }

function Tile({ item, onPick }) {
  const poster = useLibraryUrl(item.id, null, 'poster_path')
  return (
    <button onClick={() => onPick(item)} style={{ padding: 0, border: '1px solid var(--border-subtle)', borderRadius: 12, overflow: 'hidden', background: 'var(--surface)', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', color: 'var(--text-primary)' }}>
      <div style={{ aspectRatio: '9/16', background: poster ? `center/cover url(${poster})` : '#111' }} />
      <div style={{ padding: '7px 9px' }}>
        <div style={{ fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.title || 'Untitled'}</div>
        <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{KIND_LABEL[item.kind] || item.kind}</div>
      </div>
    </button>
  )
}

// Pick a video from the account Library to add to a clip's timeline
export default function LibraryPicker({ onPick, onClose }) {
  const lib = useLibrary()
  const [q, setQ] = useState('')
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const videos = useMemo(() => lib.items
    .filter(i => i.media_type === 'video' && i.kind !== 'short' && (i.media_path || i.source_url))
    .filter(i => !q.trim() || (i.title || '').toLowerCase().includes(q.trim().toLowerCase())), [lib.items, q])

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-label="Add a clip from your Library" style={{ width: 'min(760px, 100%)', maxHeight: '85vh', display: 'flex', flexDirection: 'column', background: 'var(--bg)', borderRadius: 18, boxShadow: 'var(--shadow-lg)', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: 16, fontWeight: 800, marginRight: 'auto' }}>Add from Library</div>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" style={{ ...inputStyle, width: 200, padding: '7px 11px', fontSize: 13 }} />
          <Btn size="sm" kind="ghost" onClick={onClose}>Close</Btn>
        </div>
        <div style={{ padding: 16, overflow: 'auto' }}>
          {!lib.enabled ? (
            <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>Sign in to add clips from your Library.</p>
          ) : videos.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>{q ? 'Nothing matches that search.' : 'No videos in your Library yet. Exported clips, UGC ads and dubs show up here.'}</p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 12 }}>
              {videos.map(i => <Tile key={i.id} item={i} onPick={onPick} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
