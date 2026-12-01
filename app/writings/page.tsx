import { PageHeading } from 'app/components/page-heading'
import { BlogPosts } from 'app/components/posts'
import { CenteredContent } from 'app/components/sidebar'

export const metadata = {
  title: 'writings — shubham',
  description: 'Notes and essays by Shubham Chandel.',
  alternates: { canonical: '/writings' },
  openGraph: {
    title: 'writings — shubham',
    description: 'Notes and essays by Shubham Chandel.',
    url: 'https://shubham.lol/writings',
    images: [{ url: '/og?kicker=SHUBHAM.LOL&title=writings&sub=notes+and+essays', width: 1200, height: 630 }],
  },
  twitter: { card: 'summary_large_image' as const, images: ['/og?kicker=SHUBHAM.LOL&title=writings&sub=notes+and+essays'] },
}

export default function Page() {
  return (
    <CenteredContent>
      <PageHeading>writings</PageHeading>
      <section>
        <BlogPosts />
      </section>
    </CenteredContent>
  )
}
