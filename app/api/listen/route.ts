// GET: {id: blob path} for every narrated link (id = 16 hex of sha1(url); files are <path>.mp3 + <path>.json,
// path = listen/<id>-<voice>-<minutes>m).
// POST {url, title, voice?}: narrate one saved link and cache it in Vercel Blob, so anyone can play it after.
// Only the owner can make audio (x-listen-key = LISTEN_KEY), max DAILY per 24h; playback is plain public blob reads.
// Pipeline: r.jina.ai page → Claude Haiku keeps just the article (and the author's stated pronouns) → Grok voice per
// paragraph (OpenRouter) → one mp3. `voice` re-voices an existing link, reusing its text; `recheck` looks up a
// neutral-voiced link's author on their site's about page.
import { del, list, put } from '@vercel/blob'
import { createHash } from 'node:crypto'

export const maxDuration = 300
const DAILY = +(process.env.LISTEN_DAILY || 25), MAX_CHARS = 80000 // LISTEN_DAILY lifts the cap for a one-off backfill
const OR = 'https://openrouter.ai/api/v1'
// Grok voices: the author's own pronouns pick one, never a guess from the name; not stated → neutral
const VOICE = { she: 'eve', he: 'rex', unknown: 'sal' }
const VOICES = ['ara', 'eve', 'rex', 'leo', 'sal']
const IMG = /^!\[[^\]]*\]\(\S+\)$/ // an image block: shown in the read-along, never spoken
const auth = () => ({ authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' })
const idOf = (url: string) => createHash('sha1').update(url).digest('hex').slice(0, 16)

// the blob listing is the index: no shared file to go stale or race. A re-voice writes new paths, so no stale CDN copies.
async function narrated() {
  const all: { id: string; path: string; url: string; at: Date }[] = []
  let cursor: string | undefined
  do {
    const r = await list({ prefix: 'listen/', cursor, limit: 1000 })
    for (const b of r.blobs) if (b.pathname.endsWith('.json')) all.push({ id: b.pathname.slice(7, 23), path: b.pathname.slice(0, -5), url: b.url, at: b.uploadedAt })
    cursor = r.hasMore ? r.cursor : undefined
  } while (cursor)
  const latest = new Map<string, (typeof all)[0]>()
  for (const b of all) if (!latest.has(b.id) || latest.get(b.id)!.at < b.at) latest.set(b.id, b)
  return { all, latest }
}

export async function GET() {
  const { latest } = await narrated()
  return Response.json(Object.fromEntries([...latest].map(([id, b]) => [id, b.path])), { headers: { 'cache-control': 'public, s-maxage=20, stale-while-revalidate=60' } })
}

// grok returns constant-bitrate mp3: duration is bytes over the bitrate in the first frame header
const KBPS = [[0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]]
const seconds = (b: Buffer) => { if (!b.length) return 0; const i = b.indexOf(0xff); const v1 = (b[i + 1] >> 3) & 1; return (b.length * 8) / (KBPS[v1][b[i + 2] >> 4] * 1000) }

async function article(url: string, title0?: string) {
  // the reader rate-limits bursts: retry, and a failed model call is an error, not "no article"
  let md = ''
  for (let tries = 0; tries < 4 && !md; tries++) {
    const r = await fetch('https://r.jina.ai/' + url)
    if (r.ok) md = await r.text(); else await new Promise((s) => setTimeout(s, 4000 * (tries + 1)))
  }
  if (!md) throw new Error('reader failed')
  const title = title0 || md.match(/^Title: (.*)/m)?.[1].trim() || url
  const clean = await (await fetch(`${OR}/chat/completions`, { method: 'POST', headers: auth(), body: JSON.stringify({
    model: 'anthropic/claude-haiku-5.5', max_tokens: 64000, messages: [{ role: 'user', content: `Below is a web page converted to markdown. Return only the article body, ready to be read aloud and shown as text.
- Start with one line: AUTHOR: <name or unknown> | <she, he, they or unknown>. The pronoun must come from the page itself (the author's bio, an "about" line, or pronouns other text uses for the author). Never infer it from the name; if the page doesn't say, write unknown.
- Keep the author's words exactly; never summarize, reword or add anything.
- Drop navigation, menus, bylines/dates repeated from the header, share/subscribe prompts, comments, related posts, footers, footnote markers like [1], and URLs outside images.
- Keep the article's images, plots, charts and figures where they appear, each as its own block: ![its caption or alt text](image url). Drop decorative ones (logos, avatars, icons, buttons).
- Remove markdown syntax (links become their text, no ** or _). Code blocks and tables: drop them. Footnotes at the end: drop them.
- One paragraph per block, blocks separated by one blank line. Section headings go on their own line starting with "# ".
- If there is no readable article (a login wall, an app, a video page), return just the AUTHOR line and then NONE.

${md.split(/\nMarkdown Content:\n/)[1] || md}` }] }) })).json()
  if (!clean.choices) throw new Error('cleanup failed: ' + JSON.stringify(clean.error || clean).slice(0, 120))
  const out: string = clean.choices[0].message?.content?.trim() || 'NONE'
  const head = out.match(/^AUTHOR: *(.*?) *\| *(\w+)/)
  const text = out.replace(/^AUTHOR:.*\n?/, '').trim()
  if (!text || text === 'NONE') return null
  let total = 0
  const kept = text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => /[a-z]{2}/i.test(p) || IMG.test(p)).filter((p) => (total += IMG.test(p) ? 0 : p.length) <= MAX_CHARS)
  return { title, author: head && head[1] !== 'unknown' ? head[1] : '', pronoun: head?.[2]?.toLowerCase() || 'unknown', kept }
}

// not stated in the article: the author's own "about" page on the same site may say (explicit text only)
async function aboutPronoun(url: string, author: string) {
  try {
    const r = await fetch('https://r.jina.ai/' + new URL(url).origin + '/about')
    if (!r.ok) return 'unknown'
    const page = (await r.text()).slice(0, 30000)
    const a = await (await fetch(`${OR}/chat/completions`, { method: 'POST', headers: auth(), body: JSON.stringify({ model: 'anthropic/claude-haiku-5.5', max_tokens: 5, messages: [{ role: 'user', content: `This is the "about" page of the site where ${author || 'an author'} wrote an essay. Which pronouns does this page itself use for that author? Only explicit text counts ("she writes", "his work", "pronouns: she/her"); never infer from a name or photo. If it's not about that author or doesn't say, answer unknown. Reply with one word: she, he, they or unknown.\n\n${page}` }] }) })).json()
    return /^(she|he|they)\b/i.exec(a.choices?.[0]?.message?.content?.trim() || '')?.[1].toLowerCase() || 'unknown'
  } catch { return 'unknown' }
}

export async function POST(req: Request) {
  if (!process.env.LISTEN_KEY || req.headers.get('x-listen-key') !== process.env.LISTEN_KEY) return Response.json({ error: 'only shubham can narrate new links' }, { status: 403 })
  const body = await req.json()
  const { url, title: title0, recheck } = body
  let pick: string | undefined = body.voice
  if (pick && !VOICES.includes(pick)) return Response.json({ error: 'unknown voice' }, { status: 400 })
  const id = idOf(url), { all, latest } = await narrated(), have = latest.get(id)
  const old = have && (await (await fetch(have.url)).json())
  // recheck: an existing link on the neutral voice gets its author's about page checked, and re-voiced if it says
  let found = ''
  if (recheck && old && !pick && (old.pronoun || 'unknown') === 'unknown') {
    found = await aboutPronoun(url, old.author || '')
    if (found === 'she' || found === 'he') pick = VOICE[found]
  }
  if (have && (!pick || pick === old.voice)) return Response.json({ id, path: have.path })
  if (all.filter((b) => Date.now() - +new Date(b.at) < 864e5).length >= DAILY) return Response.json({ error: `daily cap of ${DAILY} reached` }, { status: 429 })

  let art
  try { art = old ? { title: old.title, author: old.author || '', pronoun: old.pronoun || 'unknown', kept: old.paras.map((p: { text: string }) => p.text) as string[] } : await article(url, title0) }
  catch (e) { return Response.json({ error: String(e) }, { status: 502 }) }
  if (!art) return Response.json({ error: 'no article text on that page' }, { status: 422 })
  const { title, author, kept } = art
  let pronoun = found || art.pronoun
  if (!old && pronoun === 'unknown') pronoun = await aboutPronoun(url, author)
  const voice: string = pick || VOICE[pronoun as keyof typeof VOICE] || VOICE.unknown

  // one call per paragraph (6 at a time) so each paragraph's start time is exact
  const audio: Buffer[] = []
  let next = 0
  try {
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < kept.length) {
        const i = next++
        if (IMG.test(kept[i])) { audio[i] = Buffer.alloc(0); continue }
        for (let tries = 0; ; tries++) {
          const r = await fetch(`${OR}/audio/speech`, { method: 'POST', headers: auth(), body: JSON.stringify({ model: 'x-ai/grok-voice-tts-1.0', voice, input: kept[i].replace(/^# /, ''), response_format: 'mp3' }) })
          if (r.ok) { audio[i] = Buffer.from(await r.arrayBuffer()); break }
          if (tries === 2) throw new Error(`voice failed: ${r.status}`)
        }
      }
    }))
  } catch (e) { return Response.json({ error: String(e) }, { status: 502 }) }
  let t = 0
  const timed = kept.map((text, i) => { const d = seconds(audio[i]); const p = { t: +t.toFixed(2), d: +d.toFixed(2), text }; t += d; return p })

  const path = `listen/${id}-${voice}-${Math.max(1, Math.round(t / 60))}m` // minutes in the name: the links list shows it without opening the file
  const mp3 = await put(`${path}.mp3`, Buffer.concat(audio), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'audio/mpeg' })
  const ep = { url, title, author, pronoun, voice, audio: mp3.url, duration: Math.round(t), paras: timed }
  await put(`${path}.json`, JSON.stringify(ep), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' })
  if (have && have.path !== path) await del([have.url, have.url.replace(/\.json$/, '.mp3')])
  return Response.json({ id, path })
}
