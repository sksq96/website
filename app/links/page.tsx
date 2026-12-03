import type { Metadata } from 'next'
import { unstable_cache } from 'next/cache'
import { PageHeading } from 'app/components/page-heading'
import LinksClient from './links-client'
import Curated from './curated'
import Tabs from '../components/tabs'
import { CenteredContent } from '../components/sidebar'
import { baseUrl } from '../sitemap'

export const revalidate = 3600

const ogUrl = `${baseUrl.replace(/\/$/, '')}/og?${new URLSearchParams({
  kicker: 'SHUBHAM.LOL · LINKS',
  title: 'links & audio',
  sub: 'read-along essays · narrated on the site',
  excerpt: "Essays I've read, saved, and turned into narrated read-along audio.",
})}`
const title = 'links & audio — shubham'
const description = "Essays I've read, saved, and turned into narrated read-along audio."
// a narrated essay's share preview lives on its own page, app/l/[slug]
export const metadata: Metadata = {
  title: 'links',
  description,
  openGraph: { title, description, url: `${baseUrl.replace(/\/$/, '')}/links`, siteName: 'shubham.lol', type: 'website', images: [{ url: ogUrl, width: 1200, height: 630, alt: title }] },
  twitter: { card: 'summary_large_image', title, description, images: [ogUrl] },
}

// same rule as /api/links: every saved link with an http url. Cached for an hour (refreshed in the background):
// walking every link in Convex on a render made cold loads take seconds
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
