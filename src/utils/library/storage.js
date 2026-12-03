// Library storage layer: the `library_items` table and the private `library`
// Storage bucket. Everything here runs as the signed-in user, so row-level
// security keeps each user inside their own rows and <user id>/ folder.

import { supabase, supabaseEnabled } from '../supabase'

export const BUCKET = 'library'
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const MB = 1024 * 1024

// Free plan: 50 MB per file, 1 GB for the whole project. Both can be raised
// with env vars once the project is on Pro.
export const MAX_FILE_BYTES = (Number(import.meta.env.VITE_LIBRARY_MAX_FILE_MB) || 50) * MB
export const QUOTA_BYTES = (Number(import.meta.env.VITE_LIBRARY_QUOTA_MB) || 900) * MB

// Standard uploads are one request; above this, upload in resumable 6 MB chunks
// (Supabase's TUS endpoint requires exactly 6 MB chunks).
const RESUMABLE_OVER = 6 * MB
const TUS_CHUNK = 6 * MB

export const libraryEnabled = supabaseEnabled

const LIST_COLUMNS = 'id, kind, parent_id, influencer_id, title, media_type, media_path, media_bytes, poster_path, source_url, sig, status, created_at, updated_at, deleted_at'

export async function listItems() {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('library_items').select(LIST_COLUMNS).order('updated_at', { ascending: false }).range(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...data)
    if (data.length < 1000) return out
  }
}

export async function getItemData(id) {
  const { data, error } = await supabase.from('library_items').select('data').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  return data?.data ?? null
}

export async function upsertItem(row) {
  const { data, error } = await supabase.from('library_items')
    .upsert({ ...row, updated_at: row.updated_at || new Date().toISOString() }, { onConflict: 'user_id,id' })
    .select(LIST_COLUMNS).single()
  if (error) throw new Error(error.message)
  return data
}

export async function upsertItems(rows) {
  const out = []
  for (let i = 0; i < rows.length; i += 200) {
    const { data, error } = await supabase.from('library_items')
      .upsert(rows.slice(i, i + 200), { onConflict: 'user_id,id' })
      .select(LIST_COLUMNS)
    if (error) throw new Error(error.message)
    out.push(...data)
  }
  return out
}

export async function tombstone(ids) {
  if (!ids.length) return
  const { error } = await supabase.from('library_items')
    .update({ deleted_at: new Date().toISOString(), data: {}, media_path: null, poster_path: null, media_bytes: 0 })
    .in('id', ids)
  if (error) throw new Error(error.message)
}

export async function removeObjects(paths) {
  const list = paths.filter(Boolean)
  for (let i = 0; i < list.length; i += 100) {
    const { error } = await supabase.storage.from(BUCKET).remove(list.slice(i, i + 100))
    if (error) console.warn('[library] remove failed', error.message)
  }
}

// ── Signed URLs (bucket is private) ──
const urlCache = new Map() // path → { url, exp }
const SIGN_TTL = 60 * 60

export async function signedUrls(paths) {
  const now = Date.now()
  const need = [...new Set(paths.filter(p => p && !(urlCache.get(p)?.exp > now + 60_000)))]
  for (let i = 0; i < need.length; i += 100) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(need.slice(i, i + 100), SIGN_TTL)
    if (error) throw new Error(error.message)
    for (const d of data || []) if (d.signedUrl) urlCache.set(d.path, { url: d.signedUrl, exp: now + SIGN_TTL * 1000 })
  }
  return Object.fromEntries(paths.filter(Boolean).map(p => [p, urlCache.get(p)?.url || null]))
}

export async function signedUrl(path) {
  return path ? (await signedUrls([path]))[path] : null
}

// ── Uploads ──
const sleep = ms => new Promise(r => setTimeout(r, ms))

export function cleanType(type, fallback = 'application/octet-stream') {
  return (type || fallback).split(';')[0].trim() || fallback
}

async function accessToken() {
  const { data } = await supabase.auth.getSession()
  const t = data?.session?.access_token
  if (!t) throw new Error('Not signed in')
  return t
}

async function standardUpload(path, blob, contentType) {
  let last
  for (let attempt = 0; attempt < 4; attempt++) {
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { upsert: true, contentType, cacheControl: '3600' })
    if (!error) return
    last = error
    // 4xx other than rate limiting won't get better on retry
    const status = Number(error.statusCode || error.status)
    if (status && status < 500 && status !== 429 && status !== 408) break
    await sleep(1000 * 2 ** attempt)
  }
  throw new Error(last?.message || 'Upload failed')
}

async function resumableUpload(path, blob, contentType, onProgress) {
  const { Upload } = await import('tus-js-client')
  const token = await accessToken()
  return new Promise((resolve, reject) => {
    const up = new Upload(blob, {
      endpoint: `${SUPABASE_URL}/storage/v1/upload/resumable`,
      retryDelays: [0, 2000, 5000, 10000, 20000, 30000],
      headers: { authorization: `Bearer ${token}`, 'x-upsert': 'true' },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true, // lets an interrupted upload resume after a reload
      metadata: { bucketName: BUCKET, objectName: path, contentType, cacheControl: '3600' },
      chunkSize: TUS_CHUNK,
      onError: reject,
      onProgress: (sent, total) => onProgress?.(total ? sent / total : 0),
      onSuccess: () => resolve(),
    })
    up.findPreviousUploads().then(prev => { if (prev.length) up.resumeFromPreviousUpload(prev[0]); up.start() })
  })
}

// Uploads a blob to <path> (must start with the user's id). Returns bytes stored.
export async function uploadBlob(path, blob, { onProgress } = {}) {
  if (blob.size > MAX_FILE_BYTES) throw Object.assign(new Error('File is larger than the Library limit'), { code: 'TOO_LARGE' })
  const contentType = cleanType(blob.type, path.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4')
  if (blob.size > RESUMABLE_OVER) await resumableUpload(path, blob, contentType, onProgress)
  else await standardUpload(path, blob, contentType)
  onProgress?.(1)
  return blob.size
}

// Fetches a remote result (e.g. a Higgsfield CDN URL, which may expire) so it
// can be copied into Storage. Higgsfield's CDN allows cross-origin reads.
export async function fetchRemote(url) {
  let last
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { mode: 'cors', credentials: 'omit' })
      if (r.status === 403 || r.status === 404 || r.status === 410) throw Object.assign(new Error(`Source is gone (${r.status})`), { code: 'GONE' })
      if (!r.ok) throw new Error(`Download failed (${r.status})`)
      const len = Number(r.headers.get('content-length'))
      if (len && len > MAX_FILE_BYTES) throw Object.assign(new Error('File is larger than the Library limit'), { code: 'TOO_LARGE' })
      return await r.blob()
    } catch (e) {
      last = e
      if (e.code) throw e
      await sleep(1500 * 2 ** attempt)
    }
  }
  throw last
}

export function extFor(blobOrType, fallback = 'bin') {
  const t = cleanType(typeof blobOrType === 'string' ? blobOrType : blobOrType?.type, '')
  return { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[t] || fallback
}

// Short stable hash for ids built from URLs
export function hash(s) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return (h >>> 0).toString(36)
}
