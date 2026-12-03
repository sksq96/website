import titles from '../../links/titles.json'
import written from '../../links/written.json'

const CONVEX_URL = 'https://pleasant-bobcat-119.convex.cloud'
// links saved with no title (the url stood in) get the page's real title, fetched once into titles.json
const TITLES: Record<string, string> = titles
// when a link was written (not saved): exact from the url where it says (X post ids, arXiv ids, /2024/06/ paths),
// else from written.json, filled once from each page's published-date metadata
const WRITTEN: Record<string, string> = written
function writtenOf(u: string) {
  let m
  if ((m = u.match(/(?:x|twitter)\.com\/\w+\/status\/(\d{15,})/))) return new Date(Number((BigInt(m[1]) >> BigInt(22)) + BigInt(1288834974657))).toISOString().slice(0, 10)
  if ((m = u.match(/arxiv\.org\/(?:abs|pdf|html)\/(\d{2})(\d{2})\.\d{4,5}/))) return `20${m[1]}-${m[2]}`
  if ((m = u.match(/\/((?:19|20)\d{2})\/(0[1-9]|1[0-2])\//))) return `${m[1]}-${m[2]}`
  return WRITTEN[u] || ''
}

// a link saved twice shows once, the newest save: same url, ignoring tracking params, #, and a trailing /
const key = (u: string) => { try { const x = new URL(u); [...x.searchParams.keys()].forEach((k) => /^(utm_\w+|s|ref|triedRedirect)$/.test(k) && x.searchParams.delete(k)); return (x.host.replace(/^www\./, '') + x.pathname).replace(/\/$/, '') + x.search } catch { return u } }
const once = <T extends { url: string }>(ls: T[]) => { const seen = new Set<string>(); return ls.filter((l) => !seen.has(key(l.url)) && !!seen.add(key(l.url))) }

async function page(cursor: string | null) {
  const resp = await fetch(`${CONVEX_URL}/api/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: 'links:list', args: { limit: 200, ...(cursor && { cursor }) } }),
  })
  const data = await resp.json()
  if (data.status !== 'success') throw new Error('Failed to fetch links')
  const links = data.value.links
    .filter((l: any) => l.link?.startsWith('http'))
    .map((l: any) => ({
      title: (!l.title || l.title.startsWith('http')) && TITLES[l.link] ? TITLES[l.link] : l.title || l.link,
      date: l.ogdate || '',
      url: l.link,
      description: l.description || '',
      // a page that claims to be written after it was saved is showing today's date, not its own
      written: ((w) => (w && w.slice(0, 10) <= (l.ogdate || '9').slice(0, 10) ? w : ''))(writtenOf(l.link)),
    }))
  return { links, cursor: data.value.done ? null : (data.value.cursor as string) }
}

// ?all=1: every link in one response, walked here next to Convex and cached at the edge (the browser used to walk
// 16+ pages one after another, re-drawing the list each time). Without it: the first page, for a quick first paint.
export async function GET(request: Request) {
  try {
    const url = new URL(request.url)
    let p = await page(url.searchParams.get('cursor'))
    if (!url.searchParams.get('all')) return Response.json({ ...p, links: once(p.links) }, { headers: { 'Cache-Control': 's-maxage=60, stale-while-revalidate=600' } })
    const links = [...p.links]
    while (p.cursor) { p = await page(p.cursor); links.push(...p.links) }
    return Response.json({ links: once(links), cursor: null }, { headers: { 'Cache-Control': 's-maxage=60, stale-while-revalidate=86400' } })
  } catch (err: any) {
    return Response.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
