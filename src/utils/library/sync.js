// Library sync engine: turns what the user makes (Shorts projects, exported
// clips, dubs, thumbnails, UGC ads, influencer photos/videos) into rows in
// `library_items` and copies the media into the private Storage bucket.
//
// Everything is idempotent: each row records a `sig` for what was uploaded,
// so running the same sync twice (or the first-sign-in import on every load)
// only uploads what is new. Deleted items leave a tombstone so an import from
// another browser doesn't bring them back.

import { listItems, upsertItem, upsertItems, tombstone, removeObjects, uploadBlob, fetchRemote, extFor, hash, signedUrl, MAX_FILE_BYTES, QUOTA_BYTES } from './storage'
import { getBlob, putBlob } from '../shorts/db'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const iso = ms => new Date(ms || Date.now()).toISOString()

// What the clip feed needs to reopen a project — framing samples are bulky and
// recomputed on open, blob keys only mean something in the browser that made them.
export function slimProject(p) {
  return {
    ...p,
    clips: (p.clips || []).map(c => c.framing ? { ...c, framing: { ...c.framing, samples: undefined } } : c),
  }
}

// A frame from a video blob as a small JPEG, for grid thumbnails. Resolves null
// if the browser can't decode it in time (background tabs don't load media).
export function captureFrame(blob, t = 1, width = 480) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(blob)
    const v = document.createElement('video')
    let done = false
    const finish = out => { if (done) return; done = true; clearTimeout(timer); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); resolve(out) }
    const timer = setTimeout(() => finish(null), 20000)
    v.muted = true; v.preload = 'auto'; v.playsInline = true
    v.onerror = () => finish(null)
    v.onloadedmetadata = () => { v.currentTime = Math.min(Math.max(0, t), Math.max(0, (v.duration || 1) - 0.1)) }
    v.onseeked = () => {
      try {
        const s = width / (v.videoWidth || width)
        const c = document.createElement('canvas')
        c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s)
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
        c.toBlob(b => finish(b), 'image/jpeg', 0.8)
      } catch { finish(null) }
    }
    v.src = url
  })
}

