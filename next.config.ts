import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  async rewrites() {
    // /vibes and /photos are one static page (public/vibes/index.html) with its own animation engine
    // feed.shubham.lol (and shubham-feed.vercel.app) is its own site: the feed page at its root (and nowhere on the main site)
    return {
      beforeFiles: [{ source: '/', has: [{ type: 'host', value: '(?:feed\\.shubham\\.lol|shubham-feed\\.vercel\\.app)' }], destination: '/feed' }],
      afterFiles: [
        { source: '/vibes', destination: '/vibes/index.html' },
        { source: '/photos', destination: '/vibes/index.html' },
      ],
      fallback: [],
    }
  },
  async redirects() {
    // /projects moved into /work as a tab; keep old links working
    return [
      // a narrated essay's old permalink → its own page
      { source: '/links', has: [{ type: 'query', key: 'play', value: '(?<play>[0-9a-f]{16})' }], destination: '/l/:play', permanent: true },
      { source: '/projects', destination: '/work#projects', permanent: false },
      { source: '/feed', missing: [{ type: 'host', value: '(?:feed\\.shubham\\.lol|shubham-feed\\.vercel\\.app)' }], destination: '/', permanent: false },
    ]
  },
}

export default nextConfig
