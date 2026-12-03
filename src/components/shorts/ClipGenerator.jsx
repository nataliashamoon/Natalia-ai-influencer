import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, Btn, Label, Segmented, Progress, ErrorNote, inputStyle, G, downloadBlob, slug } from './ui'
import ClipEditor from './ClipEditor'
import ClipCard from './ClipCard'
import { analyzeClipFraming } from './useClipActions'
import { zipFiles } from '../../utils/shorts/zip'
import YouTubeKit from './YouTubeKit'
import { decodeAudio, transcribeAudio, wordsToSegments, fmtTime } from '../../utils/shorts/transcribe'
import { detectMoments, fullVideoClip } from '../../utils/shorts/ai'
import { listProjects, saveProject, getProject, deleteProject, putBlob, getBlob } from '../../utils/shorts/db'
import { hasClaudeKey } from '../../utils/claudeClient'
import { useLibrary } from '../../context/library'
import { signedUrl } from '../../utils/library/storage'
import CloudClipCard from './CloudClipCard'

const LENGTHS = [['short', '15–30s'], ['mid', '30–60s'], ['long', '60–90s'], ['full', 'Full video']]
const LEN_RANGE = { short: [15, 30], mid: [30, 60], long: [60, 90] }
const LANGS = [['', 'Auto-detect'], ['en', 'English'], ['es', 'Spanish'], ['pt', 'Portuguese'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese']]

const UNPLAYABLE = "Your browser can't play this video. It may be HEVC / H.265 (common for iPhone and TikTok downloads) — export or convert it to an H.264 MP4 and try again."

function videoDuration(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    // Chrome doesn't load media in a background tab, so the timeout only starts
    // counting while the tab is visible — otherwise this would wait forever.
    let waited = 0
    const tick = setInterval(() => {
      if (document.hidden) return
      if ((waited += 1) >= 20) { clearInterval(tick); reject(new Error(UNPLAYABLE)) }
    }, 1000)
    const done = fn => arg => { clearInterval(tick); fn(arg) }
    v.preload = 'metadata'; v.muted = true
    v.onloadedmetadata = done(() => resolve({ duration: v.duration, width: v.videoWidth, height: v.videoHeight }))
    v.onerror = done(() => reject(new Error(UNPLAYABLE)))
    v.src = url
  })
}

// Optional free-text instructions for picking clips. Without a Claude key only
// exact lines in double quotes can be acted on, so the hint says so.
function InstructionsField({ value, onChange, rows = 2 }) {
  return (
    <div>
      <Label hint="optional">What should the clips include?</Label>
      <textarea value={value} onChange={e => onChange(e.target.value)} rows={rows} style={{ ...inputStyle, resize: 'vertical', lineHeight: 1.45 }}
        placeholder={'e.g. Include the part where I say "it\'s so firm" and "she got me good"'} />
      <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 6, lineHeight: 1.45 }}>
        {hasClaudeKey()
          ? 'Ask for anything — lines to include, a topic, a tone, what to cut.'
          : 'Put the exact lines you want in "double quotes" and they\'ll be kept together in one clip. Add a Claude key in Settings to ask for anything else.'}
      </div>
    </div>
  )
}

