'use client'
// ▶ next to a link plays it read aloud (cached in Vercel Blob by /api/listen; anyone can play what's cached).
// The bar lives in the root layout, so playback keeps going across the Next pages.
// Owner unlock: open /links#listen=<LISTEN_KEY> once; then ▶ shows on every link and makes audio for new ones.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Dot } from '../components/header'
import 'katex/dist/katex.min.css'

const BLOB = 'https://4bftvqgl7hgk7ca8.public.blob.vercel-storage.com'
const VOICES = ['eve', 'rex', 'sal', 'ara', 'leo'] // grok: his picks eve (female) and rex (male), sal neutral, then the others
type Ep = { url: string; title: string; author?: string; card?: { name?: string; date?: string }; voice?: string; audio: string; duration: number; paras: { t: number; d: number; text: string; w?: number[] }[]; sections?: { at: number; title: string; tldr: string }[]; blocks?: { at: number; label: string }[]; links?: { p: number; text: string; href: string }[]; fmt?: { p: number; c: number; n?: number; k: string; m?: string }[]; cuts?: { p: number; c: number; k: string }[] }

const RATES = [1, 1.25, 1.5, 1.75, 2, 0.75]
const SLEEPS = [0, 15, 30, 45, 60]
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u } }
const store = (k: string, v?: string) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v) } catch {} return null }
const Icon = ({ playing, size = 22 }: { playing: boolean; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">{playing ? <path d="M6 4h4v16H6zM14 4h4v16h-4z" /> : <path d="M7 4l13 8-13 8z" />}</svg>
)

// shared between every button and the bar
// a link's audio lives at BLOB/<path>.mp3 and its text at BLOB/<path>.json; ready maps id (16 hex of sha1(url)) → path
let ready = new Map<string, string>()
let now = { url: '', playing: false }
// same as slugOf in app/l/[slug]/page.tsx
const slugOf = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 7).join('-').slice(0, 60).replace(/-+$/, '')
const slugs = new Map<string, string>()
const ping = () => window.dispatchEvent(new Event('listen:index'))
const loadIndex = () => fetch('/api/listen', { cache: 'no-store' }).then((r) => r.json()).then((x: Record<string, string>) => { ready = new Map(Object.entries(x)); ping() }).catch(() => {})
const idOf = async (url: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(url)))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('')

function useListen(url: string) {
  const [, re] = useState(0)
  const [id, setId] = useState('') // empty until mounted: the server never renders it
  useEffect(() => { const f = () => re((x) => x + 1); idOf(url).then(setId); window.addEventListener('listen:index', f); return () => window.removeEventListener('listen:index', f) }, [url])
  return { id, path: ready.get(id) }
}

// the essay's hyperlinks go back on the words they were on: word index → where the link ends and its url
const norm = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
function linkRanges(ws: { text: string }[], links: { text: string; href: string }[]) {
  const at = new Map<number, { end: number; href: string }>()
  for (const l of links) {
    const lw = l.text.split(' ').map(norm)
    for (let j = 0; j + lw.length <= ws.length; j++)
      if (lw.every((w, k) => norm(ws[j + k].text) === w) && ![...at].some(([s, x]) => j < x.end && j + lw.length > s)) { at.set(j, { end: j + lw.length, href: l.href }); break }
  }
  return at
}

// when it was published, e.g. Aug 7, 2026
export const day = (d: string) => new Date(d.slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

// YouTube links play the video itself, voices and all, in a small player pinned bottom-right (YouTube won't give this
// server captions or audio, so there's no read-along for them yet)
const ytId = (u: string) => u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|live\/|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/)?.[1]
function tv(v: string) {
  document.getElementById('tv')?.remove()
  const d = document.createElement('div')
  d.id = 'tv'
  d.className = 'fixed bottom-4 right-4 z-50 w-[min(420px,calc(100vw-2rem))] aspect-video rounded-lg overflow-hidden shadow-2xl bg-black'
  d.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${v}?autoplay=1" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen class="w-full h-full"></iframe><button aria-label="close" class="absolute top-1 left-1 w-7 h-7 rounded-full bg-black/70 text-white text-[16px] leading-none cursor-pointer">×</button>`
  d.querySelector('button')!.onclick = () => d.remove()
  document.body.append(d)
}

