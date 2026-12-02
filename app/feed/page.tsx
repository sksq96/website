import Feed from '../links/feed'

export const metadata = { title: 'feed', robots: { index: false, follow: false } }

// served at feed.shubham.lol (see next.config): just the timeline, without the site's header
export default function Page() {
  return (
    <div className="max-w-[36rem] mx-auto">
      <style>{'body > header { display: none }'}</style>
      <Feed />
    </div>
  )
}
