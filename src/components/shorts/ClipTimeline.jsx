import { useEffect, useMemo, useRef, useState } from 'react'
import { Btn, ErrorNote } from './ui'
import LibraryPicker from './LibraryPicker'
import { frameAt } from '../../utils/shorts/thumbs'
import {
  clipSequence, layoutSequence, sequenceDuration, locate, splitAt, removeBlock, moveBlock, trimBlock, insertBlock, withSequence,
} from '../../utils/shorts/segments'

const EDGE = 0.3 // no split closer than this to a block's edge
const fmt = t => { t = Math.max(0, t); const m = Math.floor(t / 60); return `${m}:${(t % 60).toFixed(1).padStart(4, '0')}` }

// Filmstrip for one block, from its own video
function Frames({ url, start, end, count }) {
  const [frames, setFrames] = useState([])
  useEffect(() => {
    if (!url) return
    let alive = true
    const times = Array.from({ length: count }, (_, i) => start + (end - start) * (i + 0.5) / count)
    Promise.all(times.map(t => frameAt(url, t))).then(f => alive && setFrames(f))
    return () => { alive = false }
  }, [url, start, end, count])
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex' }}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} style={{ flex: 1, minWidth: 0, background: frames[i] ? `center/cover url(${frames[i]})` : '#222', borderRight: '1px solid rgba(0,0,0,0.3)' }} />
      ))}
    </div>
  )
}

