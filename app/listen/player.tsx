'use client'
import { useEffect, useMemo, useRef, useState } from 'react'

type Meta = { slug: string; title: string; url: string; date: string; audio: string; duration: number }
type Ep = Meta & { paras: { t: number; d: number; text: string }[] }

const RATES = [1, 1.25, 1.5, 1.75, 2, 0.75]
const SLEEPS = [0, 15, 30, 45, 60, -1] // minutes; -1 = end of episode
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const host = (u: string) => new URL(u).hostname.replace(/^www\./, '')
const store = (k: string, v?: string) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v) } catch {} return null }

export default function Player({ eps }: { eps: Meta[] }) {
  const [ep, setEp] = useState<Ep | null>(null)
  useEffect(() => {
    const slug = new URLSearchParams(location.search).get('e')
    if (slug) fetch(`/listen/${slug}.json`).then((r) => r.json()).then(setEp)
  }, [])
  if (ep) return <Episode ep={ep} />
  return (
    <ul className="space-y-5 mb-16">
      {eps.map((e) => (
        <li key={e.slug}>
          <a href={`/listen?e=${e.slug}`} className="text-[18px] underline">{e.title}</a>
          <p className="text-[14px] text-neutral-500">{host(e.url)} · {Math.round(e.duration / 60)} min · {e.date}</p>
        </li>
      ))}
    </ul>
  )
}

function Episode({ ep }: { ep: Ep }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [sleep, setSleep] = useState(0)
  const sleepAt = useRef(0)

  // words inside a paragraph are timed by their length, with a little extra for the pause after punctuation
  const words = useMemo(() => ep.paras.map((p) => {
    const ws = p.text.split(' '), w = ws.map((x) => x.length + 2 + (/[.!?]["')]?$/.test(x) ? 8 : /[,;:]$/.test(x) ? 4 : 0))
    const sum = w.reduce((a, b) => a + b, 0)
    let c = 0
    return ws.map((text, i) => { const start = p.t + (p.d * c) / sum; c += w[i]; return { text, start } })
  }), [ep])
  const starts = useMemo(() => words.flat().map((w) => w.start), [words])

  useEffect(() => {
    const a = audio.current!
    a.currentTime = +(store('listen:' + ep.slug) || 0)
    const r = +(store('listen:rate') || 1)
    a.playbackRate = r; setRate(r)
    const ms = navigator.mediaSession
    if (ms) {
      ms.metadata = new MediaMetadata({ title: ep.title, artist: host(ep.url), album: 'shubham.lol/listen' })
      ms.setActionHandler('play', () => a.play())
      ms.setActionHandler('pause', () => a.pause())
      ms.setActionHandler('seekbackward', () => (a.currentTime -= 15))
      ms.setActionHandler('seekforward', () => (a.currentTime += 30))
      ms.setActionHandler('seekto', (d) => (a.currentTime = d.seekTime!))
    }
    // highlight the spoken word and dim the other paragraphs; plain DOM so thousands of words don't re-render
    let cur = -1, raf = 0, saved = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      let lo = 0, hi = starts.length - 1
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= a.currentTime) lo = m; else hi = m - 1 }
      if (lo === cur) return
      document.querySelector(`[data-w="${cur}"]`)?.classList.remove('lw')
      const el = document.querySelector(`[data-w="${lo}"]`)
      el?.classList.add('lw')
      const p = el?.parentElement
      if (p && !p.classList.contains('lp')) {
        document.querySelector('.lp')?.classList.remove('lp')
        p.classList.add('lp')
      }
      cur = lo
      const r = el?.getBoundingClientRect()
      if (r && !a.paused && (r.top < 90 || r.bottom > innerHeight - 190)) el!.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
    tick()
    const time = () => {
      setT(a.currentTime)
      if (Math.abs(a.currentTime - saved) > 5) { saved = a.currentTime; store('listen:' + ep.slug, String(saved)) }
      if (sleepAt.current && Date.now() > sleepAt.current) { a.pause(); sleepAt.current = 0; setSleep(0) }
    }
    a.addEventListener('timeupdate', time)
    return () => { cancelAnimationFrame(raf); a.removeEventListener('timeupdate', time) }
  }, [ep, starts])

  const a = () => audio.current!
  const seek = (s: number) => { a().currentTime = Math.max(0, Math.min(ep.duration, s)); setT(a().currentTime) }
  const nextRate = () => { const r = RATES[(RATES.indexOf(rate) + 1) % RATES.length]; a().playbackRate = r; setRate(r); store('listen:rate', String(r)) }
  const nextSleep = () => {
    const s = SLEEPS[(SLEEPS.indexOf(sleep) + 1) % SLEEPS.length]
    setSleep(s)
    sleepAt.current = s > 0 ? Date.now() + s * 60000 : 0
  }
  let n = 0

  return (
    <div className="pb-48">
      <a href="/listen" className="text-[14px] text-neutral-500 underline">← all episodes</a>
      <h2 className="text-[26px] font-extrabold leading-tight mt-3">{ep.title}</h2>
      <p className="text-[14px] text-neutral-500 mb-6">
        <a href={ep.url} target="_blank" rel="noopener noreferrer" className="underline">{host(ep.url)}</a> · {Math.round(ep.duration / 60)} min
      </p>
      <div className="writing-body listen-text">
        {words.map((ws, i) => (
          <p key={i}>
            {ws.map((w) => { const k = n++; return <span key={k} data-w={k} onClick={() => { seek(w.start); a().play() }}>{w.text} </span> })}
          </p>
        ))}
      </div>

      <audio ref={audio} src={ep.audio} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); store('listen:' + ep.slug, '0') }} />
      <div className="fixed inset-x-0 bottom-0 bg-[var(--bg)] border-t border-neutral-200 dark:border-neutral-800 px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))]">
        <div className="max-w-[46rem] mx-auto">
          <input type="range" min={0} max={ep.duration} step={1} value={t} onChange={(e) => seek(+e.target.value)} aria-label="position"
            className="w-full h-1 accent-current cursor-pointer" style={{ background: `linear-gradient(to right, var(--fg) ${(t / ep.duration) * 100}%, color-mix(in srgb, var(--fg) 15%, transparent) 0)` }} />
          <div className="flex justify-between text-[13px] text-neutral-500 tabular-nums"><span>{clock(t)}</span><span>-{clock(ep.duration - t)}</span></div>
          <div className="flex items-center justify-between text-[16px] font-bold mt-1 select-none">
            <button onClick={nextSleep} className="w-16 text-left cursor-pointer" aria-label="sleep timer">{sleep === 0 ? 'sleep' : sleep < 0 ? 'end' : `${sleep}m`}</button>
            <button onClick={() => seek(t - 15)} className="cursor-pointer" aria-label="back 15 seconds">−15</button>
            <button onClick={() => (playing ? a().pause() : a().play())} aria-label={playing ? 'pause' : 'play'}
              className="w-14 h-14 rounded-full bg-[var(--fg)] text-[var(--bg)] grid place-items-center cursor-pointer">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">{playing ? <path d="M6 4h4v16H6zM14 4h4v16h-4z" /> : <path d="M7 4l13 8-13 8z" />}</svg>
            </button>
            <button onClick={() => seek(t + 30)} className="cursor-pointer" aria-label="forward 30 seconds">+30</button>
            <button onClick={nextRate} className="w-16 text-right cursor-pointer tabular-nums" aria-label="speed">{rate}×</button>
          </div>
        </div>
      </div>
    </div>
  )
}