export function createLibrarySync({ userId, onChange, getSettings }) {
  const items = new Map()
  const queue = [] // [{ key, label, run }]
  const status = { active: null, progress: null, failed: 0, ready: false }
  let running = false
  let stopped = false

  const notify = () => !stopped && onChange?.({ items: [...items.values()], status: { ...status, queued: queue.length } })
  const live = id => { const it = items.get(id); return it && !it.deleted_at ? it : null }
  const usage = () => { let n = 0; for (const it of items.values()) if (!it.deleted_at) n += Number(it.media_bytes) || 0; return n }

  async function put(row) {
    const saved = await upsertItem(row)
    items.set(saved.id, saved)
    notify()
    return saved
  }

  function enqueue(key, label, run) {
    const i = queue.findIndex(t => t.key === key)
    if (i >= 0) queue[i] = { key, label, run }
    else queue.push({ key, label, run })
    notify()
    pump()
  }

  async function pump() {
    if (running) return
    running = true
    while (queue.length && !stopped) {
      const task = queue.shift()
      status.active = task.label; status.progress = null; notify()
      try { await task.run() } catch (e) {
        status.failed++
        console.warn('[library]', task.label, e?.message || e)
        await sleep(500)
      }
    }
    status.active = null; status.progress = null
    running = false
    notify()
  }

  // Copies media into Storage for one row. `load` returns the Blob (or null to skip).
  async function storeMedia(row, { sig, load, path }) {
    const prev = items.get(row.id)
    if (prev?.deleted_at) return
    if (prev?.sig === sig && prev.status === 'ok' && prev.media_path) return
    const base = { ...row, sig: prev?.sig ?? null, media_path: prev?.media_path ?? null, media_bytes: prev?.media_bytes ?? 0, poster_path: prev?.poster_path ?? row.poster_path ?? null }
    if (usage() > QUOTA_BYTES) { await put({ ...base, status: 'over_quota' }); return }
    let blob
    try { blob = await load() } catch (e) {
      if (e.code === 'TOO_LARGE') { await put({ ...base, status: 'too_large' }); return }
      if (e.code === 'GONE') { await put({ ...base, status: 'copy_failed' }); return }
      throw e
    }
    if (!blob) return
    if (blob.size > MAX_FILE_BYTES) { await put({ ...base, status: 'too_large' }); return }
    if (usage() - (prev?.media_bytes || 0) + blob.size > QUOTA_BYTES) { await put({ ...base, status: 'over_quota' }); return }
    const target = path(blob)
    const bytes = await uploadBlob(target, blob, { onProgress: p => { status.progress = p; notify() } })
    await put({ ...base, media_path: target, media_bytes: bytes, sig, status: 'ok' })
    if (prev?.media_path && prev.media_path !== target) removeObjects([prev.media_path])
  }

  // ── Shorts projects ──
  // `sourceBlob` is the original video, when this browser has it.
  async function syncProject(project, { sourceBlob } = {}) {
    if (!project?.id) return
    const id = `short:${project.id}`
    const prev = items.get(id)
    if (prev?.deleted_at) return
    const updated = iso(project.updatedAt || project.createdAt)
    const row = {
      id, kind: 'short', title: project.name || 'Untitled video', media_type: 'video',
      data: slimProject(project), created_at: iso(project.createdAt), updated_at: updated,
      status: prev?.status === 'ok' ? 'ok' : 'local_only', media_path: prev?.media_path ?? null, media_bytes: prev?.media_bytes ?? 0,
      poster_path: prev?.poster_path ?? null, sig: prev?.sig ?? null,
    }
    // Only push the project if this copy is at least as new as the cloud one
    if (!prev || new Date(prev.updated_at) < new Date(updated)) await put(row)

    const src = sourceBlob ?? (project.sourceKey ? await getBlob(project.sourceKey).catch(() => null) : null)
    const dir = `${userId}/shorts/${project.id}`

    if (src && !prev?.poster_path) {
      enqueue(`${id}:poster`, `Thumbnail for “${row.title}”`, async () => {
        const firstClip = project.clips?.[0]
        const jpg = await captureFrame(src, firstClip ? firstClip.start + 0.5 : Math.min(5, (project.duration || 10) / 3))
        if (!jpg) return
        const path = `${dir}/poster.jpg`
        await uploadBlob(path, jpg)
        const cur = items.get(id)
        if (cur && !cur.deleted_at) await put({ ...cur, poster_path: path, data: undefined })
      })
    }
    if (src && getSettings?.().syncSources && prev?.sig !== project.sourceKey) {
      enqueue(`${id}:source`, `Original video “${row.title}”`, () => storeMedia({ ...items.get(id), data: undefined }, {
        sig: project.sourceKey, load: async () => src, path: b => `${dir}/source.${extFor(b, 'mp4')}`,
      }))
    }

    for (const c of project.clips || []) {
      const clipId = `clip:${project.id}:${c.id}`
      const clipRow = {
        id: clipId, kind: 'clip', parent_id: id, title: c.title || 'Clip', media_type: 'video',
        created_at: iso(project.createdAt), updated_at: updated,
        data: { projectId: project.id, clipId: c.id, start: c.start, end: c.end, score: c.score, caption: c.caption, hashtags: c.hashtags, kind: project.kind },
      }
      if (c.renderKey && live(clipId)?.sig !== c.renderKey && !items.get(clipId)?.deleted_at) {
        enqueue(clipId, `Clip “${clipRow.title}”`, async () => {
          const blob = await getBlob(c.renderKey).catch(() => null)
          if (!blob) return // rendered in another browser — that one uploads it
          const poster = live(clipId)?.poster_path ? null : await captureFrame(blob, 1, 360)
          let poster_path = null
          if (poster) { poster_path = `${dir}/clips/${c.id}.jpg`; await uploadBlob(poster_path, poster) }
          await storeMedia({ ...clipRow, poster_path: poster_path || live(clipId)?.poster_path || null }, {
            sig: c.renderKey, load: async () => blob, path: b => `${dir}/clips/${c.id}-${hash(c.renderKey)}.${extFor(b, 'mp4')}`,
          })
        })
      }
      for (const [lang, d] of Object.entries(c.dubs || {})) {
        if (!d?.url) continue
        const dubId = `dub:${project.id}:${c.id}:${lang}`
        if (live(dubId)?.sig === d.url || items.get(dubId)?.deleted_at) continue
        const dubRow = {
          id: dubId, kind: 'dub', parent_id: id, title: `${c.title || 'Clip'} (${lang})`, media_type: 'video', source_url: d.url,
          created_at: iso(d.at), updated_at: iso(d.at), data: { projectId: project.id, clipId: c.id, lang },
        }
        if (!items.has(dubId)) await put({ ...dubRow, status: 'pending' })
        enqueue(dubId, `Dub “${dubRow.title}”`, () => storeMedia(dubRow, {
          sig: d.url, load: () => fetchRemote(d.url), path: b => `${dir}/dubs/${c.id}-${lang}.${extFor(b, 'mp4')}`,
        }))
      }
    }

    const thumbs = project.youtube?.thumbs || {}
    for (const [i, urls] of Object.entries(thumbs)) {
      for (const url of urls || []) {
        const thumbId = `thumb:${project.id}:${hash(url)}`
        if (live(thumbId)?.sig === url || items.get(thumbId)?.deleted_at) continue
        const t = project.youtube?.thumbnails?.[i]
        const thumbRow = {
          id: thumbId, kind: 'thumbnail', parent_id: id, title: t?.text ? `“${t.text}”` : `${row.title} thumbnail`, media_type: 'image', source_url: url,
          created_at: updated, updated_at: updated, data: { projectId: project.id, index: Number(i), concept: t?.concept },
        }
        if (!items.has(thumbId)) await put({ ...thumbRow, status: 'pending' })
        enqueue(thumbId, `Thumbnail ${thumbRow.title}`, () => storeMedia(thumbRow, {
          sig: url, load: () => fetchRemote(url), path: b => `${dir}/thumbs/${hash(url)}.${extFor(b, 'png')}`,
        }))
      }
    }
  }

  // ── UGC ads ──
  async function syncUgc(entry) {
    if (!entry?.url) return
    const id = `ugc:${entry.id}`
    if (live(id)?.sig === entry.url || items.get(id)?.deleted_at) return
    const row = {
      id, kind: 'ugc', title: entry.title || 'UGC video', media_type: 'video', source_url: entry.url,
      created_at: iso(entry.at), updated_at: iso(entry.at), data: { script: entry.script, actor: entry.actor, ugcId: entry.id },
    }
    if (!items.has(id)) await put({ ...row, status: 'pending' })
    enqueue(id, `UGC ad “${row.title}”`, () => storeMedia(row, {
      sig: entry.url, load: () => fetchRemote(entry.url), path: b => `${userId}/ugc/${entry.id}.${extFor(b, 'mp4')}`,
    }))
  }

  // ── Influencer photos & videos ──
  // entries: [{ url, type: 'image'|'video', at, label }]
  async function syncInfluencerMedia(influencer, entries) {
    const fresh = []
    for (const e of entries) {
      if (!e?.url || !/^(https:|data:image\/)/.test(e.url)) continue // app-bundled files (/camila/…) aren't the user's
      const id = `inf:${influencer.id}:${hash(e.url)}`
      const ex = items.get(id)
      // pending / over_quota rows are retried; everything else is settled
      if (ex && (ex.deleted_at || !['pending', 'over_quota'].includes(ex.status))) continue
      if (fresh.some(f => f.id === id)) continue
      fresh.push({ id, e, ex })
    }
    const rows = [], tasks = []
    for (const { id, e, ex } of fresh) {
      const isData = e.url.startsWith('data:')
      const row = {
        id, kind: 'influencer_media', influencer_id: influencer.id, media_type: e.type === 'video' ? 'video' : 'image',
        title: `${influencer.name || 'Influencer'} · ${e.label || (e.type === 'video' ? 'Video' : 'Photo')}`,
        source_url: isData ? null : e.url, created_at: iso(e.at), updated_at: iso(e.at), data: { influencerName: influencer.name },
      }
      if (!ex) rows.push({ ...row, status: 'pending' })
      tasks.push([id, row.title, () => storeMedia(row, {
        sig: isData ? `data:${hash(e.url)}` : e.url,
        load: () => isData ? fetch(e.url).then(r => r.blob()) : fetchRemote(e.url),
        path: b => `${userId}/influencers/${influencer.id}/${hash(e.url)}.${extFor(b, e.type === 'video' ? 'mp4' : 'png')}`,
      })])
    }
    // One request for the new rows so they show up everywhere right away, then copy the files
    if (rows.length) { for (const r of await upsertItems(rows)) items.set(r.id, r); notify() }
    for (const t of tasks) enqueue(...t)
  }

  // ── Delete (item + its children, files and all) ──
  async function remove(id) {
    const ids = [id, ...[...items.values()].filter(it => it.parent_id === id).map(it => it.id)]
    const paths = ids.flatMap(i => [items.get(i)?.media_path, items.get(i)?.poster_path])
    if (id.startsWith('short:')) paths.push(`${userId}/shorts/${id.slice(6)}/poster.jpg`)
    for (const i of ids) { const k = queue.findIndex(t => t.key === i || t.key.startsWith(i + ':')); if (k >= 0) queue.splice(k, 1) }
    await tombstone(ids)
    for (const i of ids) { const it = items.get(i); if (it) items.set(i, { ...it, deleted_at: new Date().toISOString(), media_path: null, poster_path: null, media_bytes: 0 }) }
    notify()
    await removeObjects([...new Set(paths)])
  }

  // Render for a clip that was exported in another browser: download and cache it locally
  async function pullRender(projectId, clip) {
    const it = live(`clip:${projectId}:${clip.id}`)
    if (!it?.media_path || it.sig !== clip.renderKey) return null
    const url = await signedUrl(it.media_path)
    const r = await fetch(url)
    if (!r.ok) return null
    const blob = await r.blob()
    await putBlob(clip.renderKey, blob).catch(() => {})
    return blob
  }

  async function load() {
    const rows = await listItems()
    items.clear()
    for (const r of rows) items.set(r.id, r)
    status.ready = true
    notify()
  }

  return {
    load, syncProject, syncUgc, syncInfluencerMedia, remove, pullRender,
    get: id => live(id), usage,
    retryFailed() { status.failed = 0; notify() },
    stop() { stopped = true; queue.length = 0 },
  }
}