// A clip's timeline: blocks played back to back. Click a block to select it, then
// Delete (button or key) — the rest closes up. Split at the playhead, drag a block
// to reorder, drag the selected block's edges to trim it, add clips from the
// Library or the computer. `time` is the playhead on the finished short.
export default function ClipTimeline({ clip, sources, time, onSeek, onChange, addMedia }) {
  const trackRef = useRef(null)
  const fileRef = useRef(null)
  const history = useRef([])
  const [width, setWidth] = useState(600)
  const [draft, setDraft] = useState(null)     // sequence while trimming
  const [selectedId, setSelectedId] = useState(null)
  const [drag, setDrag] = useState(null)       // { id, x } while reordering
  const [menu, setMenu] = useState(false)
  const [picker, setPicker] = useState(false)
  const [error, setError] = useState(null)

  const seq = draft || clipSequence(clip)
  const laid = useMemo(() => layoutSequence(seq), [seq])
  const total = Math.max(0.001, sequenceDuration(seq))
  const selected = laid.find(b => b.id === selectedId) || null

  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 600))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => { setSelectedId(null); history.current = [] }, [clip.id])

  const pct = t => `${(t / total) * 100}%`
  const timeAt = clientX => {
    const r = trackRef.current.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * total
  }

  function commit(next) {
    history.current.push(clipSequence(clip))
    if (history.current.length > 40) history.current.shift()
    onChange(withSequence(clip, next))
  }
  function undo() {
    const prev = history.current.pop()
    if (prev) { onChange(withSequence(clip, prev)); setSelectedId(null) }
  }

  // ── Scrub on the ruler ──
  function scrub(e) {
    const move = ev => onSeek(timeAt(ev.clientX))
    move(e)
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  // ── Click to select (and seek), drag to reorder ──
  function pressBlock(e, b) {
    if (e.target.dataset.handle) return
    e.preventDefault()
    const x0 = e.clientX
    let moved = false
    const move = ev => {
      if (!moved && Math.abs(ev.clientX - x0) < 6) return
      moved = true
      setDrag({ id: b.id, x: ev.clientX })
    }
    const up = ev => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
      setDrag(null)
      if (!moved) { setSelectedId(b.id); onSeek(timeAt(ev.clientX)); return }
      const t = timeAt(ev.clientX)
      const to = laid.filter(o => o.id !== b.id && (o.outStart + o.outEnd) / 2 < t).length
      if (to !== laid.findIndex(o => o.id === b.id)) commit(moveBlock(seq, b.id, to))
      setSelectedId(b.id)
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }
  const dropIndex = drag ? laid.filter(o => o.id !== drag.id && (o.outStart + o.outEnd) / 2 < timeAt(drag.x)).length : null
  const dropAt = dropIndex == null ? null : (() => {
    const others = laid.filter(o => o.id !== drag.id)
    const dragged = laid.find(o => o.id === drag.id)
    const before = others.slice(0, dropIndex).reduce((s, o) => s + (o.end - o.start), 0)
    return dragged ? before : null
  })()

  // ── Trim the selected block by its edges ──
  function dragEdge(which, e) {
    e.preventDefault(); e.stopPropagation()
    const b = selected
    const dur = sources[b.src]?.duration || Infinity
    const x0 = e.clientX
    const perPx = total / (trackRef.current.clientWidth || 1)
    let next = seq
    const move = ev => {
      const dt = (ev.clientX - x0) * perPx
      next = trimBlock(seq, b.id, which === 'start' ? { start: b.start + dt } : { end: b.end + dt }, dur)
      setDraft(next)
      const nb = layoutSequence(next).find(o => o.id === b.id)
      if (nb) onSeek(which === 'start' ? nb.outStart : Math.max(nb.outStart, nb.outEnd - 0.05))
    }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
      setDraft(null)
      if (next !== seq) commit(next)
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  // ── Split / delete ──
  const hit = locate(seq, Math.min(time, total - 0.001))
  const canSplit = !!hit && hit.srcTime - hit.block.start >= EDGE && hit.block.end - hit.srcTime >= EDGE
  function split() { commit(splitAt(seq, time)); setSelectedId(null) }
  function del() {
    if (!selected || seq.length < 2) return
    commit(removeBlock(seq, selected.id))
    setSelectedId(null)
    const newTotal = total - (selected.end - selected.start)
    onSeek(Math.max(0, Math.min(selected.outStart, newTotal - 0.05)))
  }
  // Keyboard: Delete/Backspace removes the selected part, ⌘Z / Ctrl+Z undoes.
  // Listened for on the page (clicking a block doesn't move keyboard focus),
  // ignoring keys typed into fields.
  const keyRef = useRef(null)
  keyRef.current = e => {
    const tag = e.target.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) return
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); del() }
    else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && history.current.length) { e.preventDefault(); undo() }
  }
  useEffect(() => {
    const on = e => keyRef.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])

  // ── Add clips ──
  async function added(promise) {
    setMenu(false); setPicker(false); setError(null)
    try {
      const media = await promise
      const after = selected?.id || laid[laid.length - 1]?.id
      const next = insertBlock(seq, { src: media.id, start: 0, end: media.duration }, after)
      commit(next)
      const nb = layoutSequence(next).find(b => b.src === media.id && b.start === 0 && b.end === media.duration)
      if (nb) { setSelectedId(nb.id); onSeek(nb.outStart) }
    } catch (e) { setError(e.message) }
  }

  const ticks = useMemo(() => {
    const step = [1, 2, 5, 10, 15, 30, 60].find(s => total / s <= 12) || 120
    return Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step)
  }, [total])

  return (
    <div>
      <ErrorNote onClose={() => setError(null)}>{error}</ErrorNote>
      {/* Ruler: click or drag to move the playhead */}
      <div onPointerDown={scrub} style={{ position: 'relative', height: 20, cursor: 'pointer', touchAction: 'none', userSelect: 'none', marginTop: error ? 8 : 0 }}>
        {ticks.map(t => (
          <span key={t} style={{ position: 'absolute', left: pct(t), bottom: 2, fontSize: 10, color: 'var(--text-tertiary)', transform: t === 0 ? 'none' : 'translateX(-50%)', fontVariantNumeric: 'tabular-nums' }}>{fmt(t).replace(/\.0$/, '')}</span>
        ))}
      </div>
      <div ref={trackRef} style={{ position: 'relative', height: 64, borderRadius: 10, background: 'var(--bg-tertiary)', touchAction: 'none', userSelect: 'none' }}>
        {laid.map((b, i) => {
          const src = sources[b.src] || {}
          const w = (b.end - b.start) / total * width
          const isSel = b.id === selectedId
          return (
            <div key={b.id} onPointerDown={e => pressBlock(e, b)} title={b.src === 'main' ? 'Click to select · drag to move' : `${src.name || 'Added clip'} · click to select · drag to move`}
              style={{
                position: 'absolute', top: 0, bottom: 0, left: pct(b.outStart), width: pct(b.end - b.start),
                borderRadius: 6, overflow: 'hidden', cursor: drag?.id === b.id ? 'grabbing' : 'pointer',
                boxShadow: isSel ? 'inset 0 0 0 3px #FACC15' : 'inset 0 0 0 1px rgba(0,0,0,0.5)',
                opacity: drag?.id === b.id ? 0.45 : 1, borderLeft: i ? '2px solid var(--bg)' : 'none',
              }}>
              {src.url
                ? <Frames url={src.url} start={b.start} end={b.end} count={Math.max(1, Math.min(10, Math.round(w / 48)))} />
                : <div style={{ position: 'absolute', inset: 0, background: 'repeating-linear-gradient(135deg, #333 0 6px, #222 6px 12px)', color: '#ddd', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Missing on this device</div>}
              {b.src !== 'main' && w > 50 && (
                <span style={{ position: 'absolute', left: 6, top: 5, fontSize: 10.5, fontWeight: 700, color: '#fff', background: 'rgba(0,0,0,0.55)', padding: '1px 6px', borderRadius: 5, maxWidth: 'calc(100% - 12px)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{src.name || 'Added clip'}</span>
              )}
              {isSel && ['start', 'end'].map(which => (
                <div key={which} data-handle={which} onPointerDown={e => dragEdge(which, e)} title={which === 'start' ? 'Drag to trim the start' : 'Drag to trim the end'}
                  style={{ position: 'absolute', top: 0, bottom: 0, [which === 'start' ? 'left' : 'right']: 0, width: 14, background: '#FACC15', cursor: 'ew-resize', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <span data-handle={which} style={{ width: 2, height: 22, borderRadius: 1, background: 'rgba(0,0,0,0.6)' }} />
                </div>
              ))}
            </div>
          )
        })}
        {dropAt != null && <div style={{ position: 'absolute', top: -4, bottom: -4, left: pct(dropAt), width: 3, marginLeft: -1.5, background: '#8B5CF6', borderRadius: 2, pointerEvents: 'none' }} />}
        {/* Playhead */}
        <div style={{ position: 'absolute', top: -22, bottom: -3, left: pct(Math.max(0, Math.min(total, time))), width: 2, marginLeft: -1, background: '#EC4899', pointerEvents: 'none' }}>
          <div style={{ position: 'absolute', top: 0, left: -5, width: 12, height: 12, borderRadius: '50%', background: '#EC4899' }} />
        </div>
      </div>

      {/* Buttons sit in fixed slots so nothing moves under the cursor */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        <Btn size="sm" kind="secondary" disabled={!canSplit} onClick={split} title="Split at the playhead">✂ Split</Btn>
        <Btn size="sm" kind="secondary" disabled={!selected || seq.length < 2} onClick={del} title={seq.length < 2 ? "Can't delete the only part" : 'Delete the selected part (Delete key)'}>🗑 Delete</Btn>
        <div style={{ position: 'relative' }}>
          <Btn size="sm" kind="secondary" disabled={!!addMedia.status} onClick={() => setMenu(m => !m)}>{addMedia.status || '＋ Add clip'}</Btn>
          {menu && (
            <div style={{ position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 20, minWidth: 190, padding: 6, borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--border-subtle)', boxShadow: 'var(--shadow-lg)', display: 'grid', gap: 2 }}>
              {[['📚 From Library', () => { setMenu(false); setPicker(true) }], ['💻 From computer', () => { setMenu(false); fileRef.current?.click() }]].map(([label, fn]) => (
                <button key={label} onClick={fn} style={{ textAlign: 'left', padding: '9px 10px', borderRadius: 8, border: 'none', background: 'transparent', color: 'var(--text-primary)', fontSize: 13.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>{label}</button>
              ))}
            </div>
          )}
        </div>
        <Btn size="sm" kind="ghost" disabled={!history.current.length} onClick={undo} title="Undo (⌘Z)">↶ Undo</Btn>
        <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', marginLeft: 'auto' }}>
          {fmt(time)} / <b style={{ color: 'var(--text-primary)' }}>{fmt(total)}</b> · {seq.length} part{seq.length === 1 ? '' : 's'}
        </span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 6, lineHeight: 1.5 }}>
        Click a part to select it, then Delete — the rest snaps together. Split at the playhead, drag parts to reorder, drag the yellow edges to trim.
      </div>

      <input ref={fileRef} type="file" accept="video/*" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) added(addMedia.addFile(f)) }} />
      {picker && <LibraryPicker onClose={() => setPicker(false)} onPick={item => added(addMedia.addLibraryItem(item))} />}
    </div>
  )
}
