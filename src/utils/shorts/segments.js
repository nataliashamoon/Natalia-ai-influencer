// A clip is the source range [start, end] minus any `cuts` (sections removed in
// the timeline). Times here are absolute seconds in the source video. Playback
// and export jump over cuts; the hook and progress bar run on "output" time,
// i.e. the edited length.

const MIN_PIECE = 0.3 // ignore slivers shorter than this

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

// Parts of the clip that are kept, in order
export function keptRanges(clip) {
  const out = []
  let t = clip.start
  for (const c of normalizeCuts(clip)) {
    if (c.start - t >= MIN_PIECE) out.push({ start: t, end: c.start })
    t = Math.max(t, c.end)
  }
  if (clip.end - t >= MIN_PIECE) out.push({ start: t, end: clip.end })
  return out
}

export function outputDuration(clip) {
  return keptRanges(clip).reduce((s, r) => s + (r.end - r.start), 0)
}

// Seconds into the edited clip for a source time
export function sourceToOutput(clip, src) {
  let out = 0
  for (const r of keptRanges(clip)) {
    if (src >= r.end) { out += r.end - r.start; continue }
    if (src > r.start) out += src - r.start
    break
  }
  return out
}

// If `src` falls inside a cut (or before the first kept part), where playback
// should continue; null when `src` is already in a kept part.
export function skipTarget(clip, src) {
  const ranges = keptRanges(clip)
  for (const r of ranges) {
    if (src < r.start - 0.02) return r.start
    if (src < r.end) return null
  }
  return clip.end // past the last kept part: the clip is over
}

// Where playback starts (the first kept moment)
export function firstKept(clip) {
  return keptRanges(clip)[0]?.start ?? clip.start
}

// Is this word (absolute times) spoken inside a cut?
export function isCut(clip, w) {
  const mid = (w.start + w.end) / 2
  return normalizeCuts(clip).some(c => mid > c.start && mid < c.end)
}
