import { useEffect, useMemo, useRef, useState } from 'react'
import { Btn } from './ui'
import { normalizeCuts, outputDuration } from '../../utils/shorts/segments'

const THUMBS = 14
const PAD = 30           // seconds of source shown either side of the clip
const MIN_LEN = 1        // shortest clip the handles allow
const EDGE = 0.3         // no split closer than this to an edge

const fmt = t => { t = Math.max(0, t); const m = Math.floor(t / 60); return `${m}:${(t % 60).toFixed(1).padStart(4, '0')}` }

// Frames sampled across [from, to] for the filmstrip behind the timeline
function useFilmstrip(srcUrl, from, to) {
  const [frames, setFrames] = useState([])
  useEffect(() => {
    if (!srcUrl || to <= from) return
    let cancelled = false
    const v = document.createElement('video')
    v.muted = true; v.preload = 'auto'; v.src = srcUrl
    const c = document.createElement('canvas')
    const out = []
    v.onloadedmetadata = async () => {
      c.height = 96; c.width = Math.round(96 * (v.videoWidth / v.videoHeight || 9 / 16))
      const ctx = c.getContext('2d')
      for (let i = 0; i < THUMBS && !cancelled; i++) {
        const t = from + (to - from) * (i + 0.5) / THUMBS
        await new Promise(r => { const done = () => { v.removeEventListener('seeked', done); r() }; v.addEventListener('seeked', done); v.currentTime = t; setTimeout(done, 2000) })
        ctx.drawImage(v, 0, 0, c.width, c.height)
        out.push(c.toDataURL('image/jpeg', 0.6))
        if (!cancelled) setFrames([...out])
      }
      v.removeAttribute('src'); v.load()
    }
    return () => { cancelled = true }
  }, [srcUrl, from, to])
  return frames
}

