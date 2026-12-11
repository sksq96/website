import { createHash } from 'node:crypto'
import { ListenButton } from './listen'
import { baseUrl } from '../sitemap'

// "for you": ten narrated essays a day. Each morning `node listen.mjs foryou` (cron on the box) has Claude read what
// he said that day and writes the ten ids, each with a short why kept to ideas (nothing private), to Blob for-you/picks.json; the transcript never leaves the box.
// Without a fresh file: a few fresh saves plus older ones closest (Convex vector search) to what he saved in the last
// ten days, seeded by the Pacific date so the hourly rebuild keeps the day's mix.
type L = { title: string; url: string; date: string; why?: string; because?: string }
const root = baseUrl.replace(/\/$/, '')
const idOf = (u: string) => createHash('sha1').update(u).digest('hex').slice(0, 16)
const get = (u: string) => fetch(u, { next: { revalidate: 3600 } }).then((r) => r.json())
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } }
const when = (d: string) => new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })

async function picks() {
  const [{ links }, ready]: [{ links: L[] }, Record<string, string>] = await Promise.all([get(`${root}/api/links?all=1`), get(`${root}/api/listen`)])
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
  const ago = (n: number) => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10)
  let seed = [...today].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
  const mix = <T,>(a: T[]) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { seed = (seed * 1664525 + 1013904223) >>> 0; const j = Math.floor((seed / 2 ** 32) * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
  const eps = new Map(links.filter((l) => ready[idOf(l.url)]).map((l) => [idOf(l.url), l]))
  const day: { date?: string; picks?: { id: string; why: string }[] } = await get('https://4bftvqgl7hgk7ca8.public.blob.vercel-storage.com/for-you/picks.json').catch(() => ({}))
  const mine = (day.date || '') >= ago(1) ? (day.picks || []).flatMap((p) => eps.has(p.id) ? [{ ...eps.get(p.id)!, because: p.why }] : []) : []
  if (mine.length >= 5) return { today, fresh: mine.filter((e) => e.date.slice(0, 10) >= ago(14)), old: mine.filter((e) => e.date.slice(0, 10) < ago(14)) as L[] }
  const asks = mix(links.filter((l) => l.date.slice(0, 10) >= ago(10) && l.date.slice(0, 10) < today && !/^(http|Post by)/.test(l.title))).slice(0, 6)
  const score = new Map<string, { s: number; best: number; why: string }>()
  await Promise.all(asks.map(async (a) => {
    const r = await (await fetch('https://pleasant-bobcat-119.convex.cloud/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: 'links:search', args: { query: a.title, limit: 60 } }), next: { revalidate: 3600 } })).json()
    for (const x of r.value || []) {
      const id = idOf(x.link), e = eps.get(id)
      if (!e || e.date.slice(0, 10) >= ago(30)) continue
      const s = score.get(id) || { s: 0, best: 0, why: '' }
      s.s += x._score; if (x._score > s.best) Object.assign(s, { best: x._score, why: a.title })
      score.set(id, s)
    }
  }))
  const old = mix([...score].sort((a, b) => b[1].s - a[1].s).slice(0, 30)).slice(0, 7).map(([id, s]) => ({ ...eps.get(id)!, why: s.why }))
  const fresh = mix([...eps.values()].filter((e) => e.date.slice(0, 10) >= ago(14))).slice(0, 10 - old.length)
  return { today, fresh, old }
}

const Row = ({ l, note }: { l: L; note: string }) => (
  <div className="py-[18px] flex gap-3 items-start">
    <div className="min-w-0 flex-1">
      <a href={l.url} target="_blank" rel="noopener noreferrer" className="text-[17px] leading-snug underline decoration-neutral-400 dark:decoration-neutral-600 hover:decoration-current line-clamp-2 break-words">{l.title}</a>
      <div className="text-[15px] text-neutral-500 leading-snug truncate">{note} · {host(l.url)}</div>
      {l.because && <p className="mt-1 text-[15px] leading-snug text-neutral-500">{l.because}</p>}
    </div>
    <ListenButton url={l.url} title={l.title} />
  </div>
)

export default async function ForYou() {
  const p = await picks().catch(() => null)
  if (!p) return <p className="text-neutral-500">Couldn&rsquo;t load today&rsquo;s picks. Try again in a bit.</p>
  const day = new Date(p.today + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })
  return (
    <div>
      <p className="text-[15px] text-neutral-500 mb-2">{day} · ten to read or listen to, new every morning</p>
      {p.fresh.length > 0 && <h2 className="mt-6 text-[15px] font-bold">new</h2>}
      {p.fresh.map((l) => <Row key={l.url} l={l} note={`saved ${when(l.date)}`} />)}
      {p.old.length > 0 && <h2 className="mt-6 text-[15px] font-bold">from the archive</h2>}
      {p.old.map((l) => <Row key={l.url} l={l} note={l.why ? `${when(l.date)} · like “${l.why.length > 48 ? l.why.slice(0, 46) + '…' : l.why}”` : when(l.date)} />)}
    </div>
  )
}