export function ListenButton({ url, title }: { url: string; title: string }) {
  const { id, path } = useListen(url)
  const v = ytId(url)
  if (v) return (
    <button onClick={() => tv(v)} aria-label={`play ${title}`} title="play the video"
      className="shrink-0 mt-0.5 w-8 h-8 rounded-full grid place-items-center cursor-pointer transition-transform duration-300 ease-[cubic-bezier(.2,.8,.2,1)] hover:scale-110 active:scale-90 bg-[var(--fg)] text-[var(--bg)]">
      <Icon playing={false} size={12} />
    </button>
  )
  const has = !!path
  if (!id || (!has && !store('listen:key'))) return null
  // the listening time sits under the button, read from the path (…-40m) without opening the file
  const min = path?.match(/-(\d+)m$/)?.[1]
  return (
    <div className="shrink-0 mt-0.5 flex flex-col items-center gap-1">
    {/* ▶ opens the essay's own page in a new tab (#play starts it there); offline, or not yet narrated, it plays/narrates here */}
    <button onClick={() => has && navigator.onLine ? window.open(`/l/${id}#play`, '_blank') : window.dispatchEvent(new CustomEvent('listen:play', { detail: { url, title, id } }))}
      aria-label={`listen to ${title}`} title={has ? 'listen' : 'narrate and listen'}
      className={`w-8 h-8 rounded-full grid place-items-center cursor-pointer transition-transform duration-300 ease-[cubic-bezier(.2,.8,.2,1)] hover:scale-110 active:scale-90 ${has ? 'bg-[var(--fg)] text-[var(--bg)]' : 'border border-neutral-400 dark:border-neutral-600 text-neutral-500'}`}>
      <Icon playing={now.url === url && now.playing} size={12} />
    </button>
    {min && <span className="text-[11px] leading-none text-neutral-500 tabular-nums whitespace-nowrap">{min} min</span>}
    </div>
  )
}

