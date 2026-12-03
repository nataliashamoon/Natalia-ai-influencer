// Small frames for the timeline filmstrip. One hidden <video> per source works
// through a queue (seeking is sequential), and results are cached by time.

const cache = new Map()   // `${url}@${t}` → dataURL
const players = new Map() // url → { video, queue: Promise }

function player(url) {
  let p = players.get(url)
  if (!p) {
    const video = document.createElement('video')
    video.muted = true; video.preload = 'auto'; video.src = url
    const ready = new Promise(res => { video.onloadedmetadata = res; video.onerror = res })
    p = { video, queue: ready }
    players.set(url, p)
  }
  return p
}

export function frameAt(url, t, height = 96) {
  const key = `${url}@${t.toFixed(2)}`
  if (cache.has(key)) return Promise.resolve(cache.get(key))
  const p = player(url)
  const job = p.queue.then(() => new Promise(resolve => {
    const v = p.video
    if (!v.videoWidth) return resolve(null)
    const done = () => {
      v.removeEventListener('seeked', done)
      try {
        const c = document.createElement('canvas')
        c.height = height; c.width = Math.round(height * v.videoWidth / v.videoHeight)
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
        const url = c.toDataURL('image/jpeg', 0.6)
        cache.set(key, url); resolve(url)
      } catch { resolve(null) }
    }
    v.addEventListener('seeked', done)
    v.currentTime = Math.max(0, Math.min(t, (v.duration || t) - 0.05))
    setTimeout(done, 2500)
  }))
  p.queue = job.catch(() => null)
  return job
}

// Drop the hidden players for videos no longer on screen
export function releaseThumbs(urls) {
  for (const u of urls) {
    const p = players.get(u)
    if (p) { p.video.removeAttribute('src'); p.video.load(); players.delete(u) }
  }
}
