import { Card, Btn, CopyBtn, ScoreBadge, downloadUrl, slug } from './ui'
import { DUB_LANGUAGES } from '../../utils/shorts/hf'
import { clipCaption } from './useClipActions'
import { useLibrary, useLibraryUrl } from '../../context/library'

// A clip from a project opened on a device that doesn't have the original
// video: plays the export saved to the account, if there is one.
export default function CloudClipCard({ index, clip, project }) {
  const lib = useLibrary()
  const id = `clip:${project.id}:${clip.id}`
  const item = lib.items.find(i => i.id === id)
  const exported = item?.media_path && item.sig === clip.renderKey ? item : null
  const url = useLibraryUrl(exported ? id : null, null)
  const poster = useLibraryUrl(exported ? id : null, null, 'poster_path')

  return (
    <Card style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.8px', color: 'var(--text-tertiary)' }}>CLIP {index + 1}</span>
        <ScoreBadge score={clip.score} />
      </div>
      {url ? (
        <video src={url} poster={poster || undefined} controls playsInline preload="metadata" style={{ width: '100%', aspectRatio: '9/16', objectFit: 'cover', borderRadius: 12, background: '#000' }} />
      ) : (
        <div style={{ width: '100%', aspectRatio: '9/16', borderRadius: 12, background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 20, fontSize: 12.5, color: 'var(--text-tertiary)', lineHeight: 1.5 }}>
          {clip.renderKey ? 'Still uploading from the device that exported it' : 'Not exported yet — pick the original video to render it'}
        </div>
      )}
      <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.3px', lineHeight: 1.3 }}>{clip.title}</div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <CopyBtn text={clipCaption(clip)} label="Copy caption" kind="ghost" />
        {url && <Btn size="sm" kind="secondary" onClick={() => downloadUrl(url, `${slug(clip.title)}.mp4`)}>⬇ Download</Btn>}
        {Object.entries(clip.dubs || {}).map(([k, d]) => (
          <Btn key={k} size="sm" kind="ghost" onClick={async () => downloadUrl(await lib.resolveUrl(`dub:${project.id}:${clip.id}:${k}`, d.url), `${slug(clip.title)}-${k}.mp4`)}>
            ⬇ {DUB_LANGUAGES.find(l => l[0] === k)?.[1] || k}
          </Btn>
        ))}
      </div>
    </Card>
  )
}
