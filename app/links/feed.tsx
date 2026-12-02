'use client'

import { useEffect, useRef, useState } from 'react'

// feed.shubham.lol: paragraphs that stand on their own, one or two from every narrated essay, shuffled like a timeline
// that never ends (another shuffled round is added at the bottom).
// Cards come from GET /api/listen?feed=1 (picked when an essay is narrated; see card() in the api).
type Card = { id: string; url: string; title: string; name: string; x: string; face: string; date: string; paras: { text: string; t: number }[] }
type Post = Card & { text: string; t: number }

const host = (u: string) => new URL(u).hostname.replace(/^www\./, '')
const when = (d: string) => (!d ? '' : d.length === 4 ? d : new Date(d + (d.length === 7 ? '-15' : 'T12:00')).toLocaleDateString('en-US', { month: 'short', ...(d.length > 7 && { day: 'numeric' }), year: 'numeric' }))
const plain = (t: string) => t.replace(/(^|\s)[*_]+|[*_]+(?=[\s.,;:!?)"”’]|$)/g, '$1')

// tap a card: Shubham's fine-tuned writers (Tinker, via /api/listen {write}) draft from its paragraph. Owner-only: the
// narration key, asked once and kept in this browser. Drafts are in a model's style, never the person's words.
const WRITERS = [['tweet', 'tweet'], ['scott', 'Aaronson-style post'], ['roon', 'roon-style'], ['janus', 'janus-style']]
type Draft = { mode: string; input?: string; text?: string; error?: string }
function Writers({ p }: { p: Post }) {
  const [drafts, setDrafts] = useState<Draft[]>([]), [busy, setBusy] = useState('')
  const go = async (mode: string) => {
    let key = ''
    try { key = localStorage.getItem('listen:key') || prompt('key') || ''; localStorage.setItem('listen:key', key) } catch {}
    setBusy(mode)
    const r = await fetch('/api/listen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-listen-key': key }, body: JSON.stringify({ write: mode, id: p.id, t: p.t }) })
    const x = await r.json().catch(() => ({ error: `HTTP ${r.status}` }))
    if (r.status === 403) try { localStorage.removeItem('listen:key') } catch {}
    setDrafts((d) => [{ mode, ...x }, ...d]); setBusy('')
  }
  return (
    <div className="mt-3" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap gap-2 text-[14px]">
        {WRITERS.map(([m, label]) => <button key={m} disabled={!!busy} onClick={() => go(m)} className="px-3 py-1 rounded-full border border-neutral-300 dark:border-neutral-700 cursor-pointer disabled:opacity-50">{busy === m ? 'writing…' : label}</button>)}
      </div>
      {drafts.map((d, i) => (
        <div key={i} className="mt-3 pl-3 border-l-2 border-neutral-300 dark:border-neutral-700">
          <p className="text-[12px] text-neutral-500 uppercase tracking-wide">{WRITERS.find((w) => w[0] === d.mode)?.[1]} · draft by a fine-tuned model</p>
          {d.text ? <p className="mt-1 text-[16px] leading-[1.5] whitespace-pre-line">{d.text}</p> : <p className="mt-1 text-[15px] text-red-500">{d.error}</p>}
          {d.input && <details className="mt-1 text-[13px] text-neutral-500"><summary className="cursor-pointer">input sent</summary><pre className="whitespace-pre-wrap font-[inherit]">{d.input}</pre></details>}
        </div>
      ))}
    </div>
  )
}

export default function Feed() {
  const [open, setOpen] = useState(-1)
  const [posts, setPosts] = useState<Post[] | null>(null), pool = useRef<Post[]>([]), end = useRef<HTMLDivElement>(null)
  const round = () => { const a = [...pool.current]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
  useEffect(() => {
    fetch('/api/listen?feed=1').then((r) => r.json()).then((cards: Card[]) => { pool.current = cards.flatMap((c) => c.paras.map((p) => ({ ...c, ...p }))); setPosts(round()) })
  }, [])
  useEffect(() => {
    if (!end.current) return
    const o = new IntersectionObserver((e) => e[0].isIntersecting && setPosts((p) => [...p!, ...round()]), { rootMargin: '2000px' })
    o.observe(end.current)
    return () => o.disconnect()
  }, [!posts])
  if (!posts) return <p className="text-neutral-500">loading…</p>
  return (
    <div>
      {posts.map((p, i) => (
        <article key={i} onClick={(e) => !(e.target as Element).closest('a,button') && setOpen(open === i ? -1 : i)} className="flex gap-3 py-7 border-b border-neutral-200 dark:border-neutral-800 first:pt-2 cursor-pointer">
          {p.face
            ? <img src={p.face} alt="" className="w-11 h-11 rounded-full object-cover shrink-0" loading="lazy" />
            : <img src={`https://www.google.com/s2/favicons?domain=${host(p.url)}&sz=128`} alt="" className="w-11 h-11 rounded-full shrink-0 p-2 bg-neutral-100 dark:bg-neutral-800" loading="lazy" />}
          <div className="min-w-0 flex-1">
            <p className="text-[15px] leading-tight truncate">
              <span className="font-bold">{p.name || host(p.url)}</span>
              <span className="text-neutral-500">{p.x && <> @{p.x}</>}{p.date && <> · {when(p.date)}</>}</span>
            </p>
            <p className="mt-1.5 text-[17px] leading-[1.5] whitespace-pre-line">{plain(p.text)}</p>
            <div className="mt-2.5 flex items-center gap-4 text-[14px] text-neutral-500">
              <a href={p.url} target="_blank" className="truncate hover:underline">{p.title}</a>
              <button className="shrink-0 cursor-pointer hover:text-[var(--fg)]" aria-label="listen from here"
                onClick={() => window.dispatchEvent(new CustomEvent('listen:play', { detail: { url: p.url, title: p.title, id: p.id, at: p.t } }))}>▶ listen</button>
            </div>
            {open === i && <Writers p={p} />}
          </div>
        </article>
      ))}
      <div ref={end} />
    </div>
  )
}
