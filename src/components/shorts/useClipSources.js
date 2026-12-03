import { useEffect, useMemo, useState } from 'react'
import { getBlob } from '../../utils/shorts/db'
import { clipSequence } from '../../utils/shorts/segments'

// Everything a clip's sequence plays from, keyed by block `src`:
//   main      → the project's upload (srcUrl), its transcript and the clip's face tracking
//   <mediaId> → a clip added in the editor (project.media[id]); its video is kept in
//               this browser's storage under media.blobKey
// Each entry: { url, words, framing, origin, duration, name }. `origin` is where
// the framing clock starts (the clip's start for main, 0 for added media).
export function useClipSources(project, clip, srcUrl) {
  const mediaIds = useMemo(() => [...new Set(clipSequence(clip).map(b => b.src).filter(s => s !== 'main'))], [clip])
  const [urls, setUrls] = useState({}) // mediaId → object URL
  const idsKey = mediaIds.join(',')

  useEffect(() => {
    let alive = true
    const made = []
    ;(async () => {
      const next = {}
      for (const id of mediaIds) {
        const m = project.media?.[id]
        const blob = m?.blobKey ? await getBlob(m.blobKey).catch(() => null) : null
        if (blob) { const u = URL.createObjectURL(blob); made.push(u); next[id] = u }
      }
      if (alive) setUrls(next)
    })()
    return () => { alive = false; made.forEach(u => URL.revokeObjectURL(u)) }
  }, [project.id, idsKey])

  return useMemo(() => {
    const out = {
      main: { url: srcUrl, words: project.words || [], framing: clip.framing, origin: clip.start, duration: project.duration, name: project.name },
    }
    for (const id of mediaIds) {
      const m = project.media?.[id]
      out[id] = { url: urls[id] || null, words: m?.words || [], framing: m?.framing || null, origin: 0, duration: m?.duration || 0, name: m?.name || 'Added clip' }
    }
    return out
  }, [srcUrl, project.words, project.duration, project.name, project.media, clip.framing, clip.start, idsKey, urls])
}

// All of a sequence's videos are available (added clips may live on another device)
export function sourcesReady(sources, clip) {
  return clipSequence(clip).every(b => sources[b.src]?.url)
}
