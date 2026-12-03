// An edited clip is a SEQUENCE of blocks played back to back, like a TikTok or
// Premiere timeline. Each block is a piece of one video:
//   { id, src, start, end }   src = 'main' (the project's upload) or an id in
//                              project.media (a clip added from the Library or
//                              the computer); start/end are seconds in that video.
// "Output" time is seconds into the finished short. Clips made before the
// timeline existed have no `sequence`; theirs is derived from start/end/cuts.

const MIN_PIECE = 0.3 // ignore slivers shorter than this
export const MIN_BLOCK = 0.5 // shortest block the editor allows

const newId = () => Math.random().toString(36).slice(2, 10)

// Legacy: start/end minus cuts → kept ranges of the main video
export function normalizeCuts(clip) {
  const cuts = (clip.cuts || [])
    .map(c => ({ start: Math.max(clip.start, c.start), end: Math.min(clip.end, c.end) }))
    .filter(c => c.end - c.start >= MIN_PIECE)
    .sort((a, b) => a.start - b.start)
  const merged = []
  for (const c of cuts) {
    const last = merged[merged.length - 1]
    if (last && c.start <= last.end + MIN_PIECE) last.end = Math.max(last.end, c.end)
    else merged.push({ ...c })
  }
  return merged
}

function keptRanges(clip) {
  const out = []
  let t = clip.start
  for (const c of normalizeCuts(clip)) {
    if (c.start - t >= MIN_PIECE) out.push({ start: t, end: c.start })
    t = Math.max(t, c.end)
  }
  if (clip.end - t >= MIN_PIECE) out.push({ start: t, end: clip.end })
  return out
}

export function clipSequence(clip) {
  if (clip.sequence?.length) return clip.sequence
  return keptRanges(clip).map((r, i) => ({ id: `m${i}`, src: 'main', start: r.start, end: r.end }))
}

// Blocks with where each starts in the finished short
export function layoutSequence(seq) {
  let at = 0
  return seq.map(b => { const o = { ...b, outStart: at, outEnd: at + (b.end - b.start) }; at = o.outEnd; return o })
}

export function sequenceDuration(seq) {
  return seq.reduce((s, b) => s + Math.max(0, b.end - b.start), 0)
}

export function outputDuration(clip) {
  return sequenceDuration(clipSequence(clip))
}

// The block playing at output time t, and the matching time in its video
export function locate(seq, t) {
  const laid = layoutSequence(seq)
  if (!laid.length) return null
  const i = laid.findIndex(b => t < b.outEnd - 1e-6)
  const k = i === -1 ? laid.length - 1 : i
  const b = laid[k]
  return { index: k, block: b, srcTime: Math.min(b.end, b.start + Math.max(0, t - b.outStart)) }
}

// The main video's range a sequence touches — what face tracking must cover
export function mainBounds(seq) {
  const m = seq.filter(b => b.src === 'main')
  if (!m.length) return null
  return { start: Math.min(...m.map(b => b.start)), end: Math.max(...m.map(b => b.end)) }
}

// ── Edits (each returns a new sequence) ──

export function splitAt(seq, t) {
  const hit = locate(seq, t)
  if (!hit) return seq
  const { index, block, srcTime } = hit
  if (srcTime - block.start < MIN_PIECE || block.end - srcTime < MIN_PIECE) return seq
  const a = { ...block, end: srcTime }, b = { ...block, id: newId(), start: srcTime }
  delete a.outStart; delete a.outEnd; delete b.outStart; delete b.outEnd
  return [...seq.slice(0, index), a, b, ...seq.slice(index + 1)]
}

export function removeBlock(seq, id) {
  return seq.length > 1 ? seq.filter(b => b.id !== id) : seq
}

export function moveBlock(seq, id, toIndex) {
  const from = seq.findIndex(b => b.id === id)
  if (from < 0) return seq
  const next = [...seq]
  const [b] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, b)
  return next
}

export function trimBlock(seq, id, { start, end }, sourceDuration) {
  return seq.map(b => {
    if (b.id !== id) return b
    let s = start ?? b.start, e = end ?? b.end
    s = Math.max(0, Math.min(s, e - MIN_BLOCK))
    e = Math.min(sourceDuration ?? e, Math.max(e, s + MIN_BLOCK))
    return { ...b, start: s, end: e }
  })
}

export function insertBlock(seq, block, afterId) {
  const b = { id: newId(), ...block }
  const i = afterId ? seq.findIndex(x => x.id === afterId) : -1
  return i < 0 ? [...seq, b] : [...seq.slice(0, i + 1), b, ...seq.slice(i + 1)]
}

// Clip fields to save after a sequence edit. clip.start/end follow the main
// video's part so face tracking covers it; tracking is redone if that grows.
export function withSequence(clip, seq) {
  const clean = seq.map(({ outStart, outEnd, ...b }) => b) // eslint-disable-line no-unused-vars
  const bounds = mainBounds(clean)
  const patch = { sequence: clean, cuts: [], splits: [], renderKey: null }
  if (bounds && (bounds.start < clip.start - 0.05 || bounds.end > clip.end + 0.05)) {
    Object.assign(patch, { start: Math.min(clip.start, bounds.start), end: Math.max(clip.end, bounds.end), framing: null })
  }
  return { ...clip, ...patch }
}
