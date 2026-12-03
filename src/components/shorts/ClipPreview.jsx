import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import { drawFrame, sequenceCaptionGroups, ensureFonts, OUT_W, OUT_H } from '../../utils/shorts/render'
import { clipOptions } from './useClipActions'
import { clipSequence, layoutSequence, sequenceDuration, locate } from '../../utils/shorts/segments'

// Live 9:16 preview of a clip's sequence, drawn through the same renderer the
// export uses, so captions, hook, framing and grade look exactly as exported.
// Blocks can come from different videos (`sources`, see useClipSources); the
// preview switches between them at block boundaries. The parent owns play state
// so only one preview plays at a time. The ref exposes seek(outputSeconds);
// onTime reports the position on the finished short's timeline.
const ClipPreview = forwardRef(function ClipPreview({ clip, sources, playing, onPlayingChange, onTime, overlay, style }, ref) {
  const canvasRef = useRef(null)
  const videoEls = useRef({}) // src key → <video>
  const indexRef = useRef(0)
  const outRef = useRef(0)
  const lastReport = useRef(0)
  const lastDrawn = useRef('')
  const options = clipOptions(clip)
  const seq = useMemo(() => layoutSequence(clipSequence(clip)), [clip])
  const outDur = sequenceDuration(seq)
  const groups = useMemo(() => sequenceCaptionGroups(seq, sources, options.wordsPerLine), [seq, sources, options.wordsPerLine])
  const keys = useMemo(() => [...new Set(seq.map(b => b.src))], [seq])

  // Changes whenever this component re-renders with new props (options, captions, framing…)
  const renderStamp = useMemo(() => Math.random(), [clip, sources, groups])
  const block = () => seq[Math.min(indexRef.current, seq.length - 1)]
  const videoFor = b => b && videoEls.current[b.src]

  function goTo(t, { play } = {}) {
    const hit = locate(seq, Math.max(0, Math.min(outDur, t)))
    if (!hit) return
    const prev = videoFor(block())
    indexRef.current = hit.index
    const v = videoFor(hit.block)
    if (prev && prev !== v) prev.pause()
    outRef.current = hit.block.outStart + (hit.srcTime - hit.block.start)
    if (!v) return
    const apply = () => { v.currentTime = hit.srcTime; if (play) v.play().catch(() => onPlayingChange?.(false)) }
    if (v.readyState >= 1) apply(); else v.addEventListener('loadedmetadata', apply, { once: true })
  }

  useImperativeHandle(ref, () => ({ seek: t => goTo(t, { play: playing }) }), [seq, playing])

  // Draw loop: follow the playing block, hop to the next one at its end
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    let raf
    ensureFonts()
    const loop = () => {
      const b = block(), v = videoFor(b)
      if (b && v) {
        if (!v.paused && v.currentTime >= b.end - 0.01) {
          if (indexRef.current >= seq.length - 1) { v.pause(); onPlayingChange?.(false); goTo(0) }
          else goTo(seq[indexRef.current + 1].outStart, { play: true })
        }
        const cur = block(), cv = videoFor(cur)
        // Redraw only when the picture can have changed: playing, seeked, or new props
        const stamp = cv && `${cur.id}:${cv.currentTime}:${renderStamp}`
        if (cv && cv.readyState >= 2 && (!cv.paused || stamp !== lastDrawn.current)) {
          lastDrawn.current = stamp
          const s = sources[cur.src] || {}
          const outT = cur.outStart + Math.max(0, cv.currentTime - cur.start)
          outRef.current = outT
          drawFrame(ctx, cv, { clip, groups, framing: s.framing, options, t: cv.currentTime - (s.origin || 0), outT, outDur })
        }
      }
      const now = performance.now()
      if (onTime && now - lastReport.current > 80) { lastReport.current = now; onTime(outRef.current) }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  })

  // Park on the first frame when the clip opens; after an edit, stay near the same moment
  useEffect(() => { goTo(0) }, [clip.id])
  const seqKey = seq.map(b => `${b.src}:${b.start.toFixed(2)}-${b.end.toFixed(2)}`).join('|')
  useEffect(() => { goTo(Math.min(outRef.current, Math.max(0, outDur - 0.05)), { play: playing }) }, [seqKey])
  const urlsKey = keys.map(k => sources[k]?.url).join('|')
  useEffect(() => { goTo(outRef.current) }, [urlsKey])

  useEffect(() => {
    const v = videoFor(block())
    if (!v) return
    if (playing) {
      if (outRef.current >= outDur - 0.1) goTo(0, { play: true })
      else v.play().catch(() => onPlayingChange?.(false))
    } else Object.values(videoEls.current).forEach(x => x?.pause())
  }, [playing])

  return (
    <div style={{ position: 'relative', borderRadius: 18, overflow: 'hidden', background: '#000', aspectRatio: '9/16', ...style }}>
      <canvas ref={canvasRef} width={OUT_W} height={OUT_H} onClick={() => onPlayingChange?.(!playing)} style={{ width: '100%', height: '100%', display: 'block', cursor: 'pointer' }} />
      {!playing && (
        <button onClick={() => onPlayingChange?.(true)} aria-label="Play preview" style={{ position: 'absolute', inset: 0, margin: 'auto', width: 58, height: 58, borderRadius: '50%', background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(6px)', border: '1px solid rgba(255,255,255,0.3)', color: '#fff', fontSize: 20, cursor: 'pointer' }}>▶</button>
      )}
      {overlay}
      {keys.map(k => sources[k]?.url && (
        <video key={k} ref={el => { videoEls.current[k] = el }} src={sources[k].url} playsInline preload="metadata" style={{ display: 'none' }} />
      ))}
    </div>
  )
})

export default ClipPreview
