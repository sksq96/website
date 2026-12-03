'use client'
import { ListenButton } from './listen'

import { useEffect, useMemo, useRef, useState } from 'react'

type Link = {
  title: string
  url: string
  date: string
  description?: string
  written?: string // when it was written: YYYY, YYYY-MM or YYYY-MM-DD
  saved?: string // set in the by-written view, where date is the written date
}

function formatDate(raw: string) {
  if (!raw) return ''
  try {
    const d = new Date(raw)
    if (isNaN(d.getTime())) return ''
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
    return `${months[d.getMonth()]} ${d.getDate()}`
  } catch {
    return ''
  }
}

// a written date at the precision we know it: "2019", "Jun 2024", "Jun 3, 2024"
function writtenLabel(w: string) {
  const [y, m, d] = w.split('-')
  const mon = m ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m - 1] : ''
  return [mon && (d ? `${mon} ${+d},` : mon), y].filter(Boolean).join(' ')
}

const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']

function monthLabel(raw: string) {
  if (!raw) return ''
  const d = new Date(raw)
  if (isNaN(d.getTime())) return ''
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

// ISO week (Monday start), so each month splits into weeks: "week 48"
function weekLabel(raw: string) {
  const d = new Date(raw)
  if (!raw || isNaN(d.getTime())) return ''
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7))
  return `week ${Math.ceil(((+t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7)}`
}

function shortenUrl(url: string) {
  try {
    const u = new URL(url)
    const path = u.pathname.length > 30 ? u.pathname.slice(0, 30) + '...' : u.pathname
    return u.hostname + path
  } catch {
    return url
  }
}

// same quiet style as the curated tab: plain title, one gray line under it, no rules between rows
function LinkItem({ link, showDesc }: { link: Link; showDesc: boolean }) {
  // saved and written dates both show when they're more than a month apart; in the by-written view, written leads
  const date = link.saved ? writtenLabel(link.date) : formatDate(link.date)
  const other = link.saved ? `saved ${formatDate(link.saved)} ${new Date(link.saved).getFullYear()}`
    : link.written && Math.abs(+new Date(link.date) - +new Date(link.written)) > 31 * 864e5 ? `written ${writtenLabel(link.written)}` : ''
  const bare = link.title.startsWith('http')
  // a post on X is saved as "Post by @who on X": show its words, and who wrote it where the site goes
  const xp = link.title.match(/^Post by @(\w+) on X$/), post = xp && link.description
  const host = xp ? `@${xp[1]} on X` : shortenUrl(link.url).split('/')[0]
  const title = post || (bare ? shortenUrl(link.title) : link.title)
  return (
    <div className="link-row py-[18px] flex gap-3 items-start">
      <div className="min-w-0 flex-1">
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className={`text-[17px] leading-snug underline decoration-neutral-400 dark:decoration-neutral-600 hover:decoration-current ${bare ? 'block truncate' : post ? 'line-clamp-3 break-words' : 'line-clamp-2 break-words'}`}
        >
          {title}
        </a>
        {showDesc && link.description && !post && (
          <div className="text-[15px] text-neutral-500 leading-snug line-clamp-1 break-words">{link.description.slice(0, 200)}</div>
        )}
        <div className="text-[15px] text-neutral-500 leading-snug truncate">
          {date && `${date} · `}{other && `${other} · `}{host}
        </div>
      </div>
      <ListenButton url={link.url} title={title} />
    </div>
  )
}

