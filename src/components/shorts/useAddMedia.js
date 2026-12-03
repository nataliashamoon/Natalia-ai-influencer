import { useState } from 'react'
import { putBlob } from '../../utils/shorts/db'
import { decodeAudio, transcribeAudio } from '../../utils/shorts/transcribe'
import { analyzeFraming } from '../../utils/shorts/reframe'
import { signedUrl, fetchRemote } from '../../utils/library/storage'

const MAX_BYTES = 500 * 1024 * 1024
const UNPLAYABLE = "Your browser can't play that video. It may be HEVC / H.265 (common for iPhone and TikTok downloads) — export it as an H.264 MP4 and try again."
const newId = () => Math.random().toString(36).slice(2, 10)

function probe(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const v = document.createElement('video')
    v.muted = true; v.preload = 'metadata'
    const t = setTimeout(() => { URL.revokeObjectURL(url); reject(new Error(UNPLAYABLE)) }, 20000)
    v.onloadedmetadata = () => { clearTimeout(t); resolve({ duration: v.duration, width: v.videoWidth, height: v.videoHeight, url }) }
    v.onerror = () => { clearTimeout(t); URL.revokeObjectURL(url); reject(new Error(UNPLAYABLE)) }
    v.src = url
  })
}

async function libraryBlob(item) {
  if (item.media_path) {
    const url = await signedUrl(item.media_path)
    if (url) { const r = await fetch(url); if (r.ok) return r.blob() }
  }
  if (item.source_url) {
    try { return await fetchRemote(item.source_url) } catch {
      const r = await fetch(`/api/img-proxy?url=${encodeURIComponent(item.source_url)}&name=clip.mp4`)
      if (r.ok) return r.blob()
    }
  }
  throw new Error("Couldn't download that clip from your Library.")
}

// Adds a video to the project so the editor can put it on the timeline.
// Stored in this browser (project.media + IndexedDB, like the project's own
// upload); transcript (for captions) and face tracking fill in afterwards.
export function useAddMedia({ project, onProjectChange }) {
  const [status, setStatus] = useState(null) // text while adding, null when idle

  const patchMedia = (id, patch) => onProjectChange(p => ({ ...p, media: { ...(p.media || {}), [id]: { ...(p.media?.[id] || {}), ...patch } } }))

  async function enrich(id, blob, meta) {
    try {
      const audio = await decodeAudio(blob)
      const words = await transcribeAudio(audio, { quality: 'balanced' })
      patchMedia(id, { words })
    } catch (e) { console.warn('[add clip] no transcript:', e.message) }
    try {
      const v = document.createElement('video')
      v.muted = true; v.preload = 'auto'; v.src = meta.url
      await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = rej })
      const framing = await analyzeFraming(v, 0, meta.duration, { step: Math.max(0.5, meta.duration / 70) })
      v.removeAttribute('src'); v.load()
      patchMedia(id, { framing })
    } catch (e) { console.warn('[add clip] no face tracking:', e.message) }
    URL.revokeObjectURL(meta.url)
  }

  // Returns the new media entry ({ id, duration, ... }), or throws with a readable message
  async function add(blob, { name, libraryItemId } = {}) {
    if (blob.size > MAX_BYTES) throw new Error('That video is over 500 MB. Trim it first, or pick a shorter clip.')
    setStatus('Adding clip…')
    try {
      const meta = await probe(blob)
      const id = newId()
      const blobKey = `media_${project.id}_${id}`
      await putBlob(blobKey, blob)
      const media = { id, name: name || 'Added clip', duration: meta.duration, width: meta.width, height: meta.height, blobKey, libraryItemId: libraryItemId || null, words: [], framing: null, addedAt: Date.now() }
      patchMedia(id, media)
      enrich(id, blob, meta) // captions + framing in the background
      return media
    } finally { setStatus(null) }
  }

  return {
    status,
    addFile: file => add(file, { name: file.name.replace(/\.[^.]+$/, '') }),
    addLibraryItem: async item => {
      setStatus('Downloading from your Library…')
      try { return await add(await libraryBlob(item), { name: item.title, libraryItemId: item.id }) }
      finally { setStatus(null) }
    },
  }
}