// Trim, split and cut a clip. Times are absolute seconds in the source video.
// `time` is the preview's playhead; `onSeek` moves it.
export default function ClipTimeline({ clip, duration, srcUrl, time, onSeek, onChange }) {
  const trackRef = useRef(null)
  // The visible window is fixed while the editor is open so the filmstrip doesn't reshuffle
  const [win] = useState(() => [Math.max(0, clip.start - PAD), Math.min(duration, clip.end + PAD)])
  const [from, to] = win
  const frames = useFilmstrip(srcUrl, from, to)
  const [draft, setDraft] = useState(null) // { start, end } while dragging a handle
  const [selected, setSelected] = useState(null) // index into pieces
  const start = draft?.start ?? clip.start
  const end = draft?.end ?? clip.end
  const cuts = useMemo(() => normalizeCuts({ ...clip, start, end }), [clip.cuts, start, end])
  const splits = (clip.splits || []).filter(s => s > start + EDGE && s < end - EDGE)

  // The clip broken into pieces at splits and cut edges; cut pieces are removed sections
  const pieces = useMemo(() => {
    const marks = [...new Set([start, end, ...splits, ...cuts.flatMap(c => [c.start, c.end])])].sort((a, b) => a - b)
    const out = []
    for (let i = 0; i < marks.length - 1; i++) {
      const a = marks[i], b = marks[i + 1]
      if (b - a < 0.05) continue
      out.push({ start: a, end: b, cut: cuts.some(c => a >= c.start - 0.01 && b <= c.end + 0.01) })
    }
    return out
  }, [start, end, splits.join(','), cuts])

  useEffect(() => { setSelected(null) }, [clip.id])
  const sel = selected != null ? pieces[selected] : null

  const pct = t => `${((t - from) / (to - from)) * 100}%`
  const timeAt = clientX => {
    const r = trackRef.current.getBoundingClientRect()
    return from + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (to - from)
  }

  function save(patch) { onChange({ ...clip, ...patch, renderKey: null }) }

  function scrub(e) {
    if (e.target.dataset.handle) return
    const move = ev => { const t = Math.max(start, Math.min(end, timeAt(ev.clientX))); onSeek(t) }
    move(e)
    const t = timeAt(e.clientX)
    const i = pieces.findIndex(p => t >= p.start && t < p.end)
    setSelected(i >= 0 ? i : null)
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  function dragHandle(which, e) {
    e.preventDefault(); e.stopPropagation()
    let cur = { start: clip.start, end: clip.end }
    const move = ev => {
      const t = timeAt(ev.clientX)
      cur = which === 'start'
        ? { start: Math.max(from, Math.min(t, cur.end - MIN_LEN)), end: cur.end }
        : { start: cur.start, end: Math.min(to, Math.max(t, cur.start + MIN_LEN)) }
      setDraft(cur); onSeek(which === 'start' ? cur.start : cur.end)
    }
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
      setDraft(null); setSelected(null)
      if (cur.start !== clip.start || cur.end !== clip.end) {
        // New range: face tracking is redone for it; cuts outside the range fall away
        save({ start: cur.start, end: cur.end, framing: null, cuts: normalizeCuts({ ...clip, ...cur }) })
      }
    }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  const canSplit = time > start + EDGE && time < end - EDGE && !cuts.some(c => time > c.start && time < c.end) && !splits.some(s => Math.abs(s - time) < EDGE)
  function split() { save({ splits: [...splits, time].sort((a, b) => a - b) }); setSelected(null) }

  const keptCount = pieces.filter(p => !p.cut).length
  function deleteSelected() {
    if (!sel || sel.cut || keptCount < 2) return
    save({ cuts: normalizeCuts({ ...clip, cuts: [...cuts, { start: sel.start, end: sel.end }] }) })
    setSelected(null)
  }
  function restoreSelected() {
    if (!sel?.cut) return
    save({ cuts: cuts.filter(c => !(c.start <= sel.start + 0.01 && c.end >= sel.end - 0.01)) })
    setSelected(null)
  }
  function resetEdits() { save({ cuts: [], splits: [] }); setSelected(null) }

  const lengthNow = outputDuration({ ...clip, start, end, cuts })

  return (
    <div>
      <div
        ref={trackRef}
        onPointerDown={scrub}
        style={{ position: 'relative', height: 64, borderRadius: 10, overflow: 'hidden', background: '#111', cursor: 'pointer', touchAction: 'none', userSelect: 'none' }}
      >
        {/* Filmstrip */}
        <div style={{ position: 'absolute', inset: 0, display: 'flex' }}>
          {Array.from({ length: THUMBS }, (_, i) => (
            <div key={i} style={{ flex: 1, backgroundImage: frames[i] ? `url(${frames[i]})` : 'none', backgroundSize: 'cover', backgroundPosition: 'center', opacity: frames[i] ? 1 : 0.2, borderRight: '1px solid rgba(0,0,0,0.35)' }} />
          ))}
        </div>
        {/* Outside the clip */}
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: pct(start), background: 'rgba(0,0,0,0.65)' }} />
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: pct(end), right: 0, background: 'rgba(0,0,0,0.65)' }} />
        {/* Cut sections */}
        {cuts.map((c, i) => (
          <div key={i} title="Cut — click to select, then Restore" style={{ position: 'absolute', top: 0, bottom: 0, left: pct(c.start), width: `calc(${pct(c.end)} - ${pct(c.start)})`, background: 'repeating-linear-gradient(135deg, rgba(239,68,68,0.55) 0 6px, rgba(0,0,0,0.6) 6px 12px)' }} />
        ))}
        {/* Selected piece */}
        {sel && <div style={{ position: 'absolute', top: 0, bottom: 0, left: pct(sel.start), width: `calc(${pct(sel.end)} - ${pct(sel.start)})`, boxShadow: 'inset 0 0 0 3px #FACC15', pointerEvents: 'none' }} />}
        {/* Split marks */}
        {splits.map(s => <div key={s} style={{ position: 'absolute', top: 0, bottom: 0, left: pct(s), width: 2, marginLeft: -1, background: '#fff', pointerEvents: 'none' }} />)}
        {/* Clip frame + trim handles */}
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: pct(start), width: `calc(${pct(end)} - ${pct(start)})`, boxShadow: 'inset 0 0 0 2px #8B5CF6', borderRadius: 4, pointerEvents: 'none' }} />
        {[['start', start], ['end', end]].map(([which, t]) => (
          <div key={which} data-handle={which} onPointerDown={e => dragHandle(which, e)} title={which === 'start' ? 'Drag to trim the start' : 'Drag to trim the end'}
            style={{ position: 'absolute', top: 0, bottom: 0, left: pct(t), width: 14, marginLeft: which === 'start' ? 0 : -14, background: '#8B5CF6', cursor: 'ew-resize', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: which === 'start' ? '4px 0 0 4px' : '0 4px 4px 0' }}>
            <span data-handle={which} style={{ width: 2, height: 22, borderRadius: 1, background: 'rgba(255,255,255,0.9)' }} />
          </div>
        ))}
        {/* Playhead */}
        <div style={{ position: 'absolute', top: -2, bottom: -2, left: pct(Math.max(from, Math.min(to, time))), width: 2, marginLeft: -1, background: '#fff', boxShadow: '0 0 4px rgba(0,0,0,0.8)', pointerEvents: 'none' }} />
      </div>

      {/* Buttons sit in fixed slots (left) so nothing moves under the cursor as they enable/disable */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        <Btn size="sm" kind="secondary" disabled={!canSplit} onClick={split} title="Split the clip at the playhead">✂ Split</Btn>
        {sel?.cut
          ? <Btn size="sm" kind="secondary" onClick={restoreSelected} style={{ minWidth: 132 }}>↺ Restore</Btn>
          : <Btn size="sm" kind="secondary" disabled={!sel || keptCount < 2} onClick={deleteSelected} title="Cut the selected section out" style={{ minWidth: 132 }}>🗑 Delete section</Btn>}
        <Btn size="sm" kind="ghost" disabled={!cuts.length && !splits.length} onClick={resetEdits}>Reset cuts</Btn>
        <span style={{ fontSize: 12.5, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', marginLeft: 'auto' }}>
          {fmt(time)} · clip <b style={{ color: 'var(--text-primary)' }}>{fmt(lengthNow)}</b>{cuts.length > 0 && ` after ${cuts.length} cut${cuts.length > 1 ? 's' : ''}`}
        </span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 6, lineHeight: 1.5 }}>
        Drag the purple handles to trim. To cut something out of the middle, move the playhead and press Split on both sides of it, click that section, then Delete.
      </div>
    </div>
  )
}