export default function ClipGenerator({ mode = 'clips' }) {
  const [projects, setProjects] = useState([])
  const [project, setProject] = useState(null)
  const [srcUrl, setSrcUrl] = useState(null)
  const [file, setFile] = useState(null)
  const [settings, setSettings] = useState({ count: 8, length: 'mid', quality: 'balanced', language: '', context: '', instructions: '' })
  const [stage, setStage] = useState(null) // {step, status, progress}
  const [error, setError] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [refineText, setRefineText] = useState('')
  const [refineOpen, setRefineOpen] = useState(false)
  useEffect(() => { setRefineText(project?.instructions || ''); setRefineOpen(false) }, [project?.id])
  const [playingId, setPlayingId] = useState(null)
  const [exportQueue, setExportQueue] = useState([]) // clip ids left to render for "Download all"
  const [zipping, setZipping] = useState(false)
  const zipParts = useRef([])
  const [view, setView] = useState(mode === 'youtube' ? 'youtube' : 'clips')
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef(null)
  const reattachInput = useRef(null)
  const saveTimer = useRef(null)
  const cloudTimer = useRef(null)
  const lib = useLibrary()
  const libRef = useRef(lib)
  libRef.current = lib
  const [params, setParams] = useSearchParams()

  useEffect(() => { listProjects().then(setProjects).catch(() => {}) }, [])

  // Opened from the Library (/shorts?project=<id>): wait for the account's
  // Library to load so a project made on another device can be found.
  const wantProject = params.get('project')
  useEffect(() => {
    if (!wantProject || project?.id === wantProject) return
    if (lib.enabled && !lib.status.ready) return
    openProject({ id: wantProject })
  }, [wantProject, lib.enabled, lib.status.ready]) // eslint-disable-line

  function closeProject() {
    setProject(null); setEditingId(null); setPlayingId(null); setExportQueue([])
    if (srcUrl) { URL.revokeObjectURL(srcUrl); setSrcUrl(null) }
    if (params.get('project')) { const next = new URLSearchParams(params); next.delete('project'); setParams(next, { replace: true }) }
  }

  // Projects saved to the account from other devices show up here too
  const localIds = new Set(projects.map(p => p.id))
  const cloudOnly = lib.items
    .filter(i => i.kind === 'short' && !localIds.has(i.id.slice(6)))
    .map(i => ({ id: i.id.slice(6), name: i.title, updatedAt: new Date(i.updated_at).getTime(), cloud: true }))
  const allProjects = [...projects, ...cloudOnly].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
  useEffect(() => () => { if (srcUrl) URL.revokeObjectURL(srcUrl) }, [srcUrl])

  function pickFile(f) {
    if (!f) return
    if (!f.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name)) { setError('Please choose a video file (MP4, MOV, WebM).'); return }
    setError(null); setFile(f)
  }

  // Opens a project from this browser or, when the account has a newer copy
  // (or this browser has none), from the Library.
  async function openProject(p) {
    setError(null)
    let full = await getProject(p.id).catch(() => null)
    const cloud = lib.items.find(i => i.id === `short:${p.id}`)
    if (cloud && (!full || new Date(cloud.updated_at).getTime() > (full.updatedAt || 0) + 1000)) {
      const data = await lib.projectData(p.id).catch(() => null)
      if (data?.id) {
        full = { ...data, sourceKey: data.sourceKey || full?.sourceKey || `src_${p.id}`, updatedAt: new Date(cloud.updated_at).getTime() }
        await saveProject(full, { keepTime: true }).catch(() => {})
        listProjects().then(setProjects).catch(() => {})
      }
    }
    if (!full) { setError('That project could not be found — it may have been deleted.'); return }
    let blob = full.sourceKey ? await getBlob(full.sourceKey).catch(() => null) : null
    // Original video saved to the account (only when source sync is on)
    if (!blob && cloud?.media_path) {
      try {
        const r = await fetch(await signedUrl(cloud.media_path))
        if (r.ok) { blob = await r.blob(); await putBlob(full.sourceKey, blob).catch(() => {}) }
      } catch {}
    }
    if (srcUrl) URL.revokeObjectURL(srcUrl)
    setSrcUrl(blob ? URL.createObjectURL(blob) : null)
    setProject(full); setEditingId(null); setPlayingId(null)
    if (params.get('project') !== full.id) { const next = new URLSearchParams(params); next.set('project', full.id); setParams(next, { replace: true }) }
  }

  // The original video isn't on this device: let the user pick it again
  async function reattach(f) {
    if (!f || !project) return
    setError(null)
    const url = URL.createObjectURL(f)
    try {
      const meta = await videoDuration(url)
      if (project.duration && Math.abs(meta.duration - project.duration) > 2) {
        URL.revokeObjectURL(url)
        setError(`That video is ${fmtTime(meta.duration)} long, but this project's original is ${fmtTime(project.duration)}. Pick the same video you made the clips from.`)
        return
      }
      const key = project.sourceKey || `src_${project.id}`
      await putBlob(key, f).catch(() => {})
      setSrcUrl(url)
      updateProject(p => ({ ...p, sourceKey: key }))
      lib.syncProject({ ...project, sourceKey: key }, { sourceBlob: f })
    } catch (e) { URL.revokeObjectURL(url); setError(e.message) }
  }

  // Accepts a project or an updater function (cards can save at the same time)
  function updateProject(next) {
    setProject(prev => {
      const value = typeof next === 'function' ? next(prev) : next
      clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => {
        // framing samples are bulky — keep only what rendering needs
        const slim = { ...value, clips: value.clips.map(c => c.framing ? { ...c, framing: { ...c.framing, samples: undefined } } : c) }
        saveProject(slim).then(() => listProjects().then(setProjects)).catch(() => {})
        // Account copy: batched further, since edits (captions, trims) come in bursts
        clearTimeout(cloudTimer.current)
        cloudTimer.current = setTimeout(() => libRef.current.syncProject({ ...slim, updatedAt: Date.now() }), 2500)
      }, 400)
      return value
    })
  }

  // One place that turns settings + instructions into clips (new videos and "Regenerate")
  async function pickClips({ segments, duration, length, count, context, instructions }) {
    if (length === 'full') return fullVideoClip({ segments, duration, context, instructions })
    const [minLen, maxLen] = LEN_RANGE[length] || LEN_RANGE.mid
    return detectMoments({ segments, duration, count, minLen, maxLen, context, instructions })
  }

  const missingNote = lines => `Couldn't find ${lines.map(l => `"${l}"`).join(', ')} in what was said. Check the wording against the Transcript tab and try again.`

  // Re-pick this project's clips with new instructions. Reuses the transcript, so it's quick.
  async function regenerate() {
    if (!project?.segments) return
    setError(null); setPlayingId(null); setEditingId(null)
    setStage({ step: 3, status: hasClaudeKey() ? 'Claude is re-picking clips with your instructions…' : 'Re-picking clips…', progress: null })
    try {
      const clips = await pickClips({
        segments: project.segments, duration: project.duration,
        length: project.clipLength || settings.length, count: project.clipCount || settings.count,
        context: project.context, instructions: refineText,
      })
      updateProject(p => ({ ...p, clips, instructions: refineText }))
      if (clips.missing?.length) setError(missingNote(clips.missing))
    } catch (e) { setError(e.message) } finally { setStage(null) }
  }

  async function run() {
    if (!file) return
    setError(null)
    const id = Math.random().toString(36).slice(2, 10)
    const url = URL.createObjectURL(file)
    try {
      setStage({ step: 1, status: document.hidden ? 'Waiting for this tab to be in front…' : 'Reading video…', progress: null })
      const meta = await videoDuration(url)
      setStage({ step: 1, status: 'Extracting audio…', progress: null })
      const audio = await decodeAudio(file, s => setStage(st => ({ ...st, status: s })))
      setStage({ step: 2, status: 'Loading speech model…', progress: null })
      const words = await transcribeAudio(audio, {
        quality: settings.quality, language: settings.language || null,
        onStatus: s => setStage(st => ({ ...st, status: s })),
        onProgress: p => setStage(st => ({ ...st, progress: p, status: `Transcribing… ${Math.round(p * 100)}%` })),
      })
      const segments = wordsToSegments(words)
      let clips = []
      if (mode !== 'youtube') {
        setStage({ step: 3, status: hasClaudeKey() ? 'Claude is scoring every moment…' : 'Scoring moments…', progress: null })
        clips = await pickClips({ segments, duration: meta.duration, length: settings.length, count: settings.count, context: settings.context, instructions: settings.instructions })
      }
      const sourceKey = `src_${id}`
      let stored = true
      try { await putBlob(sourceKey, file) } catch { stored = false }
      const p = {
        id, name: file.name.replace(/\.[^.]+$/, ''), createdAt: Date.now(), duration: meta.duration, width: meta.width, height: meta.height,
        sourceKey: stored ? sourceKey : null, words, segments, clips, context: settings.context, kind: mode,
        instructions: settings.instructions, clipLength: settings.length, clipCount: settings.count,
      }
      await saveProject(p).catch(() => {})
      lib.syncProject({ ...p, updatedAt: Date.now() }, { sourceBlob: file })
      setSrcUrl(url); setProject(p); setEditingId(null); setPlayingId(null); setFile(null)
      if (clips.missing?.length) setError(missingNote(clips.missing))
      if (mode === 'youtube') setView('youtube')
      listProjects().then(setProjects)
    } catch (e) {
      URL.revokeObjectURL(url)
      setError(e.message || String(e))
    } finally { setStage(null) }
  }

  async function addMore() {
    if (!project) return
    setStage({ step: 3, status: 'Finding more moments…', progress: null })
    try {
      const [minLen, maxLen] = LEN_RANGE[settings.length] || LEN_RANGE.mid // "Full video" has no range; look for regular clips
      const more = await detectMoments({ segments: project.segments, duration: project.duration, count: settings.count + project.clips.length, minLen, maxLen, context: project.context })
      const fresh = more.filter(m => !project.clips.some(c => Math.min(c.end, m.end) - Math.max(c.start, m.start) > 3))
      updateProject({ ...project, clips: [...project.clips, ...fresh] })
      if (!fresh.length) setError('No new non-overlapping moments found.')
    } catch (e) { setError(e.message) } finally { setStage(null) }
  }

  const editing = project?.clips.find(c => c.id === editingId)

  function downloadAll() {
    setPlayingId(null); setError(null)
    zipParts.current = []
    setExportQueue(project.clips.map(c => c.id))
  }

  // Each card renders in turn and hands back its file; after the last one,
  // everything goes out as a single ZIP.
  async function finishQueued(part) {
    if (part) zipParts.current.push(part)
    if (exportQueue.length > 1) { setExportQueue(q => q.slice(1)); return }
    setExportQueue([])
    const parts = zipParts.current; zipParts.current = []
    if (!parts.length) { setError('None of the clips could be rendered.'); return }
    if (parts.length < project.clips.length) setError(`${project.clips.length - parts.length} clip(s) couldn't be rendered and were left out of the ZIP.`)
    setZipping(true)
    try { downloadBlob(await zipFiles(parts), `${slug(project.name)}-clips.zip`) }
    catch (e) { setError(`Couldn't build the ZIP: ${e.message}`) }
    finally { setZipping(false) }
  }

  // Face-track the feed's clips in the background, one at a time, so previews
  // and exports use the smart crop. The editor tracks its own clip when open.
  const framingNext = !editingId && srcUrl && project?.clips.find(c => !c.framing)
  useEffect(() => {
    if (!framingNext || !srcUrl) return
    let cancelled = false
    const { id, start, end } = framingNext
    analyzeClipFraming(srcUrl, framingNext)
      .catch(() => ({ layout: 'center', samples: [], reason: 'Face tracking failed — centered crop' }))
      .then(framing => {
        if (cancelled) return
        updateProject(p => ({ ...p, clips: p.clips.map(c => c.id === id && c.start === start && c.end === end && !c.framing ? { ...c, framing } : c) }))
      })
    return () => { cancelled = true }
  }, [framingNext?.id, framingNext?.start, framingNext?.end, srcUrl])
  // Functional update: several cards can save at once (e.g. framing + render during Download all)
  const updateClip = c => updateProject(p => ({ ...p, clips: p.clips.map(x => x.id === c.id ? c : x) }))

  // ── Processing ──
  if (stage) {
    const steps = mode === 'youtube' ? ['Extract audio', 'Transcribe'] : ['Extract audio', 'Transcribe', 'Find viral moments']
    return (
      <Card style={{ padding: 32, maxWidth: 560, margin: '30px auto' }}>
        <h3 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.5px', marginBottom: 6 }}>Working on it</h3>
        <p style={{ fontSize: 13.5, color: 'var(--text-secondary)', marginBottom: 24 }}>Everything runs in your browser — keep this tab open.</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 24 }}>
          {steps.map((s, i) => {
            const n = i + 1, done = stage.step > n, active = stage.step === n
            return (
              <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 14, color: done || active ? 'var(--text-primary)' : 'var(--text-tertiary)', fontWeight: active ? 700 : 500 }}>
                <span style={{ width: 24, height: 24, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, background: done ? G : active ? 'var(--text-primary)' : 'var(--bg-tertiary)', color: done || active ? '#fff' : 'var(--text-tertiary)' }}>{done ? '✓' : n}</span>
                {s}
              </div>
            )
          })}
        </div>
        <Progress value={stage.progress} label={stage.status} sub={stage.progress != null ? undefined : ''} />
      </Card>
    )
  }

  // ── Project open ──
  if (project) {
    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
          <Btn kind="ghost" size="sm" onClick={closeProject}>← Projects</Btn>
          <h3 style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.3px', marginRight: 'auto' }}>{project.name}</h3>
          <Segmented size="sm" value={view} onChange={setView} options={[['clips', `Clips (${project.clips.length})`], ['youtube', 'YouTube kit'], ['transcript', 'Transcript']]} />
        </div>
        <ErrorNote onClose={() => setError(null)}>{error}</ErrorNote>
        {!srcUrl && (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '12px 14px', borderRadius: 12, marginBottom: 16, background: 'rgba(139,92,246,0.07)', border: '1px solid rgba(139,92,246,0.25)', fontSize: 13, lineHeight: 1.5 }}>
            <span style={{ flex: 1, minWidth: 220 }}>
              Opened from your Library. The original video stays on the device it was uploaded from, so clips you exported play here, but to preview, edit or export more, pick the original video again.
            </span>
            <Btn size="sm" onClick={() => reattachInput.current?.click()}>Pick original video</Btn>
            <input ref={reattachInput} type="file" accept="video/*,.mkv" style={{ display: 'none' }} onChange={e => { reattach(e.target.files?.[0]); e.target.value = '' }} />
          </div>
        )}

        {view === 'clips' && !srcUrl && (
          <div className="lavi-feed" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 18, alignItems: 'start' }}>
            {project.clips.map((c, i) => <CloudClipCard key={c.id} index={i} clip={c} project={project} />)}
            {project.clips.length === 0 && <p style={{ color: 'var(--text-secondary)' }}>No clips yet for this video.</p>}
          </div>
        )}

        {view === 'clips' && srcUrl && (
          project.clips.length === 0 ? (
            <Card style={{ padding: 30, textAlign: 'center' }}>
              <p style={{ color: 'var(--text-secondary)', marginBottom: 14 }}>No clips yet for this video.</p>
              <Btn onClick={addMore}>Find viral clips</Btn>
            </Card>
          ) : (
            editing ? (
              <div>
                <Btn kind="ghost" size="sm" onClick={() => setEditingId(null)} style={{ marginBottom: 14 }}>← All clips</Btn>
                <ClipEditor
                  key={editing.id}
                  project={project}
                  clip={editing}
                  srcUrl={srcUrl}
                  onChange={updateClip}
                  onProjectChange={updateProject}
                />
              </div>
            ) : (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
                  <span style={{ fontSize: 13, color: 'var(--text-secondary)', marginRight: 'auto' }}>
                    {project.clips.length} clips, best first · tap a clip to preview it with captions
                    {project.clips.some(c => c.offline) && <> · picked by the offline scorer — add a Claude key in <a href="/settings" style={{ color: '#8B5CF6', fontWeight: 700 }}>Settings</a> for AI picks, hooks and captions</>}
                  </span>
                  {project.segments?.length > 0 && <Btn kind={refineOpen ? 'secondary' : 'ghost'} size="sm" onClick={() => setRefineOpen(o => !o)}>✎ Refine clips</Btn>}
                  <Btn kind="ghost" size="sm" onClick={addMore}>+ Find more clips</Btn>
                  <Btn size="sm" disabled={exportQueue.length > 0 || zipping} onClick={downloadAll}>
                    {exportQueue.length ? `Rendering… ${project.clips.length - exportQueue.length + 1}/${project.clips.length}` : zipping ? 'Zipping…' : '⬇ Download all'}
                  </Btn>
                </div>
                {refineOpen && (
                  <Card style={{ padding: 16, marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <InstructionsField value={refineText} onChange={setRefineText} rows={3} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <Btn size="sm" disabled={!refineText.trim() || exportQueue.length > 0} onClick={regenerate}>Regenerate clips</Btn>
                      <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Replaces the clips below. Uses the transcript you already have, so it's quick. Downloads you've made are kept.</span>
                    </div>
                  </Card>
                )}
                <div className="lavi-feed" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 18, alignItems: 'start' }}>
                  {project.clips.map((c, i) => (
                    <ClipCard
                      key={c.id}
                      index={i}
                      clip={c}
                      project={project}
                      srcUrl={srcUrl}
                      playing={playingId === c.id}
                      onPlayingChange={on => setPlayingId(on ? c.id : id => (id === c.id ? null : id))}
                      onChange={updateClip}
                      onEdit={() => setEditingId(c.id)}
                      queued={exportQueue[0] === c.id}
                      onQueueDone={finishQueued}
                    />
                  ))}
                </div>
              </div>
            )
          )
        )}

        {view === 'youtube' && !srcUrl && <p style={{ color: 'var(--text-secondary)', fontSize: 14 }}>Pick the original video above to open the YouTube kit on this device.</p>}
        {view === 'youtube' && srcUrl && <YouTubeKit project={project} srcUrl={srcUrl} onChange={updateProject} />}

        {view === 'transcript' && (
          <Card style={{ padding: 22, maxHeight: '70vh', overflow: 'auto' }}>
            {project.segments.length === 0 && <p style={{ color: 'var(--text-secondary)' }}>No speech was detected in this video.</p>}
            {project.segments.map((s, i) => (
              <p key={i} style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 8 }}>
                <span style={{ fontSize: 12, color: '#8B5CF6', fontWeight: 700, marginRight: 10, fontVariantNumeric: 'tabular-nums' }}>{fmtTime(s.start)}</span>{s.text}
              </p>
            ))}
          </Card>
        )}
      </div>
    )
  }

  // ── New project ──
  return (
    <div style={{ display: 'grid', gap: 22 }}>
      <ErrorNote onClose={() => setError(null)}>{error}</ErrorNote>
      <div className="lavi-new" style={{ display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: 22, alignItems: 'stretch' }}>
        <div
          onClick={() => fileInput.current?.click()}
          onDragOver={e => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files?.[0]) }}
          style={{
            borderRadius: 22, border: `2px dashed ${dragging ? '#8B5CF6' : 'var(--border)'}`, background: dragging ? 'rgba(139,92,246,0.06)' : 'var(--surface)',
            minHeight: 300, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, cursor: 'pointer', padding: 30, textAlign: 'center',
            transition: 'all 0.15s',
          }}>
          <div style={{ width: 64, height: 64, borderRadius: 18, background: G, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 8px 30px rgba(139,92,246,0.35)' }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>
          </div>
          {file ? (
            <>
              <div style={{ fontSize: 17, fontWeight: 800 }}>{file.name}</div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{(file.size / 1e6).toFixed(0)} MB · click to change</div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 19, fontWeight: 800, letterSpacing: '-0.3px' }}>{mode === 'youtube' ? 'Drop your long-form video' : 'Drop a podcast, webinar, stream or vlog'}</div>
              <div style={{ fontSize: 13.5, color: 'var(--text-secondary)', maxWidth: 360, lineHeight: 1.5 }}>MP4, MOV or WebM at full resolution. Your video stays on your computer — nothing is uploaded to find clips.</div>
            </>
          )}
          <input ref={fileInput} type="file" accept="video/*,.mkv" style={{ display: 'none' }} onChange={e => { pickFile(e.target.files?.[0]); e.target.value = '' }} />
        </div>

        <Card style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
          {mode !== 'youtube' && (
            <>
              <div>
                <Label>Clip length</Label>
                <Segmented value={settings.length} onChange={v => setSettings(s => ({ ...s, length: v }))} options={LENGTHS} />
                {settings.length === 'full' && (
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 8, lineHeight: 1.5 }}>
                    Keeps your whole video as one short, with captions, hook and smart framing. Best for TikToks and Reels you've already filmed.
                  </div>
                )}
              </div>
              {settings.length !== 'full' && (
                <div>
                  <Label hint={`up to ${settings.count}`}>Number of clips</Label>
                  <input type="range" min={1} max={15} value={settings.count} onChange={e => setSettings(s => ({ ...s, count: Number(e.target.value) }))} style={{ width: '100%' }} />
                </div>
              )}
            </>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <Label>Transcription</Label>
              <select value={settings.quality} onChange={e => setSettings(s => ({ ...s, quality: e.target.value }))} style={{ ...inputStyle, padding: '9px 11px' }}>
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="accurate">Most accurate</option>
              </select>
            </div>
            <div>
              <Label>Language</Label>
              <select value={settings.language} onChange={e => setSettings(s => ({ ...s, language: e.target.value }))} style={{ ...inputStyle, padding: '9px 11px' }}>
                {LANGS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
              </select>
            </div>
          </div>
          <div>
            <Label hint="optional">What's this channel about?</Label>
            <input value={settings.context} onChange={e => setSettings(s => ({ ...s, context: e.target.value }))} placeholder="e.g. skincare brand talking to women 25–40" style={inputStyle} />
          </div>
          {mode !== 'youtube' && <InstructionsField value={settings.instructions} onChange={v => setSettings(s => ({ ...s, instructions: v }))} />}
          {!hasClaudeKey() && (
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5, padding: '10px 12px', borderRadius: 10, background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)' }}>
              Add a Claude key in <a href="/settings" style={{ color: '#D97706', fontWeight: 700 }}>Settings</a> for AI-picked viral moments, hooks and captions. Without it, a simpler offline scorer is used.
            </div>
          )}
          <Btn size="lg" disabled={!file} onClick={run} style={{ marginTop: 'auto' }}>{mode === 'youtube' ? 'Build YouTube kit' : 'Find viral clips'}</Btn>
        </Card>
      </div>

      {allProjects.length > 0 && (
        <div>
          <Label>Recent projects</Label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 12 }}>
            {allProjects.map(p => (
              <Card key={p.id} style={{ padding: 14, display: 'flex', alignItems: 'center', gap: 10 }}>
                <button onClick={() => openProject(p)} style={{ flex: 1, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-primary)', fontFamily: 'inherit', minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 3 }}>{p.cloud ? 'In your Library' : `${fmtTime(p.duration)} · ${p.clips?.length || 0} clips`} · {new Date(p.updatedAt || p.createdAt).toLocaleDateString()}</div>
                </button>
                <button title="Delete project" onClick={async () => {
                  if (!confirm(lib.enabled ? `Delete "${p.name}" from this browser and your Library?` : `Delete "${p.name}"?`)) return
                  if (lib.enabled) await lib.remove(`short:${p.id}`)
                  else await deleteProject(p)
                  setProjects(await listProjects())
                }} style={{ background: 'none', border: 'none', color: 'var(--text-tertiary)', cursor: 'pointer', fontSize: 16 }}>×</button>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
