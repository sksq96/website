// GET: {id: blob path} for every narrated link (id = 16 hex of sha1(url); files are <path>.mp3 + <path>.json,
// path = listen/<id>-<voice>-<stamp>-<minutes>m).
// POST {url, title, voice?}: narrate one saved link and cache it in Vercel Blob, so anyone can play it after.
// Only the owner can make audio (x-listen-key = LISTEN_KEY), max DAILY per 24h; playback is plain public blob reads.
// Pipeline: r.jina.ai page → Claude Haiku keeps just the article (and the author's stated pronouns) → Grok voice per
// paragraph (OpenRouter) → one mp3. `voice` re-voices an existing link, reusing its text; `recheck` looks up a
// neutral-voiced link's author (Wikipedia, their site's about page) and re-voices it if a bio states pronouns;
// `outline` adds (refreshes) the hyperlinks, and numbered sections with a tl;dr and side labels for each idea-sized block to an existing link.
import { copy, del, list, put } from '@vercel/blob'
import { createHash } from 'node:crypto'

export const maxDuration = 300
const DAILY = +(process.env.LISTEN_DAILY || 25), MAX_CHARS = 80000 // LISTEN_DAILY lifts the cap for a one-off backfill
const OR = 'https://openrouter.ai/api/v1'
// Grok voices: stated pronouns/bio when present, else standard male/female from a clear author name; unknown/ambiguous → neutral
const POOL: Record<string, string[]> = { she: ['eve', 'ara'], he: ['rex', 'leo'], unknown: ['sal'] }
// a fixed pick from the pool per link, so essays by the same kind of author don't all sound alike
const voiceFor = (pronoun: string, id: string) => { const p = POOL[pronoun] || POOL.unknown; return p[parseInt(id.slice(0, 6), 16) % p.length] }
const VOICES = ['ara', 'eve', 'rex', 'leo', 'sal']
// pronouns Shubham has told us, by X handle or author name (pseudonymous authors the page doesn't say for)
const KNOWN: Record<string, string> = { repligate: 'she', janus: 'she', 'j⧉nus': 'she' }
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

export async function GET(req: Request) {
  const { latest } = await narrated()
  // ?feed=1: every narrated essay's card with its picked paragraphs (the feed tab)
  if (new URL(req.url).searchParams.has('feed')) {
    const faces = new Map((await list({ prefix: 'faces/', limit: 1000 })).blobs.map((b) => [b.pathname.slice(6, -4), b.url]))
    const eps = await Promise.all([...latest].map(([id, b]) => fetch(b.url).then((r) => r.json()).then((e) => e.card?.picks?.length ? { id, url: e.url, title: e.title, ...e.card, face: faces.get(e.card.x.toLowerCase()) || '', paras: e.card.picks.map((i: number) => ({ text: e.paras[i].text, t: e.paras[i].t })) } : null).catch(() => null)))
    return Response.json(eps.filter(Boolean), { headers: { 'cache-control': 'public, s-maxage=300, stale-while-revalidate=86400' } })
  }
  return Response.json(Object.fromEntries([...latest].map(([id, b]) => [id, b.path])), { headers: { 'cache-control': 'public, s-maxage=20, stale-while-revalidate=60' } })
}

// grok returns constant-bitrate mp3: duration is bytes over the bitrate in the first frame header
const KBPS = [[0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]]
const seconds = (b: Buffer) => { if (!b.length) return 0; const i = b.indexOf(0xff); const v1 = (b[i + 1] >> 3) & 1; return (b.length * 8) / (KBPS[v1][b[i + 2] >> 4] * 1000) }

