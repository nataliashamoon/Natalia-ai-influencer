import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './auth'
import { useInfluencers } from '../store'
import { createLibrarySync } from '../utils/library/sync'
import { libraryEnabled, signedUrl, getItemData, QUOTA_BYTES } from '../utils/library/storage'
import { listProjects, getProject, deleteProject } from '../utils/shorts/db'

// The Library: everything the signed-in user has made, saved to their account.
// Signed out (or without Supabase configured) it's inert and the app works
// exactly as before, from this browser's storage.

const Ctx = createContext(null)
const SETTINGS_KEY = 'lavi_library_settings'
const UGC_KEY = 'lavi_ugc_videos'
const PHOTO_KEY = 'photo_studio_history'

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback } catch { return fallback }
}

// Seed influencers ship with the app to every browser — they aren't the user's
// own work, so their media isn't copied into anyone's Storage.
let seedIds = null
function loadSeedIds() {
  if (!seedIds) seedIds = fetch('/seeds.json').then(r => r.json()).then(s => new Set(s.influencer_ids || [])).catch(() => new Set())
  return seedIds
}
const TEMPLATE_IDS = ['kayla-template', 'camila-template', 'marcus-template']

function influencerEntries(inf, photos) {
  const out = []
  if (inf.mainImage) out.push({ url: inf.mainImage, type: 'image', at: inf.createdAt, label: 'Main photo' })
  for (const e of inf.generationHistory || []) out.push({ url: e.url, type: e.type === 'video' ? 'video' : 'image', at: e.date || e.createdAt, label: e.label })
  for (const p of photos) if (p.influencerId === inf.id) out.push({ url: p.url, type: 'image', at: p.createdAt, label: p.location || 'Photo' })
  return out
}

export function LibraryProvider({ children }) {
  const { user } = useAuth()
  const [influencers] = useInfluencers()
  const [items, setItems] = useState([])
  const [status, setStatus] = useState({ ready: false, queued: 0, active: null, progress: null, failed: 0 })
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState(null)
  const [settings, setSettingsState] = useState(() => readJSON(SETTINGS_KEY, { syncSources: false }))
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const syncRef = useRef(null)
  const infRef = useRef(influencers)
  infRef.current = influencers

  const setSettings = useCallback(next => {
    setSettingsState(s => { const v = { ...s, ...next }; try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(v)) } catch {} ; return v })
  }, [])

  const syncInfluencers = useCallback(async () => {
    const sync = syncRef.current
    if (!sync) return
    const seeds = await loadSeedIds()
    const photos = readJSON(PHOTO_KEY, [])
    for (const inf of infRef.current) {
      if (seeds.has(inf.id) || TEMPLATE_IDS.includes(inf.id)) continue
      await sync.syncInfluencerMedia(inf, influencerEntries(inf, photos)).catch(e => console.warn('[library] influencer', e.message))
    }
  }, [])

  // Sign-in: load the account's Library, then bring in everything saved in this
  // browser. Safe to run on every load — only what's new gets uploaded.
  useEffect(() => {
    if (!libraryEnabled || !user) { setItems([]); setStatus(s => ({ ...s, ready: false })); return }
    const sync = createLibrarySync({
      userId: user.id,
      getSettings: () => settingsRef.current,
      onChange: ({ items, status }) => { setItems(items); setStatus(status) },
    })
    syncRef.current = sync
    let cancelled = false
    const firstKey = `lavi_library_imported_${user.id}`
    ;(async () => {
      try {
        await sync.load()
        if (cancelled) return
        if (!localStorage.getItem(firstKey)) setImporting(true)
        for (const p of await listProjects().catch(() => [])) {
          if (cancelled) return
          await sync.syncProject(p).catch(e => console.warn('[library] project', e.message))
        }
        for (const u of readJSON(UGC_KEY, [])) await sync.syncUgc(u).catch(() => {})
        await syncInfluencers()
        try { localStorage.setItem(firstKey, String(Date.now())) } catch {}
      } catch (e) {
        if (!cancelled) setError(e.message)
      } finally { if (!cancelled) setImporting(false) }
    })()
    return () => { cancelled = true; sync.stop(); if (syncRef.current === sync) syncRef.current = null }
  }, [user?.id]) // eslint-disable-line

  // Influencer photos/videos: pick up new ones as they're generated
  useEffect(() => {
    if (!status.ready) return
    const t = setTimeout(syncInfluencers, 4000)
    return () => clearTimeout(t)
  }, [influencers, status.ready, syncInfluencers])
  useEffect(() => {
    const on = () => setTimeout(syncInfluencers, 1500)
    window.addEventListener('photo_studio_history_updated', on)
    return () => window.removeEventListener('photo_studio_history_updated', on)
  }, [syncInfluencers])

  const api = useMemo(() => {
    const call = fn => (...args) => syncRef.current ? fn(syncRef.current, ...args).catch(e => { console.warn('[library]', e.message); setError(e.message) }) : Promise.resolve()
    const live = items.filter(i => !i.deleted_at)
    const usage = live.reduce((n, i) => n + (Number(i.media_bytes) || 0), 0)
    return {
      enabled: libraryEnabled && !!user,
      items: live,
      status, importing, error, clearError: () => setError(null),
      usage, quota: QUOTA_BYTES,
      settings, setSettings,
      syncProject: call((s, p, opts) => s.syncProject(p, opts)),
      syncUgc: call((s, e) => s.syncUgc(e)),
      remove: call(async (s, id) => {
        await s.remove(id)
        if (id.startsWith('short:')) {
          const p = await getProject(id.slice(6)).catch(() => null)
          if (p) await deleteProject(p).catch(() => {})
        }
      }),
      get: id => syncRef.current?.get(id) || null,
      // Account copy of a piece of media, falling back to where it came from
      async resolveUrl(id, fallback) {
        const it = syncRef.current?.get(id)
        if (it?.media_path) { try { return (await signedUrl(it.media_path)) || fallback } catch { return fallback } }
        return fallback
      },
      pullRender: (projectId, clip) => syncRef.current?.pullRender(projectId, clip).catch(() => null) ?? Promise.resolve(null),
      projectData: id => getItemData(`short:${id}`),
    }
  }, [items, status, importing, error, settings, user, setSettings])

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>
}

const INERT = {
  enabled: false, items: [], status: { ready: false, queued: 0 }, importing: false, error: null, clearError() {},
  usage: 0, quota: QUOTA_BYTES, settings: {}, setSettings() {},
  syncProject: async () => {}, syncUgc: async () => {}, remove: async () => {}, get: () => null,
  resolveUrl: async (_id, f) => f, pullRender: async () => null, projectData: async () => null,
}

export function useLibrary() {
  return useContext(Ctx) || INERT
}

// Hook form of resolveUrl, for <video>/<img> sources
export function useLibraryUrl(id, fallback, field = 'media_path') {
  const lib = useLibrary()
  const path = id ? lib.items.find(i => i.id === id)?.[field] : null
  const [url, setUrl] = useState(fallback)
  useEffect(() => {
    let alive = true
    if (!path) { setUrl(fallback); return }
    signedUrl(path).then(u => alive && setUrl(u || fallback)).catch(() => alive && setUrl(fallback))
    return () => { alive = false }
  }, [path, fallback])
  return url
}
