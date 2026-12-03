import { rateLimit, clientIp } from '../lib/rateLimit.js'

// Called once a day by a Vercel cron (vercel.json). Supabase pauses free
// projects after a week with no database activity, which takes sign-in down;
// one tiny read keeps it awake. Uses the public anon key, so it reads nothing
// that row-level security doesn't already allow.
export default async function handler(req, res) {
  const rl = rateLimit(clientIp(req.headers))
  if (!rl.ok) return res.status(429).json({ error: 'Too many requests' })

  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) return res.status(200).json({ ok: false, skipped: 'Supabase not configured' })

  try {
    const r = await fetch(`${url}/rest/v1/influencers?select=id&limit=1`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok, status: r.status })
  } catch (e) {
    return res.status(502).json({ ok: false, error: 'Supabase unreachable' })
  }
}