// the reader rate-limits bursts: retry
// html: the page as a browser rendered it (the skill's fallback for pages the reader can't load)
async function reader(url: string, raw = false, html = ''): Promise<string> {
  // arXiv: the full paper (its html version, or the pdf when it has none), not the abstract page
  const ax = !raw && url.match(/arxiv\.org\/(?:abs|pdf|html)\/(\d+\.\d+)/)
  if (ax) {
    const md = await reader(`https://arxiv.org/html/${ax[1]}`, true).catch(() => '')
    if (md && !/returned error 4\d\d/.test(md)) return md
    // the reader is sometimes blocked from arXiv (others' traffic): read the html version's headings and paragraphs ourselves
    const r = await fetch(`https://arxiv.org/html/${ax[1]}`)
    if (!r.ok) return reader(`https://arxiv.org/pdf/${ax[1]}`, true)
    const h = (await r.text()).split(/class="ltx_bibliography/)[0]
    const txt = (s: string) => s.replace(/<math[\s\S]*?<\/math>/g, '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
    const body = [...h.matchAll(/<(h[2-4]|p)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(([, t, s]) => txt(s) && (t[0] === 'h' ? '## ' : '') + txt(s)).filter((x) => x && !x.startsWith('Content selection saved'))
    return `Title: ${txt(h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] || '')}\n\nMarkdown Content:\n${body.join('\n\n')}`
  }
  // a post on X: the reader gets a login wall, so read it through FxTwitter (free, public): the full text of long posts
  // and X articles, the quoted post, and its images
  const xs = url.match(/^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/\w+\/status\/(\d+)/)
  if (xs) {
    const t = (await (await fetch(`https://api.fxtwitter.com/status/${xs[1]}`)).json()).tweet
    if (!t) throw new Error('reader failed')
    const img = (m?: { all?: { type: string; url: string }[] }) => (m?.all || []).filter((x) => x.type === 'photo').map((x) => `![](${x.url})`)
    const art = t.article && [t.article.title && `# ${t.article.title}`, ...(t.article.content?.blocks || []).map((b: { text?: string }) => b.text)].filter(Boolean).join('\n\n')
    const text = art || t.text || ''
    const q = t.quote && [`Quoting ${t.quote.author.name} (@${t.quote.author.screen_name}):`, ...t.quote.text.split(/\n+/).map((l: string) => '> ' + l), ...img(t.quote.media)].join('\n\n')
    const head = t.article?.title || text.split(/(?<=[.!?])\s|\n/)[0]
    return `Title: ${head.length > 90 ? head.slice(0, 87).replace(/\s\S*$/, '') + '…' : head}\n\nMarkdown Content:\nBy ${t.author.name} (@${t.author.screen_name}), ${t.created_at}. Bio: ${t.author.description || ''}\n\n${text.split(/\n+/).join('\n\n')}\n\n${img(t.media).join('\n\n')}\n\n${q || ''}`
  }
  // a PDF in a GitHub repo: its page is a viewer, the file itself is on raw.githubusercontent.com
  url = url.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/(.+\.pdf)$/i, 'https://raw.githubusercontent.com/$1/$2')
  const u = new URL(url) // tracking params only get in the reader's way
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref_src)/.test(k)) u.searchParams.delete(k)
  url = u.toString()
  let md = ''
  for (let tries = 0; tries < 4 && !md; tries++) {
    // WeChat shows the reader a captcha: fetch the page as WeChat's in-app browser and hand the reader the html
    const r = html ? await fetch('https://r.jina.ai/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, html }) })
      : /^https:\/\/mp\.weixin\.qq\.com\//.test(url)
      ? await fetch('https://r.jina.ai/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, html: await (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47' } })).text() }) })
      : await fetch('https://r.jina.ai/' + url)
    // 451: the publisher asked the reader not to fetch its pages; respect that rather than work around it
    if (r.status === 451) throw new Error('opted out: this publisher blocks automated reading')
    if (r.ok) md = await r.text(); else await new Promise((s) => setTimeout(s, 4000 * (tries + 1)))
  }
  if (!md) throw new Error('reader failed')
  // the reader's article-finder sometimes leaves the figures out (anthropic.com's): when the whole page has clearly more
  // images, take the whole page; the cleanup drops its menus and footers
  if (html) {
    const all = await (await fetch('https://r.jina.ai/', { method: 'POST', headers: { 'content-type': 'application/json', 'x-respond-with': 'markdown' }, body: JSON.stringify({ url, html }) })).text().catch(() => '')
    const n = (s: string) => s.split('![').length
    if (n(all) > n(md) + 2) md = all
  }
  return md
}

