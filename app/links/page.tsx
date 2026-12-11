import type { Metadata } from 'next'
import { PageHeading } from 'app/components/page-heading'
import LinksClient from './links-client'
import Curated from './curated'
import ForYou from './for-you'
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

// the list's own count (repeat saves shown once), read from the edge-cached /api/links; the page is static, an hour
const countLinks = async () => {
  try { return ((await (await fetch(`${baseUrl.replace(/\/$/, '')}/api/links?all=1`, { next: { revalidate: 3600 } })).json()).links as unknown[]).length } catch { return null }
}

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
            { id: 'for-you', label: 'for you', panel: <ForYou /> },
            { id: 'minds', panel: <Curated /> },
          ]}
        />
      </section>
    </CenteredContent>
  )
}
