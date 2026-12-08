import type { Metadata } from 'next'
import { notFound, permanentRedirect } from 'next/navigation'
import { list } from '@vercel/blob'
import { unstable_cache } from 'next/cache'
import { baseUrl } from '../../sitemap'

const day = (d: string) => new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

// a narrated essay's own page: shubham.lol/l/<first words of its title>. The read-along (ListenBar, in the layout)
// opens over it from data-play. /l/<16-hex id> and the old /links?play=<id> land here and redirect to the words.
type Ep = { title: string; author?: string; card?: { name?: string; date?: string }; url: string; duration?: number; sections?: { tldr?: string }[]; paras?: { text?: string }[] }

// same as slugOf in app/links/listen.tsx
const slugOf = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 7).join('-').slice(0, 60).replace(/-+$/, '')

// the newest json of each narrated link
async function latest() {
  const m = new Map<string, { url: string; at: Date }>()
  let cursor: string | undefined
  do {
    const r = await list({ prefix: 'listen/', cursor, limit: 1000 })
    for (const b of r.blobs) {
      const id = b.pathname.slice(7, 23)
      if (b.pathname.endsWith('.json') && !(m.get(id)?.at! > b.uploadedAt)) m.set(id, { url: b.url, at: b.uploadedAt })
    }
    cursor = r.hasMore ? r.cursor : undefined
  } while (cursor)
  return m
}

// slug → id and id → episode, rebuilt every 5 minutes (a brand-new essay resolves by its id until then)
const index = unstable_cache(async () => {
  const eps = await Promise.all([...(await latest())].map(([id, b]) => fetch(b.url).then((r) => r.json()).then((e: Ep) => [id, e] as const).catch(() => null)))
  const byId: Record<string, Ep> = {}, bySlug: Record<string, string> = {}
  // only what the page's header and share card use: the whole episodes are over the cache's 2 MB, and an uncached index
  // (every episode's json fetched again) made each visit take seconds
  for (const x of eps) if (x?.[1].title) {
    const { title, author, card, url, duration, sections, paras } = x[1]
    byId[x[0]] = { title, author, card: card && { name: card.name, date: card.date }, url, duration, sections: sections?.slice(0, 1).map((s) => ({ tldr: s.tldr })), paras: paras?.filter((p) => p.text && !p.text.startsWith('![') && !p.text.startsWith('#')).slice(0, 1).map((p) => ({ text: p.text })) }
    bySlug[slugOf(title)] = x[0]
  }
  return { byId, bySlug }
}, ['listen-index'], { revalidate: 300 })

// each page is built on its first visit and then served from the CDN (rebuilt in the background at most every 5 minutes)
export const revalidate = 300
export const generateStaticParams = async () => []

async function find(slug: string) {
  const { byId, bySlug } = await index()
  const id = bySlug[slug] || slug
  if (byId[id]) return { id, ep: byId[id] }
  if (!/^[0-9a-f]{16}$/.test(slug)) return null
  const b = (await list({ prefix: `listen/${slug}-`, limit: 50 })).blobs.filter((b) => b.pathname.endsWith('.json')).sort((a, b) => +b.uploadedAt - +a.uploadedAt)[0]
  return b ? { id, ep: (await (await fetch(b.url)).json()) as Ep } : null
}

const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } }

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const f = await find((await params).slug)
  if (!f) return {}
  const { ep } = f, s = slugOf(ep.title) || f.id
  const root = baseUrl.replace(/\/$/, '')
  const mins = ep.duration ? String(Math.max(1, Math.round(ep.duration / 60))) : ''
  const sub = [ep.author || ep.card?.name, ep.card?.date && day(ep.card.date), host(ep.url)].filter(Boolean).join(' · ')
  const raw = ep.sections?.[0]?.tldr || ep.paras?.find((p) => p.text && !p.text.startsWith('![') && !p.text.startsWith('#'))?.text || ''
  const excerpt = raw.length > 165 ? raw.slice(0, 162).replace(/\s+\S*$/, '') + '…' : raw
  const og = `${root}/og?${new URLSearchParams({ kicker: 'SHUBHAM.LOL · LISTEN', title: ep.title, ...(sub && { sub }), ...(mins && { mins }) })}`
  const description = [mins && `${mins} min listen`, sub, excerpt].filter(Boolean).join(' — ')
  return {
    title: ep.title,
    description,
    alternates: { canonical: `${root}/l/${s}` },
    openGraph: { title: ep.title, description, url: `${root}/l/${s}`, siteName: 'shubham.lol', type: 'article', images: [{ url: og, width: 1200, height: 630, alt: ep.title }] },
    twitter: { card: 'summary_large_image', title: ep.title, description, images: [og] },
  }
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const f = await find(slug)
  if (!f) notFound()
  const s = slugOf(f.ep.title)
  if (s && s !== slug && (await index()).bySlug[s] === f.id) permanentRedirect(`/l/${s}`)
  return (
    <section data-play={f.id} className="max-w-[40rem] mx-auto">
      <h1 className={`text-center italic font-extrabold ${f.ep.title.length > 60 ? 'text-[clamp(28px,4vw,44px)] leading-[1.1]' : 'text-[clamp(40px,7vw,96px)] leading-[.9]'} [overflow-wrap:anywhere] tracking-[-.03em] text-balance`}>{f.ep.title}</h1>
      <p className="text-center text-[14px] text-neutral-500 mt-3 mb-10">
        {(f.ep.author || f.ep.card?.name) && <>by {f.ep.author || f.ep.card?.name} · </>}{f.ep.card?.date && <>{day(f.ep.card.date)} · </>}<a href={f.ep.url} className="underline">{host(f.ep.url)}</a> · <a href="/links" className="underline">all links</a>
      </p>
      {f.ep.sections?.[0]?.tldr && <p className="text-[18px] leading-[1.5]">{f.ep.sections[0].tldr}</p>}
    </section>
  )
}
