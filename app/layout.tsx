import 'katex/dist/katex.min.css'
import './global.css'
import type { Metadata, Viewport } from 'next'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { baseUrl } from './sitemap'
import Header from './components/header'
import { ListenBar } from './links/listen'
import PostHog from './components/analytics'

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  title: 'shubham',
  description: 'shubham chandel. llm researcher, accidental quant, deliberate founder. building hue at strange intelligence.',
  openGraph: {
    title: 'shubham',
    description: 'shubham chandel. llm researcher, accidental quant, deliberate founder. building hue at strange intelligence.',
    url: baseUrl,
    siteName: 'shubham',
    locale: 'en_US',
    type: 'website',
    // link previews that support it loop the homepage flipping light → dark from the theme dot; the rest show the still
    images: [{ url: '/og.jpg', width: 1200, height: 630 }],
    videos: [{ url: new URL('/og.mp4', baseUrl).href, width: 1200, height: 630, type: 'video/mp4' }],
  },
  twitter: { card: 'summary_large_image' },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
}

// phone browser chrome matches the page ground
export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fff' },
    { media: '(prefers-color-scheme: dark)', color: '#171717' },
  ],
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Alegreya:ital,wght@0,400..900;1,400..900&family=Courier+Prime&display=swap" />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if(localStorage.theme==='dark')document.documentElement.classList.add('dark')}catch(e){}`,
          }}
        />
      </head>
      <body className="antialiased">
        <Header />
        <main className="p-5 pt-2 md:p-6 md:pt-3 pb-20">
          {children}
        </main>
        <ListenBar />
        <PostHog />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  )
}