// the page's own shape, found again in the cleaned (and narrated) paragraphs, so the read-along can show it without
// touching the audio: hyperlinks [{p: paragraph, text, href}], and fmt [{p, c: character offset, n?: length, k, m?}] for
// where each of its paragraphs (k p), bullets (li), numbered items (ol, number m), quotes (q) and bold/italic runs (b, i) fall
function shape(md: string, paras: string[]) {
  const fmt: { p: number; c: number; n?: number; k: string; m?: string }[] = []
  const plain = (t: string) => t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim()
  const find = (t: string, from: number) => { for (let q = from; q < paras.length && q < from + 25; q++) { const c = IMG.test(paras[q]) ? -1 : paras[q].indexOf(t); if (c >= 0) return [q, c] } }
  let q0 = 0, blank = true
  for (const line of md.split('\n')) {
    const m = line.match(/^\s*(?:([-*+•])|(\d+)[.)]|(>))\s+(.*)/), t = plain(m ? m[4] : line), was = blank
    blank = !line.trim()
    if (/^\s*#/.test(line) || t.split(' ').length < 3 || (!m && !was)) continue
    const hit = find(t.split(' ').slice(0, 6).join(' '), q0)
    if (!hit) continue
    let [q, c] = hit, k = m?.[1] ? 'li' : m?.[2] ? 'ol' : m?.[3] ? 'q' : 'p'
    q0 = q
    if (!/[\p{L}\p{N}]/u.test(paras[q].slice(0, c))) c = 0 // only ** or a quote mark before it: it starts the paragraph
    const num = paras[q].slice(0, c).match(/\d+[.)]\s*$/) // the cleanup kept the "3." in the text
    if (num) { c -= num[0].length; k = 'p' }
    if (k === 'p' && c === 0) continue
    fmt.push({ p: q, c, k, ...(k === 'ol' && { m: m![2] }) })
  }
  q0 = 0
  for (const [, , b, i] of md.matchAll(/(\*\*|__)(?!\s)([^\n]{2,200}?)\1|(?<![*\w])[*_](?![\s*_])([^*_\n]{2,100}?)[*_](?![*\w])/g)) {
    const t = plain(b || i), hit = t.length > 2 && find(t, q0)
    if (hit) { q0 = hit[0]; fmt.push({ p: hit[0], c: hit[1], n: t.length, k: b ? 'b' : 'i' }) }
  }
  const out: { p: number; text: string; href: string }[] = []
  let p = 0
  for (const [, text, href] of md.matchAll(/(?<!!)\[([^\]\n]{2,120})\]\((https?:\/\/[^)\s]+)/g)) {
    const t = text.replace(/[*_`]/g, '').trim()
    if (t.split(' ').length > 15 || /^(image|link|here|this)\b/i.test(t)) continue
    for (let q = p; q < paras.length && q < p + 25; q++) if (!IMG.test(paras[q]) && paras[q].includes(t)) { out.push({ p: q, text: t, href }); p = q; break }
  }
  return { links: out, fmt }
}

async function article(url: string, title0?: string, html = '') {
  // a failed model call is an error, not "no article"
  const md = await reader(url, false, html)
  const title = (/^Post by @\w+ on X$/.test(title0 || '') ? '' : title0) || md.match(/^Title: (.*)/m)?.[1].trim() || url
  // long pages get cut short when cleaned in one go, so clean ~12k-character chunks in parallel and join them
  const body = md.split(/\nMarkdown Content:\n/)[1] || md, chunks: string[] = ['']
  for (const block of body.split(/\n\s*\n/)) {
    if (chunks[chunks.length - 1].length > 12000) chunks.push('')
    chunks[chunks.length - 1] += block + '\n\n'
  }
  const rules = `- Keep the author's words exactly; never summarize, shorten, reword or add anything. Return every paragraph of the article text you are given.
- If the article isn't in English, translate it faithfully into natural English instead: every paragraph, nothing summarized or left out.
- Drop navigation, menus, bylines/dates repeated from the header, share/subscribe prompts, comments, related posts, footers, footnote markers like [1], and URLs outside images.
- Keep the article's images, plots, charts and figures where they appear, each as its own block: ![its caption or alt text](image url). Drop decorative ones (logos, avatars, icons, buttons).
- Remove markdown syntax (links become their text, no ** or _). Code blocks and tables: drop them. Footnotes at the end: drop them.
- Math stays math: inline as $...$, and a displayed equation as its own block $$...$$. Write it as clean, standard LaTeX, fixing converter debris such as \\left(\\right. or doubled symbols.
- One paragraph per block, blocks separated by one blank line. Section headings go on their own line starting with "# ".`
  const parts = await Promise.all(chunks.map(async (chunk, i) => {
    const clean = await (await fetch(`${OR}/chat/completions`, { method: 'POST', headers: auth(), body: JSON.stringify({
      model: 'anthropic/claude-haiku-5.5', max_tokens: 32000, messages: [{ role: 'user', content: i === 0
        ? `Below is the start of a web page converted to markdown. Return only the article body, ready to be read aloud and shown as text.
- Start with one line: AUTHOR: <name or unknown> | <she, he, they or unknown>. Use pronouns stated in the page/bio when present; otherwise, if the author has a clearly female or male name, output she or he. Output unknown only if the author is unknown, pseudonymous, genuinely ambiguous, or multiple authors.
- If the article isn't in English, the next line is: TITLE: <its title in English>
${rules}
- If there is no readable article (a login wall, an app, a video page), return just the AUTHOR line and then NONE.

${chunk}`
        : `Below is part ${i + 1} of an article's web page converted to markdown, continuing from the previous part. Return only the article text in it, ready to be read aloud and shown as text (return nothing if this part is only page furniture).
${rules}

${chunk}` }] }) })).json()
    if (!clean.choices) throw new Error('cleanup failed: ' + JSON.stringify(clean.error || clean).slice(0, 120))
    return clean.choices[0].message?.content?.trim() || ''
  }))
  const out = parts.join('\n\n').trim() || 'NONE'
  const head = out.match(/^AUTHOR: *(.*?) *\| *(\w+)/)
  const english = out.match(/^TITLE: *(.+)/m)?.[1].trim()
  // a first part that's all front matter says NONE; the parts after it still hold the article
  const text = out.replace(/^AUTHOR:.*\n?/, '').replace(/^\s*TITLE:.*\n?/, '').replace(/^\s*NONE\b/, '').trim()
  if (!text) return null
  let total = 0
  const kept = text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => /[a-z]{2}/i.test(p) || IMG.test(p)).filter((p) => (total += IMG.test(p) ? 0 : p.length) <= MAX_CHARS)
  return { md, title: english || title, author: head && head[1] !== 'unknown' ? head[1] : '', pronoun: head?.[2]?.toLowerCase() || 'unknown', kept }
}

// short answers: reasoning off, or it spends a small token budget thinking and returns nothing
// web: let it search first (OpenRouter's web plugin)
const ask = async (content: string, web = false) => (await (await fetch(`${OR}/chat/completions`, { method: 'POST', headers: auth(), body: JSON.stringify({ model: 'anthropic/claude-haiku-5.5', max_tokens: web ? 4000 : 1000, reasoning: { effort: 'low' }, ...(web && { plugins: [{ id: 'web', max_results: 5 }] }), messages: [{ role: 'user', content }] }) })).json()).choices?.[0]?.message?.content?.trim() || ''
// the answer's last word: it sometimes explains first
const lastPronoun = (a: string) => /\b(she|he|they|unknown)\W*$/i.exec(a)?.[1].toLowerCase() || 'unknown'

// who wrote it, for links narrated before the author was recorded
async function authorOf(url: string) {
  const md = await fetch('https://r.jina.ai/' + url).then((r) => (r.ok ? r.text() : '')).catch(() => '')
  if (!md) return ''
  // the reader's header lines (title, source url) help name a personal site's owner
  const a = await ask(`Who wrote this essay? Use the byline, the site it's on (a personal site's owner), or how the author describes themself. Reply with the author's full name only (comma-separated if several), or unknown.\n\n${md.slice(0, 6000)}\n…\n${md.slice(-3000)}`)
  const n = a.replace(/[*_]/g, '').trim() // a name, not "**unknown**" and a paragraph of reasoning
  return /^unknown/i.test(n) || n.includes('\n') ? '' : n.replace(/^by\s+/i, '')
}

// not stated in the essay: check Wikipedia, their site's about page, or a web bio; if still not stated, infer he/she from a clearly gendered name (unknown only if ambiguous/pseudonymous).
// One answer per author, kept in Blob as authors/<name>-<pronoun> so it's asked once.
async function authorPronoun(author: string, url: string) {
  if (!author || /,| and /.test(author)) return 'unknown' // several authors: no single voice
  const key = `authors/${author.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}-`
  const hit = (await list({ prefix: key, limit: 1 })).blobs[0]
  if (hit) return hit.pathname.slice(key.length)
  const host = new URL(url).hostname, src: string[] = []
  const wiki = await fetch(`https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(author)}`, { headers: { 'user-agent': 'shubham.lol-listen/1.0' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
  const page = Object.values(wiki?.query?.pages || {})[0] as { title?: string; extract?: string } | undefined
  if (page?.extract) src.push(`Wikipedia, "${page.title}": ${page.extract.slice(0, 5000)}`)
  const about = await fetch(`https://r.jina.ai/https://${host}/about`).then((r) => (r.ok ? r.text() : '')).catch(() => '')
  if (about && !/returned error 4\d\d/.test(about)) src.push(`About page of ${host}: ${about.slice(0, 15000)}`)
  let p = !src.length ? 'unknown' : lastPronoun(await ask(`${author} wrote an essay on ${host}. Which pronoun applies to this author (she, he, they, or unknown)? Prefer explicit pronouns in the sources; if none are stated, use the author's name if clearly male or female. Reply with one word: she, he, they or unknown.\n\n${src.join('\n\n')}`))
  // fallback: clearly gendered name or quick bio lookup
  if (p === 'unknown') p = lastPronoun(await ask(`For the author "${author}" (writing at ${host}), what voice gender should be used: she, he, they, or unknown? Use any known public bio or standard first-name gender if clearly male or female; reply unknown only for pseudonyms or genuinely gender-neutral/ambiguous names. Reply with one word: she, he, they or unknown.`))
  if (p === 'unknown') return p // only a stated answer is remembered; unknown is asked again next time
  await put(key + p, p, { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'text/plain' })
  return p
}

// the read-along's map of the essay: sections (the author's own headings when there are any) each with a tl;dr up front,
// and every run of paragraphs about one idea under a short side label. Indices point into paras.
type Outline = { sections: { at: number; title: string; tldr: string }[]; blocks: { at: number; label: string }[] }
async function outline(paras: string[]): Promise<Outline> {
  const numbered = paras.map((p, i) => `[${i}] ${IMG.test(p) ? '(image)' : p}`).join('\n\n')
  const r = await (await fetch(`${OR}/chat/completions`, { method: 'POST', headers: auth(), body: JSON.stringify({ model: 'anthropic/claude-sonnet-5.5', max_tokens: 16000, messages: [{ role: 'user', content: `Here is an essay as numbered paragraphs ("# " starts a heading). Map its structure for a reader.
- sections: if the essay has its own headings, each heading starts a section (at = the heading's index, title = the heading's text). If it has none, split it into 3-8 sections where the argument turns, with short titles in the essay's own terms. The first section starts at 0. tldr: one or two plain sentences saying what the section argues or shows, so the reader knows what's coming. No "the author" or "this section"; just say it.
- blocks: split the whole essay into blocks of consecutive paragraphs that each develop one idea (usually 1-5 paragraphs). label: 2-5 words naming that idea, lowercase. Every section start is also a block start; the first block starts at 0.
Reply with JSON only: {"sections":[{"at":0,"title":"","tldr":""}],"blocks":[{"at":0,"label":""}]}

${numbered}` }] }) })).json()
  const o = JSON.parse(r.choices?.[0]?.message?.content?.match(/\{[\s\S]*\}/)?.[0] || 'null')
  if (!o?.sections?.length || !o?.blocks?.length) throw new Error('outline failed: ' + JSON.stringify(r.error || r).slice(0, 120))
  const ok = (x: { at: number }) => Number.isInteger(x.at) && x.at >= 0 && x.at < paras.length
  return { sections: o.sections.filter(ok), blocks: o.blocks.filter(ok) }
}

// long paragraphs, split for the eye (the words and the audio stay as they are): where in each a new paragraph starts
async function breaks(paras: string[]) {
  const long = paras.map((p, i) => [i, p] as const).filter(([, p]) => !IMG.test(p) && p.split(' ').length > 100)
  if (!long.length) return []
  const r = await (await fetch(`${OR}/chat/completions`, { method: 'POST', headers: auth(), body: JSON.stringify({ model: 'anthropic/claude-sonnet-5.5', max_tokens: 16000, reasoning: { effort: 'low' }, messages: [{ role: 'user', content: `These numbered paragraphs from an essay are too dense to read on a screen. Split each into shorter paragraphs of roughly 40-90 words, breaking only between sentences, where the thought turns. Reply with JSON only: {"<number>": ["the first five words of each sentence that should start a new paragraph", ...]}, copying those words exactly.

${long.map(([i, p]) => `[${i}] ${p}`).join('\n\n')}` }] }) })).json()
  const o: Record<string, string[]> = JSON.parse(r.choices?.[0]?.message?.content?.match(/\{[\s\S]*\}/)?.[0] || '{}')
  // the model writes straight quotes and dashes where the essay has curly ones: compare with those evened out (same length)
  const even = (t = '') => t.replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  return Object.entries(o).flatMap(([i, starts]) => { const q = +i.replace(/\D/g, ''); return (Array.isArray(starts) ? starts : []).map((t) => ({ p: q, c: even(paras[q]).indexOf(even(t).trim()), k: 'p' })) }).filter((x) => x.c > 0)
}

// when each word is actually said: whisper's word timestamps on the paragraph's audio, one time per space-separated
// word of its text (words heard differently are spaced evenly between their neighbours)
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
async function timing(b: Buffer, text: string, t0: number) {
  if (!b.length) return undefined
  const f = new FormData()
  for (const [k, v] of [['model', 'openai/whisper-1'], ['response_format', 'verbose_json'], ['timestamp_granularities[]', 'word']]) f.append(k, v)
  f.append('file', new Blob([new Uint8Array(b)], { type: 'audio/mpeg' }), 'p.mp3')
  const heard: { word: string; start: number }[] = (await (await fetch(`${OR}/audio/transcriptions`, { method: 'POST', headers: { authorization: auth().authorization }, body: f })).json()).words || []
  const toks = text.split(/\s+/).filter(Boolean), at: (number | undefined)[] = toks.map(() => undefined)
  let j = 0
  toks.forEach((x, i) => { const n = norm(x); if (!n) return; for (let k = j; k < j + 6 && k < heard.length; k++) if (norm(heard[k].word) === n) { at[i] = heard[k].start; j = k + 1; return } })
  if (at.filter((x) => x !== undefined).length < toks.length / 3) return undefined // heard something else: keep the estimate
  const d = seconds(b)
  return toks.map((_, i) => {
    if (at[i] !== undefined) return +(t0 + at[i]!).toFixed(2)
    let a = i - 1, z = i + 1
    while (a >= 0 && at[a] === undefined) a--
    while (z < toks.length && at[z] === undefined) z++
    const ta = a < 0 ? 0 : at[a]!, tz = z >= toks.length ? d : at[z]!
    return +(t0 + ta + ((tz - ta) * (i - a)) / (z - a)).toFixed(2)
  })
}

// a feed card (the feed tab on /links): who wrote it, with their X handle and photo when they have one, when, and the
// one or two paragraphs that read best on their own
const json = (t = '') => JSON.parse(t.match(/\{[\s\S]*\}/)?.[0] || '{}')
async function face(h: string) {
  if (!/^\w{1,15}$/.test(h)) return ''
  const k = `faces/${h.toLowerCase()}.jpg`, hit = (await list({ prefix: k, limit: 1 })).blobs[0]
  if (hit) return hit.url
  const r = await fetch(`https://unavatar.io/x/${h}?fallback=false`)
  return r.ok ? (await put(k, Buffer.from(await r.arrayBuffer()), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'image/jpeg' })).url : ''
}
async function card(url: string, title: string, author: string, paras: string[]) {
  const [who, best] = await Promise.all([
    ask(`Who wrote "${title}" (${url})${author ? `, credited to ${author}` : ''}, and when was it published? Search the web. Reply with JSON only: {"name": "the author's name as they write it, or the publication's if unsigned", "x": "the author's own X/Twitter handle without @ if you found it, else empty", "date": "YYYY-MM-DD, or YYYY-MM or YYYY if that's all that's known, else empty"}`, true).then(json),
    fetch(`${OR}/chat/completions`, { method: 'POST', headers: auth(), body: JSON.stringify({ model: 'anthropic/claude-sonnet-5.5', max_tokens: 8000, reasoning: { effort: 'low' }, messages: [{ role: 'user', content: `Here is an essay as numbered paragraphs. Pick the one or two paragraphs that someone scrolling a feed would stop for and fully get with no other context: a complete, striking thought in the author's voice, not a numbered or bulleted item, a setup, a transition, a paragraph that ends leading into a quote or list (\"he said:\"), or anything that leans on what came before or after. Reply with JSON only: {"picks": [numbers]}.\n\n${paras.map((p, i) => `[${i}] ${p}`).join('\n\n')}` }] }) }).then((r) => r.json()).then((r) => json(r.choices?.[0]?.message?.content)),
  ])
  const picks = (best.picks || []).map(Number).filter((i: number) => paras[i] && !IMG.test(paras[i]) && !paras[i].startsWith('# ')).slice(0, 2)
  return { name: String(who.name || author || ''), x: String(who.x || '').replace(/^@/, ''), face: await face(String(who.x || '').replace(/^@/, '')).catch(() => ''), date: String(who.date || ''), picks }
}

// {write: mode, id, t}: a draft from one of Shubham's fine-tuned writer models (Tinker) on a feed card's paragraph.
// Haiku first turns the paragraph into the input each model was trained on; the reply carries that exact input. Owner-only
// (same key), WRITES a day, each draft kept in Blob writes/<day>/ (that listing is the counter). Modes, per the tinker lane:
const WRITERS: Record<string, { temp: number; max: number; prep: string; input: (x: string) => string }> = {
  tweet: { temp: 0.8, max: 800, prep: 'Summarize this paragraph in one or two plain, neutral sentences (8-30 words) that carry its actual claims and facts. No opinion, no take. Reply with only the summary.', input: (x) => 'Tweet about: ' + x },
  scott: { temp: 0.8, max: 1500, prep: 'Split this paragraph into 3 to 5 short factual bullet points carrying every name, number and claim in it. Reply with only the bullets, one per line, each starting with "- ".', input: (x) => 'Write a short post from this:\n\nfacts:\n' + x },
  roon: { temp: 0.9, max: 400, prep: 'Name the topic of this paragraph in ONE short lowercase phrase of 1 to 3 words total (e.g. "model welfare"). No commas, no list. Reply with only the phrase.', input: (x) => `${new Date().toISOString().slice(0, 7)} · ${x}` },
  janus: { temp: 0.9, max: 800, prep: 'Name the topic of this paragraph in ONE short lowercase phrase of 1 to 3 words total (e.g. "model welfare"). No commas, no list. Reply with only the phrase.', input: (x) => `${new Date().toISOString().slice(0, 7)} · ${x}` },
}
const WRITES = 20
// AI tics (ported from tinker/pipeline/voice.py LINT): a flagged draft is sampled again, at most twice more
const TICS = [/\b(?:it'?s|is|was|isn'?t|wasn'?t)\s+not\b[^.?!\n]{1,60}?[,;—-]\s*(?:but|it'?s|it is)\b|\bnot (?:just|only|merely)\b[^.?!\n]{1,60}\bbut\b/i, /\b(?:here'?s the thing|here'?s why|let that sink in|the truth is|make no mistake|at the end of the day|it'?s worth noting|plot twist)/i, /\b(?:delve|tapestry|testament|pivotal|intricate|vibrant|showcas(?:e|es|ing)|multifaceted|leverag(?:e|es|ing)|realm|landscape|seamless(?:ly)?|robust|crucial|nuanced)\b/i, /\b(?:serves as|stands as)\b/i, /—/, /\b(?:great question|i hope this helps|let me know if|would you like me)\b/i]
async function write(mode: string, id: string, t: number) {
  const w = WRITERS[mode]
  if (!w) return Response.json({ error: 'unknown writer' }, { status: 400 })
  const day = `writes/${new Date().toISOString().slice(0, 10)}/`
  if ((await list({ prefix: day, limit: 1000 })).blobs.length >= WRITES) return Response.json({ error: `daily cap of ${WRITES} drafts reached` }, { status: 429 })
  const b = (await narrated()).latest.get(id), ep = b && (await (await fetch(b.url)).json())
  const para = ep?.paras.find((p: { t: number }) => p.t === t)?.text
  if (!para) return Response.json({ error: 'no such paragraph' }, { status: 404 })
  const input = w.input(await ask(`${w.prep}\n\n${para}`))
  let text = '', tics = 0
  for (let i = 0; i < 3; i++) {
    const r = await fetch('https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${process.env.TINKER_API_KEY}`, 'content-type': 'application/json', 'user-agent': 'curl/8.5.0' },
      body: JSON.stringify({ model: JSON.parse(process.env.SAMPLERS || '{}')[mode], temperature: w.temp, max_tokens: w.max, reasoning_effort: 0.9, messages: [{ role: 'user', content: input }] }) })
    if (!r.ok) return Response.json({ error: r.status === 402 || r.status === 403 ? 'writers are off (Tinker budget)' : `model ${r.status}`, input }, { status: 502 })
    text = ((await r.json()).choices?.[0]?.message?.content || '').split('<|')[0].trim()
    tics = TICS.filter((x) => x.test(text.replace(/[‘’]/g, "'"))).length
    if (!tics) break
  }
  await put(`${day}${Date.now()}-${mode}.json`, JSON.stringify({ mode, url: ep.url, para, input, text, tics }), { access: 'public', addRandomSuffix: true, contentType: 'application/json' })
  return Response.json({ input, text, tics })
}

export async function POST(req: Request) {
  if (!process.env.LISTEN_KEY || req.headers.get('x-listen-key') !== process.env.LISTEN_KEY) return Response.json({ error: 'only shubham can narrate new links' }, { status: 403 })
  const body = await req.json()
  if (body.write) return write(body.write, body.id, body.t)
  const { url, title: title0, recheck } = body
  let pick: string | undefined = body.voice
  if (pick && !VOICES.includes(pick)) return Response.json({ error: 'unknown voice' }, { status: 400 })
  const id = idOf(url), { all, latest } = await narrated(), have = latest.get(id)
  const old = have && (await (await fetch(have.url)).json())
  // recheck: an existing link on the neutral voice gets its author's about page checked, and re-voiced if it says
  let found = '', who = ''
  if (recheck && old && !pick && (old.pronoun || 'unknown') === 'unknown') {
    who = old.author || (await authorOf(url))
    found = await authorPronoun(who, url)
    if (found === 'she' || found === 'he') pick = voiceFor(found, id)
  }
  // every save gets a new path (a stamp in it): overwritten blobs are served stale from the CDN
  const save = async (path: string, ep: object) => {
    await put(`${path}.json`, JSON.stringify(ep), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' })
    if (have && have.path !== path) await del([have.url, have.url.replace(/\.json$/, '.mp3')])
    return Response.json({ id, path })
  }
  const stamp = Date.now().toString(36)
  if (body.outline && old && !pick) {
    try {
      const paras = old.paras.map((p: { text: string }) => p.text)
      // word timings for audio made before they existed: the mp3 is constant-bitrate, so each paragraph is a byte range
      const timed = !body.timing || old.paras.every((p: { w?: number[]; d: number }) => p.w || !p.d) ? Promise.resolve(old.paras) : fetch(old.audio).then(async (r) => {
        const b = Buffer.from(await r.arrayBuffer()), rate = b.length / old.paras.reduce((s: number, p: { d: number }) => s + p.d, 0)
        let next = 0
        const out = old.paras.map((p: object) => ({ ...p }))
        await Promise.all(Array.from({ length: 8 }, async () => {
          while (next < out.length) { const p = out[next++]; if (p.d) p.w = await timing(b.subarray(Math.round(p.t * rate), Math.round((p.t + p.d) * rate)), p.text, p.t).catch(() => undefined) }
        }))
        return out
      })
      const [o, look, cuts, paras2, feed] = await Promise.all([old.sections ? { sections: old.sections, blocks: old.blocks } : outline(paras), reader(url).then((md) => shape(md, paras)).catch(() => ({ links: old.links || [], fmt: old.fmt || [] })), old.cuts?.length ? old.cuts : breaks(paras).catch((e) => (console.error("breaks", e), [])), timed, old.card || card(url, old.title, old.author || '', paras).catch(() => undefined)])
      const path = `listen/${id}-${old.voice}-${stamp}-${Math.max(1, Math.round(old.duration / 60))}m`
      const mp3 = await copy(old.audio, `${path}.mp3`, { access: 'public', addRandomSuffix: false, contentType: 'audio/mpeg' })
      return await save(path, { ...old, ...o, ...look, cuts, paras: paras2, card: feed, audio: mp3.url })
    } catch (e) { return Response.json({ error: String(e) }, { status: 502 }) }
  }
  // redo: make it again from the page (new cleanup rules), keeping its voice
  if (body.redo && old) pick = pick || old.voice
  if (have && !body.redo && (!pick || pick === old.voice)) return Response.json({ id, path: have.path })
  if (all.filter((b) => Date.now() - +new Date(b.at) < 864e5).length >= DAILY) return Response.json({ error: `daily cap of ${DAILY} reached` }, { status: 429 })

  let art
  try { art = old && !body.redo ? { title: old.title, author: old.author || '', pronoun: old.pronoun || 'unknown', kept: old.paras.map((p: { text: string }) => p.text) as string[] } : await article(url, title0, body.html) }
  catch (e) { return Response.json({ error: String(e) }, { status: /opted out/.test(String(e)) ? 422 : 502 }) }
  if (!art) return Response.json({ error: 'no article text on that page' }, { status: 422 })
  const { title, kept } = art
  const look = 'md' in art ? shape(art.md, kept) : { links: old?.links || [], fmt: old?.fmt || [] }
  let author = who || art.author, pronoun = found || art.pronoun
  pronoun = KNOWN[url.match(/(?:x|twitter)\.com\/(\w+)\/status/)?.[1].toLowerCase() || ''] || KNOWN[author.toLowerCase()] || pronoun
  if (!old && pronoun === 'unknown') {
    if (!author) author = await authorOf(url)
    pronoun = await authorPronoun(author, url)
  }
  const voice: string = pick || voiceFor(pronoun, id)

  // one call per paragraph (6 at a time) so each paragraph's start time is exact
  const audio: Buffer[] = [], heard: Promise<number[] | undefined>[] = []
  let next = 0, o: Outline | object = {}
  try {
    // a re-voice keeps its outline; a new link gets one while the voice is made
    const feeding = old?.card ? Promise.resolve(old.card) : card(url, title, author, kept).catch(() => undefined)
    const making = old ? Promise.resolve(old.sections ? { sections: old.sections, blocks: old.blocks } : {}) : outline(kept).catch(() => ({}))
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < kept.length) {
        const i = next++
        if (IMG.test(kept[i])) { audio[i] = Buffer.alloc(0); continue }
        // math is shown as LaTeX but said in words
        const said = /\$(?![\d\s])[^$]+?\$/.test(kept[i]) ? (await ask(`Rewrite this paragraph exactly as a person would read it aloud: keep every word, but say each piece of math in plain spoken words (e.g. $p_\\theta(x_t \\mid x_{<t})$ → "p theta of x t given the x's before t"). Reply with only the paragraph.\n\n${kept[i]}`)) || kept[i] : kept[i]
        for (let tries = 0; ; tries++) {
          const r = await fetch(`${OR}/audio/speech`, { method: 'POST', headers: auth(), body: JSON.stringify({ model: 'x-ai/grok-voice-tts-1.0', voice, input: said.replace(/^# /, '').replace(/(^|\s)[*_]+|[*_]+(?=[\s.,;:!?)"”’]|$)/g, '$1'), response_format: 'mp3' }) })
          if (r.ok) { audio[i] = Buffer.from(await r.arrayBuffer()); heard[i] = timing(audio[i], kept[i], 0).catch(() => undefined); break }
          if (tries === 2) throw new Error(`voice failed: ${r.status}`)
        }
      }
    }))
    o = { ...(await making), card: await feeding, cuts: old?.cuts?.length ? old.cuts : await breaks(kept).catch(() => []) }
  } catch (e) { return Response.json({ error: String(e) }, { status: 502 }) }
  let t = 0
  const ws = await Promise.all(heard)
  const timed = kept.map((text, i) => { const d = seconds(audio[i]); const p = { t: +t.toFixed(2), d: +d.toFixed(2), text, w: ws[i]?.map((x) => +(x + t).toFixed(2)) }; t += d; return p })

  const path = `listen/${id}-${voice}-${stamp}-${Math.max(1, Math.round(t / 60))}m` // minutes in the name: the links list shows it without opening the file
  const mp3 = await put(`${path}.mp3`, Buffer.concat(audio), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'audio/mpeg' })
  return save(path, { url, title, author, pronoun, voice, audio: mp3.url, duration: Math.round(t), paras: timed, ...look, ...o })
}