export function ListenBar() {
  const audio = useRef<HTMLAudioElement>(null)
  const [cur, setCur] = useState<{ url: string; title: string } | null>(null)
  const [ep, setEp] = useState<Ep | null>(null)
  const [busy, setBusy] = useState('')
  const [toc, setToc] = useState(false) // the outline, opened from the bar's title
  const [dur0, setDur] = useState(0)
  const [open, setOpen] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [sleep, setSleep] = useState(0)
  const sleepAt = useRef(0)
  const curUrl = useRef('')
  const narrate = useRef((url: string, title: string, id: string, voice?: string) => {})
  const curId = useRef('')
  const autoUntil = useRef(0) // our own scrollIntoView shouldn't hide the bar
  const userAt = useRef(0) // and when you scroll yourself, following the voice pauses for a few seconds
  const a = () => audio.current!
  const router = useRouter()
  // closing the read-along: with nothing playing, the bar goes too (playing, it stays to keep listening)
  const leave = () => {
    setOpen(false)
    if (a().paused && curUrl.current) { store('listen:' + curUrl.current, String(a().currentTime)); curUrl.current = ''; setCur(null) }
  }
  const show = (id: string) => {
    // its own page, /l/<id> until the text (and so the title) loads, then /l/<title words>
    const u = '/l/' + (slugs.get(id) || id)
    if (location.pathname !== u) history.pushState({ listen: 1, back: !location.pathname.startsWith('/l/') }, '', u)
    setOpen(true)
  }

  useEffect(() => {
    const k = location.hash.match(/listen=([\w-]+)/)?.[1]
    if (k) { store('listen:key', k); history.replaceState(null, '', location.pathname + location.search) }
    setRate(+(store('listen:rate') || 1))
    // /l/<slug> is the read-along's own page (data-play holds its id): a refresh comes back to it at the saved spot
    const permalink = document.querySelector('[data-play]')?.getAttribute('data-play')
    loadIndex().then(() => {
      const path = permalink && ready.get(permalink)
      if (path) fetch(`${BLOB}/${path}.json`).then((r) => r.json()).then((x) => { start(x.url, x.title, permalink!, location.hash === '#play'); history.replaceState({ listen: 1 }, '', location.pathname); setOpen(true) })
    })

    // play must start inside the tap, so a cached link sets src and plays synchronously
    const start = (url: string, title: string, id: string, play: boolean) => {
      curId.current = id
      if (curUrl.current && curUrl.current !== url) store('listen:' + curUrl.current, String(a().currentTime))
      curUrl.current = url
      setCur({ url, title }); setEp(null); setHidden(false); setDur(0)
      const path = ready.get(id)
      if (!path) return false
      a().src = `${BLOB}/${path}.mp3`
      a().currentTime = +(store('listen:' + url) || 0)
      a().playbackRate = +(store('listen:rate') || 1)
      if (play) a().play().catch(() => {}) // a new tab may need one tap first
      fetch(`${BLOB}/${path}.json`).then((r) => r.json()).then((x) => {
        slugs.set(id, slugOf(x.title) || id)
        if (location.pathname === '/l/' + id) history.replaceState(history.state, '', '/l/' + slugs.get(id))
        if (curUrl.current === url) setEp(x)
      })
      const ms = navigator.mediaSession
      if (ms) ms.metadata = new MediaMetadata({ title, artist: host(url), album: 'shubham.lol/links' })
      return true
    }
    const onPlay = (ev: Event) => {
      const { url, title, id, at } = (ev as CustomEvent).detail
      // ▶ always goes straight into the read-along; the browser's back gesture leaves it
      show(id)
      // at: start from that moment (a feed card's paragraph)
      if (at != null) { store('listen:' + url, String(at)); if (curUrl.current === url && a().src) { a().currentTime = at; a().play(); return } }
      if (curUrl.current === url && a().src) { a().paused ? a().play() : a().pause(); return }
      if (!start(url, title, id, true)) narrate.current(url, title, id)
    }
    // make (or re-voice) the audio, then play it from where you were
    narrate.current = (url: string, title: string, id: string, voice?: string) => {
      const at = a().currentTime
      setBusy(voice ? `switching to ${voice}…` : 'narrating… about a minute')
      fetch('/api/listen', { method: 'POST', headers: { 'content-type': 'application/json', 'x-listen-key': store('listen:key') || '' }, body: JSON.stringify({ url, title, voice }) })
        .then(async (r) => {
          const x = await r.json(); if (!r.ok) throw new Error(x.error)
          ready.set(id, x.path); ping(); setBusy('')
          if (curUrl.current !== url) return
          if (voice) { curUrl.current = ''; store('listen:' + url, String(at)) }
          start(url, title, id, true)
        })
        .catch((e) => setBusy(String(e.message || e)))
    }
    window.addEventListener('listen:play', onPlay)

    const ms = navigator.mediaSession
    if (ms) {
      ms.setActionHandler('play', () => a().play())
      ms.setActionHandler('pause', () => a().pause())
      ms.setActionHandler('seekbackward', () => (a().currentTime -= 15))
      ms.setActionHandler('seekforward', () => (a().currentTime += 30))
      ms.setActionHandler('seekto', (d) => (a().currentTime = d.seekTime!))
    }
    let saved = 0
    const time = () => {
      const x = a().currentTime
      setT(x)
      if (curUrl.current && Math.abs(x - saved) > 5) { saved = x; store('listen:' + curUrl.current, String(x)) }
      if (sleepAt.current && Date.now() > sleepAt.current) { a().pause(); sleepAt.current = 0; setSleep(0) }
    }
    a().addEventListener('timeupdate', time)
    // laptop: space plays/pauses, ←/→ jump 15s/30s (not while typing)
    const key = (e: KeyboardEvent) => {
      if (!curUrl.current || e.metaKey || e.ctrlKey || /input|textarea|select/i.test((e.target as HTMLElement).tagName)) return
      if (e.code === 'Space') { e.preventDefault(); a().paused ? a().play() : a().pause() }
      else if (e.code === 'ArrowLeft') a().currentTime -= 15
      else if (e.code === 'ArrowRight') a().currentTime += 30
    }
    addEventListener('keydown', key)
    const keep = () => curUrl.current && store('listen:' + curUrl.current, String(a().currentTime))
    addEventListener('pagehide', keep)
    // the bar slides away while you scroll down (page or read-along) and comes back on the way up
    let lastY = 0, lastEl: EventTarget | null = null
    const scroll = (e: Event) => {
      const el = e.target === document ? null : (e.target as HTMLElement), y = el ? el.scrollTop : scrollY
      if (el !== lastEl) { lastEl = el; lastY = y; return }
      if (Math.abs(y - lastY) < 8) return
      if (Date.now() > autoUntil.current) { setHidden(y > lastY && y > 80); userAt.current = Date.now() }
      lastY = y
    }
    const pop = () => (history.state?.listen && location.pathname.startsWith('/l/') ? setOpen(true) : leave())
    addEventListener('scroll', scroll, { passive: true, capture: true })
    addEventListener('popstate', pop)
    return () => { window.removeEventListener('listen:play', onPlay); a().removeEventListener('timeupdate', time); removeEventListener('scroll', scroll, { capture: true }); removeEventListener('popstate', pop); removeEventListener('pagehide', keep); removeEventListener('keydown', key) }
  }, [])

  // words inside a paragraph are timed by their length, with a little extra for the pause after punctuation
  const words = useMemo(() => (ep?.paras || []).map((p, pi) => {
    if (/^!\[/.test(p.text) && !p.d) return []
    // a piece of math ($...$, $$...$$; "$5" is money) is one word; markdown emphasis (**bold**, _italic_) becomes a style on
    // the words it covers, and a list item's short lead-in ("1. Testing and Auditing.") is bold, as the author set it
    const h = p.text.startsWith('# ') ? 2 : 0, all = [...p.text.slice(h).matchAll(/\$\$[\s\S]+?\$\$\S*|\S*?\$(?![\d\s])[^$]+?\$\S*|\$\d\S*|[^\s$]+|\$/g)]
    const raw = all.map((x) => x[0])
    const lead = p.text.match(/^\d+\.\s+[^.!?:]{3,80}[.:](?=\s)/)?.[0].split(/\s+/).length || 0
    let b = false, it = false
    const ws = raw.map((x, j) => {
      if (x.includes('$')) return { text: x, b, i: it }
      if (x.length > 1 && /^(\*\*|__)/.test(x)) b = true; else if (x.length > 1 && /^[_*]/.test(x)) it = true
      const st = { b: b || j < lead, i: it }
      if (/(\*\*|__)[.,;:!?)"”’]*$/.test(x)) b = false; else if (/[_*][.,;:!?)"”’]*$/.test(x)) it = false
      return { text: x.replace(/^[_*]+|[_*]+(?=[.,;:!?)"”’]*$)/g, ''), ...st }
    }).map((x, j) => ({ ...x, o: all[j].index! + h, e: all[j].index! + h + all[j][0].length, k: '', m: '' }))
    // the page's own shape (see shape() in the api): bold/italic runs, and where a paragraph, bullet, numbered item or quote starts
    for (const f of [...(ep!.fmt || []), ...(ep!.cuts || [])] as { p: number; c: number; n?: number; k: string; m?: string }[]) if (f.p === pi) {
      if (f.n) { for (const x of ws) if (x.e > f.c && x.o < f.c + f.n) x[f.k === 'b' ? 'b' : 'i'] = true }
      else { const x = ws.find((x) => x.e > f.c); if (x) { x.k = f.k; x.m = f.m || '' } }
    }
    const ws2 = ws.filter((x) => x.text)
    const w = ws2.map(({ text: x }) => Math.min(x.length, 14) + 2 + (/[.!?]["')]?$/.test(x) ? 8 : /[,;:]$/.test(x) ? 4 : 0))
    const sum = w.reduce((x, y) => x + y, 0)
    // measured times (p.w, one per space-separated word of the text) when the audio has them, else an estimate from word lengths
    const tk = p.w && [...p.text.matchAll(/\S+/g)].map((m) => m.index!)
    let c = 0
    return ws2.map((x, i) => { const start = tk ? p.w![Math.max(0, tk.findLastIndex((o) => o <= x.o))] : p.t + (p.d * c) / sum; c += w[i]; return { ...x, start } })
  }), [ep])

  // KaTeX loads only for an essay with math in it
  const [katex, setKatex] = useState<typeof import('katex').default | null>(null)
  useEffect(() => { if (!katex && ep?.paras.some((p) => /\$(?![\d\s])[^$]+?\$/.test(p.text))) import('katex').then((m) => setKatex(() => m.default)) }, [ep, katex])
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const tex = (t: string) => esc(t).replace(/\$\$([\s\S]+?)\$\$|\$(?![\d\s])([^$]+?)\$/g, (_, d, i) => katex!.renderToString((d || i).replace(/&lt;/g, '<').replace(/&amp;/g, '&'), { displayMode: !!d, throwOnError: false }))

  const pageY = useRef(0)
  useEffect(() => {
    if (open) pageY.current = scrollY
    document.documentElement.classList.toggle('listen-open', open)
    scrollTo(0, open ? 0 : pageY.current)
  }, [open])

  // highlight the spoken word and dim the other paragraphs; plain DOM so thousands of words don't re-render
  useEffect(() => {
    if (!open || !ep) return
    const starts = words.flat().map((w) => w.start)
    let at = -1, raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      let lo = 0, hi = starts.length - 1
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= a().currentTime) lo = m; else hi = m - 1 }
      if (lo === at) return
      document.querySelector('.lw')?.classList.remove('lw')
      const el = document.querySelector(`[data-w="${lo}"]`)
      el?.classList.add('lw')
      const p = el?.closest('.listen-text > *')
      if (p && !p.classList.contains('lp')) { document.querySelector('.lp')?.classList.remove('lp'); p.classList.add('lp') }
      const r = el?.getBoundingClientRect()
      if (r && (at < 0 || (!a().paused && Date.now() - userAt.current > 4000 && (r.top < 60 || r.bottom > innerHeight - 200)))) { autoUntil.current = Date.now() + 900; el!.scrollIntoView({ block: 'center', behavior: at < 0 ? 'auto' : 'smooth' }) }
      at = lo
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [open, ep, words])

  const dur = ep?.duration || dur0
  const secs = (open && ep?.sections) || []
  const secNow = secs.findLastIndex((y) => ep!.paras[y.at].t <= t)
  const jump = (s: number) => { seek(ep!.paras[secs[s].at].t); setToc(false); autoUntil.current = Date.now() + 3000 // the jump scrolls: keep the bar
    document.getElementById(`s${s + 1}`)?.scrollIntoView({ behavior: 'smooth' }) }
  const seek = (s: number) => { a().currentTime = Math.max(0, Math.min(dur, s)); setT(a().currentTime) }
  const nextRate = () => { const r = RATES[(RATES.indexOf(rate) + 1) % RATES.length]; a().playbackRate = r; setRate(r); store('listen:rate', String(r)) }
  const nextSleep = () => { const s = SLEEPS[(SLEEPS.indexOf(sleep) + 1) % SLEEPS.length]; setSleep(s); sleepAt.current = s ? Date.now() + s * 60000 : 0 }
  const toggle = () => (playing ? a().pause() : a().play())
  let n = 0

  return (
    <>
      <audio ref={audio} preload="metadata"
        onPlay={() => { setPlaying(true); now = { url: curUrl.current, playing: true }; ping() }}
        onPause={() => { setPlaying(false); now = { url: curUrl.current, playing: false }; ping() }}
        onLoadedMetadata={() => setDur(a().duration)} onEnded={() => store('listen:' + curUrl.current, '0')} />
      {open && cur && (
        <div className="listen-sheet px-5 md:px-6 pt-10 md:pt-14 pb-56">
          <div className="max-w-[40rem] mx-auto">
            {/* back to the links: the way it came if it came from there, else straight to /links (playback carries on) */}
            <div className="flex justify-between items-center -mt-4 md:-mt-8 mb-6">
              <a href="/links" onClick={(e) => { e.preventDefault(); if (history.state?.back) history.back(); else { router.push('/links'); leave() } }}
                className="text-[15px] text-neutral-500 hover:text-[var(--fg)]">← links</a>
              <Dot />
            </div>
            <h2 className={`text-center italic font-extrabold ${cur.title.length > 60 ? 'text-[clamp(28px,4vw,44px)] leading-[1.1]' : 'text-[clamp(40px,7vw,96px)] leading-[.9]'} [overflow-wrap:anywhere] tracking-[-.03em] pb-[.12em] text-balance`}>{cur.title}</h2>
            <p className="text-center text-[14px] text-neutral-500 mt-3 mb-10">
              {(ep?.author || ep?.card?.name) && <>by {ep.author || ep.card!.name} · </>}{ep?.card?.date && <>{day(ep.card.date)} · </>}<a href={cur.url} target="_blank" rel="noopener noreferrer" className="underline">{host(cur.url)}</a>{dur ? ` · ${Math.round(dur / 60)} min listen` : ''}
            </p>
            {ep && store('listen:key') && (
              <p className="text-center text-[14px] text-neutral-500 -mt-7 mb-10 space-x-3">
                {VOICES.map((v) => (
                  <button key={v} onClick={() => v !== ep.voice && narrate.current(cur.url, cur.title, curId.current, v)}
                    className={`cursor-pointer ${v === (ep.voice || 'rex') ? 'text-[var(--fg)] font-bold' : 'underline'}`}>{v}</button>
                ))}
              </p>
            )}
            <div className={`writing-body listen-text${playing ? "" : " paused"}`}>
              {!ep && <p>{busy || 'loading…'}</p>}
              {ep && words.map((ws, i) => {
                const img = ep.paras[i].text.match(/^!\[([^\]]*)\]\((\S+)\)$/)
                // eslint-disable-next-line @next/next/no-img-element
                if (img) return <figure key={i} className="my-6"><img src={img[2]} alt={img[1]} loading="lazy" referrerPolicy="no-referrer" className="w-full rounded" />{img[1] && <figcaption>{img[1]}</figcaption>}</figure>
                const H = ep.paras[i].text.startsWith('# ') ? 'h3' : 'p'
                // a section opens with a fine rule, its number, title and tl;dr; each idea-sized block gets a side label
                const s = ep.sections?.findIndex((x) => x.at === i) ?? -1, sec = ep.sections?.[s], label = ep.blocks?.find((x) => x.at === i)?.label
                const spans = ws.map((w) => { const k = n++; const go = (e: React.MouseEvent) => { if ((e.target as Element).closest('a')) return; seek(w.start); a().play() }
                  return katex && w.text.includes('$') ? <span key={k} data-w={k} onClick={go} dangerouslySetInnerHTML={{ __html: tex(w.text) + ' ' }} /> : <span key={k} data-w={k} onClick={go}>{w.b ? <strong>{w.text}</strong> : w.i ? <em>{w.text}</em> : w.text} </span> })
                const at = linkRanges(ws, ep.links?.filter((l) => l.p === i) || []), cuts = [0, ...ws.flatMap((w, j) => (j && w.k ? [j] : [])), ws.length]
                // one element per piece: the page's paragraphs, bullets, numbered items and quotes, each on its own
                const words = cuts.slice(0, -1).map((c0, ci) => {
                  const end = cuts[ci + 1], w0 = ws[c0], kids: React.ReactNode[] = []
                  for (let j = c0; j < end;) { const x = at.get(j); if (x) { kids.push(<a key={`a${j}`} href={x.href} target="_blank" rel="noopener noreferrer">{spans.slice(j, Math.min(x.end, end))}</a>); j = Math.min(x.end, end) } else kids.push(spans[j++]) }
                  const cls = w0?.k === 'li' ? 'lul' : w0?.k === 'q' ? 'lq' : w0?.k === 'ol' || /^\d+[.)]$/.test(w0?.text || '') ? 'li' : undefined
                  return <H key={`${i}.${c0}`} className={cls}>{w0?.k === 'ol' && w0.m && <span className="lm">{w0.m}. </span>}{kids}</H>
                })
                return [
                  sec && <div key={`n${i}`} id={`s${s + 1}`} className="ln">{s + 1}</div>,
                  sec && H === 'p' && <h3 key={`h${i}`} className="ls">{sec.title}</h3>,
                  H === 'h3' && words,
                  sec?.tldr && <p key={`t${i}`} className="lt">{sec.tldr}</p>,
                  label && !sec && !(ws[0]?.b && !ws[8]?.b) && ws[0]?.k !== "li" && <div key={`b${i}`} className="lb"><span>{label}</span></div>,
                  H === 'p' && words,
                ]
              })}
            </div>
          </div>
        </div>
      )}
      {open && ep?.sections?.length ? (
        // laptop: the essay's sections on the left; the one being read is underlined, a click jumps voice and page there
        <nav className="hidden xl:block fixed top-24 left-8 w-56 z-20 text-[15px] leading-snug">
          <p className="font-bold mb-4">Contents</p>
            {secs.map((x, s) => <button key={s} onClick={() => jump(s)}
                className={`block text-left mb-3 cursor-pointer hover:text-[var(--fg)] ${s === secNow ? 'underline underline-offset-4' : 'text-neutral-500'}`}>{x.title}</button>)}
        </nav>
      ) : null}
      {cur && (
        // hidden = also invisible and see-through: Safari tints its toolbar from a fixed bar even when it's slid off screen
        <div className={`listen-bar fixed inset-x-0 bottom-0 z-30 border-t px-4 pt-3 md:pt-2 pb-[max(14px,env(safe-area-inset-bottom))] md:pb-2 transition-[translate,visibility,background-color,border-color] duration-500 ease-[cubic-bezier(.2,.8,.2,1)] ${hidden ? 'translate-y-full invisible bg-transparent border-transparent' : 'bg-[var(--bg)] border-neutral-200 dark:border-neutral-800'}`}>
          <div className="max-w-[46rem] mx-auto">
            {/* phone and narrow screens: the bar's title is the section being read; a tap lists every section to jump to */}
            {toc && secs.length > 0 && (
              <div className="max-h-[55vh] overflow-y-auto -mx-1 mb-3 pb-3 border-b border-neutral-200 dark:border-neutral-800">
                {secs.map((x, s) => (
                  <button key={s} onClick={() => jump(s)} className={`flex w-full items-baseline gap-3 text-left px-1 py-2 text-[16px] cursor-pointer ${s === secNow ? 'font-bold' : 'text-neutral-500'}`}>
                    <span className="w-5 shrink-0 text-[13px] tabular-nums">{s + 1}</span><span className="flex-1">{x.title}</span>
                    <span className="text-[13px] tabular-nums font-normal">{clock(ep!.paras[x.at].t)}</span>
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => (open ? secs.length && setToc(!toc) : show(curId.current))} className="flex w-full items-baseline gap-2 text-left text-[15px] font-bold mb-2 md:mb-1 cursor-pointer">
              <span className="truncate">{open && secNow >= 0 ? `${secNow + 1}. ${secs[secNow].title}` : cur.title}</span>
              {open && secs.length > 0 && <span className="shrink-0 ml-auto text-[13px] font-normal text-neutral-500">{toc ? 'close' : `${secs.length} sections ▴`}</span>}
              {busy && <span className="shrink-0 text-[13px] font-normal text-neutral-500">{busy}</span>}
            </button>
            <input type="range" min={0} max={dur || 1} step={1} value={t} onChange={(e) => seek(+e.target.value)} aria-label="position"
              className="listen-range w-full cursor-pointer" style={{ background: `linear-gradient(to right, var(--fg) ${dur ? (t / dur) * 100 : 0}%, color-mix(in srgb, var(--fg) 15%, transparent) 0)` }} />
            <div className="flex justify-between text-[13px] text-neutral-500 tabular-nums"><span>{clock(t)}</span><span>-{clock(Math.max(0, dur - t))}</span></div>
            <div className="flex items-center justify-between text-[16px] md:text-[14px] font-bold mt-1 md:-mt-1 select-none">
              <button onClick={nextSleep} className="w-16 text-left cursor-pointer" aria-label="sleep timer">{sleep ? `${sleep}m` : 'sleep'}</button>
              <button onClick={() => seek(t - 15)} className="cursor-pointer" aria-label="back 15 seconds">−15</button>
              <button onClick={toggle} aria-label={playing ? 'pause' : 'play'} className="w-14 h-14 md:w-10 md:h-10 rounded-full bg-[var(--fg)] text-[var(--bg)] grid place-items-center cursor-pointer transition-transform duration-300 ease-[cubic-bezier(.2,.8,.2,1)] hover:scale-105 active:scale-90">
                <Icon playing={playing} />
              </button>
              <button onClick={() => seek(t + 30)} className="cursor-pointer" aria-label="forward 30 seconds">+30</button>
              <button onClick={nextRate} className="w-16 text-right cursor-pointer tabular-nums" aria-label="speed">{rate}×</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