export default function LinksClient() {
  const [allLinks, setAllLinks] = useState<Link[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [shuffled, setShuffled] = useState(false)
  // by date written: the ideas' own timeline (links with a known written date, newest first, grouped by year)
  const [byWritten, setByWritten] = useState(false)
  // draw the rows near the screen, and more as you scroll: thousands of rows at once is what made the page slow
  const [shown, setShown] = useState(120)
  const more = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setShown((n) => n + 300), { rootMargin: '1500px' })
    if (more.current) io.observe(more.current)
    return () => io.disconnect()
  }, [!query.trim()]) // the list (and its end marker) comes back after a search

  const shuffle = () => {
    setAllLinks(prev => {
      const a = [...prev]
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
      }
      return a
    })
    setShuffled(true)
  }

  const unshuffle = () => {
    const t = (l: Link) => { const n = new Date(l.date).getTime(); return isNaN(n) ? 0 : n }
    setAllLinks(prev => [...prev].sort((a, b) => t(b) - t(a)))
    setShuffled(false)
  }

  // pull every page up front so search covers all links; the first page renders as soon as it lands
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      // the first page paints at once; then every link arrives in one cached response and the list is drawn once more
      const get = async (q: string) => { const r = await fetch('/api/links' + q); if (!r.ok) throw new Error('fetch failed'); return (await r.json()).links }
      const rest = get('?all=1')
      const first = await get('')
      if (!cancelled) setAllLinks(prev => (prev.length ? prev : first))
      const all = await rest
      if (!cancelled) setAllLinks(all)
    })()
      .catch(() => setError('Failed to load links'))
      .finally(() => setLoading(false))
    return () => { cancelled = true }
  }, [])

  // plain substring match on every word, in memory: no network, no model, instant on any device
  const haystack = useMemo(
    () => allLinks.map(l => `${l.title} ${l.description || ''} ${l.url}`.toLowerCase()),
    [allLinks],
  )
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = terms.length ? allLinks.filter((_, i) => terms.every(t => haystack[i].includes(t))) : null

  const box = (
    <div className="flex items-center gap-4">
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="search my links…"
        className="flex-1 min-w-0 px-3 py-2 text-[16px] bg-transparent border border-neutral-400 dark:border-neutral-600 focus:outline-none focus:border-neutral-900 dark:focus:border-neutral-100"
      />
      {query && (
        <button
          onClick={() => setQuery('')}
          className="text-[16px] underline text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
        >
          clear
        </button>
      )}
    </div>
  )

  const view = useMemo(() => byWritten
    ? allLinks.filter((l) => l.written).map((l) => ({ ...l, date: l.written!, saved: l.date })).sort((a, b) => (a.date < b.date ? 1 : -1))
    : allLinks, [allLinks, byWritten])
  const group = (l: Link) => (byWritten ? l.date.slice(0, 4) : monthLabel(l.date))
  const week = (l: Link) => (byWritten ? '' : weekLabel(l.date))
  const monthCounts: Record<string, number> = {}, weekCounts: Record<string, number> = {}
  for (const l of view) {
    const m = group(l), w = m + week(l)
    if (m) monthCounts[m] = (monthCounts[m] || 0) + 1
    if (m) weekCounts[w] = (weekCounts[w] || 0) + 1
  }

  return (
    <div>
      <div className="mb-8">{box}</div>

      {error && <div className="text-[15px] text-neutral-500 py-8">{error}</div>}

      {matches ? (
        <div>
          <div className="text-[15px] text-neutral-500 py-4">
            {matches.length ? `${matches.length} match${matches.length === 1 ? '' : 'es'}` : 'Nothing found.'}
            {loading && ' (still loading)'}
          </div>
          {matches.slice(0, 100).map((l, i) => <LinkItem key={l.url + i} link={l} showDesc />)}
        </div>
      ) : (
        <div>
          {view.length > 0 && (
            <div className="flex justify-between items-baseline pb-1">
              <span className="text-[15px] text-neutral-500">
                {!shuffled && group(view[0]) && (
                  <>{group(view[0])} <span className="text-[13px]">· {monthCounts[group(view[0])]}{loading ? '+' : ''}</span></>
                )}
              </span>
              <span className="space-x-4 text-[14px] text-neutral-500">
                <button onClick={() => { setByWritten(!byWritten); if (shuffled) unshuffle() }} className="underline hover:text-neutral-900 dark:hover:text-neutral-100">
                  {byWritten ? 'by date saved' : 'by date written'}
                </button>
                {!byWritten && (
                  <button onClick={shuffled ? unshuffle : shuffle} className="underline hover:text-neutral-900 dark:hover:text-neutral-100">
                    {shuffled ? '↩ by date' : '⤮ shuffle'}
                  </button>
                )}
              </span>
            </div>
          )}
          {view.slice(0, shown).map((l, i) => {
            const m = group(l), w = week(l)
            const prev = i > 0 ? group(view[i - 1]) : null
            const prevW = i > 0 ? prev + week(view[i - 1]) : null
            return (
              <div key={l.url + i}>
                {!shuffled && i > 0 && m && m !== prev && (
                  <div className="text-[15px] text-neutral-500 pb-1 pt-8">
                    {m} <span className="text-[13px]">· {monthCounts[m]}</span>
                  </div>
                )}
                {!shuffled && w && m + w !== prevW && (
                  <div className="text-[13px] text-neutral-400 dark:text-neutral-600 pt-3">
                    {w} · {weekCounts[m + w]}
                  </div>
                )}
                <LinkItem link={l} showDesc />
              </div>
            )
          })}
          <div ref={more} />
          {loading && allLinks.length === 0 && (
            <div className="text-[15px] text-neutral-500 py-8">Loading...</div>
          )}
        </div>
      )}
    </div>
  )
}
