// GET: ids (sha1 of the url, 16 hex) of every narrated link. POST {url}: narrate one saved link and cache it in Vercel Blob, so anyone can play it after.
// Only the owner can make new audio (x-listen-key = LISTEN_KEY), max DAILY per 24h; playback is plain public blob reads.
// Pipeline: r.jina.ai page → Claude Haiku keeps just the article → Grok voice per paragraph (OpenRouter) → one mp3.
import { list, put } from '@vercel/blob'
import { createHash } from 'node:crypto'

export const maxDuration = 300
const DAILY = 25, MAX_CHARS = 80000
const OR = 'https://openrouter.ai/api/v1'
const auth = () => ({ authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' })
const idOf = (url: string) => createHash('sha1').update(url).digest('hex').slice(0, 16)

// the blob listing is the index: no shared file to go stale or race
async function narrated() {
  const out: { id: string; at: Date }[] = []
  let cursor: string | undefined
  do {
    const r = await list({ prefix: 'listen/', cursor, limit: 1000 })
    for (const b of r.blobs) if (b.pathname.endsWith('.json')) out.push({ id: b.pathname.slice(7, -5), at: b.uploadedAt })
    cursor = r.hasMore ? r.cursor : undefined
  } while (cursor)
  return out
}

export async function GET() {
  return Response.json((await narrated()).map((b) => b.id), { headers: { 'cache-control': 'public, s-maxage=20, stale-while-revalidate=60' } })
}

// grok returns constant-bitrate mp3: duration is bytes over the bitrate in the first frame header
const KBPS = [[0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]]
const seconds = (b: Buffer) => { const i = b.indexOf(0xff); const v1 = (b[i + 1] >> 3) & 1; return (b.length * 8) / (KBPS[v1][b[i + 2] >> 4] * 1000) }

export async function POST(req: Request) {
  if (!process.env.LISTEN_KEY || req.headers.get('x-listen-key') !== process.env.LISTEN_KEY) return Response.json({ error: 'only shubham can narrate new links' }, { status: 403 })
  const { url, title: title0 } = await req.json()
  const id = idOf(url), done = await narrated()
  if (done.some((b) => b.id === id)) return Response.json({ id })
  if (done.filter((b) => Date.now() - +new Date(b.at) < 864e5).length >= DAILY) return Response.json({ error: `daily cap of ${DAILY} reached` }, { status: 429 })

  const md = await (await fetch('https://r.jina.ai/' + url)).text()
  const title = title0 || md.match(/^Title: (.*)/m)?.[1].trim() || url
  const clean = await (await fetch(`${OR}/chat/completions`, { method: 'POST', headers: auth(), body: JSON.stringify({
    model: 'anthropic/claude-haiku-5.5', max_tokens: 64000, messages: [{ role: 'user', content: `Below is a web page converted to markdown. Return only the article body, ready to be read aloud and shown as text.
- Keep the author's words exactly; never summarize, reword or add anything.
- Drop navigation, menus, bylines/dates repeated from the header, share/subscribe prompts, comments, related posts, footers, image and figure captions, footnote markers like [1], and URLs.
- Remove markdown syntax (links become their text, no ** or _). Code blocks and tables: drop them. Footnotes at the end: drop them.
- One paragraph per block, blocks separated by one blank line. Section headings go on their own line starting with "# ".
- If there is no readable article (a login wall, an app, a video page), return exactly NONE.

${md.split(/\nMarkdown Content:\n/)[1] || md}` }] }) })).json()
  const text: string = clean.choices?.[0]?.message?.content?.trim() || 'NONE'
  if (text === 'NONE') return Response.json({ error: 'no article text on that page' }, { status: 422 })
  const paras = text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => /[a-z]{2}/i.test(p))
  let total = 0
  const kept = paras.filter((p) => (total += p.length) <= MAX_CHARS)

  // one call per paragraph (6 at a time) so each paragraph's start time is exact
  const audio: Buffer[] = []
  let next = 0
  try {
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < kept.length) {
      const i = next++
      for (let tries = 0; ; tries++) {
        const r = await fetch(`${OR}/audio/speech`, { method: 'POST', headers: auth(), body: JSON.stringify({ model: 'x-ai/grok-voice-tts-1.0', voice: 'rex', input: kept[i].replace(/^# /, ''), response_format: 'mp3' }) })
        if (r.ok) { audio[i] = Buffer.from(await r.arrayBuffer()); break }
        if (tries === 2) throw new Error(`voice failed: ${r.status}`)
      }
    }
  }))
  } catch (e) { return Response.json({ error: String(e) }, { status: 502 }) }
  let t = 0
  const timed = kept.map((text, i) => { const d = seconds(audio[i]); const p = { t: +t.toFixed(2), d: +d.toFixed(2), text }; t += d; return p })

  const mp3 = await put(`listen/${id}.mp3`, Buffer.concat(audio), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'audio/mpeg' })
  const ep = { url, title, audio: mp3.url, duration: Math.round(t), paras: timed }
  await put(`listen/${id}.json`, JSON.stringify(ep), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' })
  return Response.json({ id })
}
