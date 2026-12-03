import type { Metadata } from 'next'
import { list } from '@vercel/blob'
import { unstable_cache } from 'next/cache'
import { PageHeading } from 'app/components/page-heading'
import LinksClient from './links-client'
import Curated from './curated'
import Tabs from '../components/tabs'
import { CenteredContent } from '../components/sidebar'
import { baseUrl } from '../sitemap'

export const revalidate = 3600

type EpMeta = {
  title?: string
  author?: string
  url?: string
  duration?: number
  sections?: { tldr?: string }[]
  paras?: { text?: string }[]
}

async function episodeMeta(id: string): Promise<EpMeta | null> {
  if (!/^[0-9a-f]{16}$/.test(id)) return null
  try {
    const { blobs } = await list({ prefix: `listen/${id}-`, limit: 20 })
    const jsons = blobs.filter((b) => b.pathname.endsWith('.json')).sort((a, b) => +new Date(b.uploadedAt) - +new Date(a.uploadedAt))
    if (!jsons.length) return null
    const r = await fetch(jsons[0].url, { next: { revalidate: 3600 } })
    return r.ok ? ((await r.json()) as EpMeta) : null
  } catch {
    return null
  }
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ play?: string }> }): Promise<Metadata> {
  const { play } = await searchParams
  const ep = play ? await episodeMeta(play) : null

  const root = baseUrl.replace(/\/$/, '')

  if (ep?.title && play) {
    const mins = ep.duration ? String(Math.max(1, Math.round(ep.duration / 60))) : ''
    let host = ''
    try { host = ep.url ? new URL(ep.url).hostname.replace(/^www\./, '') : '' } catch {}
    const sub = [ep.author, host].filter(Boolean).join(' · ')
    const rawExcerpt = ep.sections?.[0]?.tldr || ep.paras?.find((p) => p.text && !p.text.startsWith('![') && !p.text.startsWith('#'))?.text || ''
    const excerpt = rawExcerpt.length > 165 ? rawExcerpt.slice(0, 162).replace(/\s+\S*$/, '') + '…' : rawExcerpt
    const q = new URLSearchParams({ kicker: 'SHUBHAM.LOL · LISTEN', title: ep.title, ...(sub && { sub }), ...(excerpt && { excerpt }), ...(mins && { mins }) })
    const ogUrl = `${root}/og?${q.toString()}`
    const desc = [mins && `${mins} min listen`, sub, excerpt].filter(Boolean).join(' — ')
    return {
      title: ep.title,
      description: desc,
      openGraph: {
        title: ep.title,
        description: desc,
        url: `${root}/links?play=${play}`,
        siteName: 'shubham.lol',
        type: 'article',
        images: [{ url: ogUrl, width: 1200, height: 630, alt: ep.title }],
      },
      twitter: { card: 'summary_large_image', title: ep.title, description: desc, images: [ogUrl] },
    }
  }

  const q = new URLSearchParams({
    kicker: 'SHUBHAM.LOL · LINKS',
    title: 'links & audio',
    sub: 'read-along essays · narrated on the site',
    excerpt: "Essays I've read, saved, and turned into narrated read-along audio.",
  })
  const ogUrl = `${root}/og?${q.toString()}`
  const title = 'links & audio — shubham'
  const description = "Essays I've read, saved, and turned into narrated read-along audio."
  return {
    title: 'links',
    description,
    openGraph: {
      title,
      description,
      url: `${root}/links`,
      siteName: 'shubham.lol',
      type: 'website',
      images: [{ url: ogUrl, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [ogUrl] },
  }
}

// same rule as /api/links: every saved link with an http url. Cached for an hour (refreshed in the background): the
// page renders per request (for ?play previews), and walking every link in Convex first made cold loads take seconds
const countLinks = unstable_cache(async () => {
  try {
    let n = 0, cursor: string | null = null
    do {
      const r = await fetch('https://pleasant-bobcat-119.convex.cloud/api/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'links:list', args: cursor ? { limit: 500, cursor } : { limit: 500 } }),
      })
      const v = (await r.json()).value
      n += v.links.filter((l: { link?: string }) => l.link?.startsWith('http')).length
      cursor = v.done ? null : v.cursor
    } while (cursor)
    return n
  } catch {
    return null
  }
}, ['links-count'], { revalidate: 3600 })

export default async function Page() {
  const n = await countLinks()
  return (
    <CenteredContent>
      <PageHeading count={n ? `${n.toLocaleString('en-US')} links` : undefined}>links</PageHeading>
      <section>
        <p className="mb-8 text-[18px] leading-[1.5]">
          Things I&rsquo;ve read, saved, and thought about. Search all of them.
        </p>
        <Tabs
          tabs={[
            { id: 'all', panel: <LinksClient /> },
            { id: 'curated', panel: <Curated /> },
          ]}
        />
      </section>
    </CenteredContent>
  )
}
