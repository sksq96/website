'use client'

import { useEffect, useState } from 'react'
import { ListenButton } from './listen'
import path from './curated.json'

const BLOB = 'https://4bftvqgl7hgk7ca8.public.blob.vercel-storage.com'
const idOf = async (url: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(url)))].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('')

// "download for offline": every step's audio, text and read-along page (plus the pages' code) into the browser's
// 'offline' cache, which public/sw.js serves with no network (for a flight)
function Offline({ urls }: { urls: string[] }) {
  const [state, setState] = useState('')
  // on open: how many of the narrated steps are already saved (new narrations since the last download show as missing)
  useEffect(() => {
    (async () => {
      if (!(await navigator.serviceWorker?.getRegistration())) return
      const cache = await caches.open('offline'), r = await fetch('/api/listen').catch(() => cache.match('/api/listen'))
      const index: Record<string, string> = r ? await r.json() : {}
      let have = 0, can = 0
      for (const u of urls) { const id = await idOf(u); if (index[id]) { can++; if (await cache.match(`/l/${id}`)) have++ } }
      if (have) setState(have === can ? `saved for offline ✓ · ${have} reads` : `${have} of ${can} saved for offline · tap to get the rest`)
    })()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const run = async () => {
    try {
      await navigator.serviceWorker.register('/sw.js')
      await navigator.storage?.persist?.()
      const cache = await caches.open('offline')
      const keep = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} ${u}`); await cache.put(u, new Response(await r.blob(), { headers: r.headers })); return (await cache.match(u))! }
      // a page, and the scripts and styles it loads
      const page = async (u: string) => {
        const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} ${u}`)
        const html = await r.text()
        for (const k of new Set([u, r.url])) await cache.put(k, new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }))
        for (const a of new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1]))) if (!(await cache.match(a))) await keep(a)
      }
      const index: Record<string, string> = await (await keep('/api/listen')).json()
      await keep('/api/links?all=1'); await page('/links')
      // the site's fonts (Google Fonts css and its font files), so the read-along looks the same in the air
      const css = await (await keep(document.querySelector<HTMLLinkElement>('link[href^="https://fonts.googleapis.com"]')!.href)).text()
      for (const f of new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com[^)]+)\)/g)].map((m) => m[1]))) if (!(await cache.match(f))) await keep(f)
      let done = 0, mb = 0, saved = 0
      for (const u of urls) {
        const id = await idOf(u), p = index[id]
        setState(`downloading ${done + 1} of ${urls.length} · ${mb} MB`)
        if (p) {
          saved++
          if (!(await cache.match(`${BLOB}/${p}.mp3`))) await keep(`${BLOB}/${p}.mp3`)
          mb += Math.round(((await (await cache.match(`${BLOB}/${p}.mp3`))!.blob()).size) / 1e6)
          await keep(`${BLOB}/${p}.json`); await page(`/l/${id}`)
        }
        done++
      }
      setState(`saved for offline ✓ · ${saved} reads · ${mb} MB`)
    } catch (e) { setState(`download stopped (${String(e).slice(0, 80)}): tap to resume`) }
  }
  return <button onClick={run} className="text-[15px] underline text-neutral-500 hover:text-[var(--fg)] cursor-pointer">{state || '⤓ download for offline'}</button>
}

// minds: a listening path through one field: parts go from the big frame to concrete evidence, every step narrated (▶),
// and a year-by-year note on how the ideas moved
type Step = { url: string; title: string; author: string; written: string; min: number; why: string }
type Part = { title: string; why: string; steps: Step[] }
type Path = { intro: string; parts: Part[]; years: { year: string; text: string }[] }

const hrs = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`)

export default function Curated() {
  const p = path as Path
  const total = p.parts.flatMap((x) => x.steps).reduce((s, x) => s + x.min, 0)
  let n = 0
  return (
    <div>
      <p className="text-[15px] text-neutral-500 mt-1 mb-4">{p.parts.flatMap((x) => x.steps).length} reads · {hrs(total)} · <Offline urls={p.parts.flatMap((x) => x.steps.map((s) => s.url))} /></p>
      <p className="text-[17px] leading-[1.5] mb-10">{p.intro}</p>

      {p.parts.map((part, pi) => (
        <section key={pi} className={`mb-10 ${pi ? 'pt-8 border-t border-neutral-300 dark:border-neutral-700' : ''}`}>
          <p className="text-[13px] text-neutral-500 tracking-wide uppercase">part {pi + 1} · {hrs(part.steps.reduce((s, x) => s + x.min, 0))}</p>
          <h3 className="font-bold text-[20px] leading-tight mt-1">{part.title}</h3>
          <p className="text-[15px] text-neutral-500 leading-snug mt-1 mb-4">{part.why}</p>
          {part.steps.map((s) => (
            <div key={s.url} className="link-row py-[14px] flex gap-3 items-start">
              <span className="w-6 shrink-0 pt-[3px] text-[13px] text-neutral-500 tabular-nums">{++n}</span>
              <div className="min-w-0 flex-1">
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-[17px] leading-snug break-words underline decoration-neutral-400 dark:decoration-neutral-600 hover:decoration-current">{s.title}</a>
                <div className="text-[15px] text-neutral-500 leading-snug">{s.author} · {s.written}</div>
                <div className="text-[15px] leading-snug mt-0.5">{s.why}</div>
              </div>
              <ListenButton url={s.url} title={s.title} />
            </div>
          ))}
        </section>
      ))}

      <section className="pt-8 border-t border-neutral-300 dark:border-neutral-700">
        <h3 className="font-bold text-[20px] leading-tight mb-4">How the ideas moved</h3>
        {p.years.map((y) => (
          <div key={y.year} className="flex gap-4 mb-4">
            <span className="w-12 shrink-0 font-bold tabular-nums">{y.year}</span>
            <p className="text-[16px] leading-[1.5]">{y.text}</p>
          </div>
        ))}
      </section>
    </div>
  )
}
