// node scripts/listen.mjs <url> ["title"]: turn an article into a /listen episode.
// Text from r.jina.ai, voice is Grok "rex" through OpenRouter (~27c per 20 min), one TTS call per paragraph
// so each paragraph's start time is exact; words inside a paragraph are timed by length. Audio goes to Vercel Blob
// (BLOB_READ_WRITE_TOKEN in .env.local), text + timings to public/listen/<slug>.json, list in public/listen/index.json.
import fs from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'

const [url, title0] = process.argv.slice(2)
const KEY = fs.readFileSync('/root/github/linkfeed/.env', 'utf8').match(/^OPENROUTER_API_KEY=(.*)/m)[1].trim()
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const md = await (await fetch('https://r.jina.ai/' + url)).text()
const title = title0 || md.match(/^Title: (.*)/m)?.[1].trim() || url
const paras = md.split(/\nMarkdown Content:\n/)[1].split(/\n\s*\n|\n(?=#)/)
  .map(p => p.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[\[?([^\]]*)\]?\]\([^)]*\)/g, '$1').replace(/\[\d+\]/g, '')
    .replace(/^#+\s*|^\s*[-*>]\s+|[*_`]{1,3}/gm, '').replace(/\s+/g, ' ').trim())
  .filter(p => /[a-z]{2}/i.test(p) && p.split(' ').length > 2 && !/^(Image \d|Share|Subscribe)/.test(p))

const slug = new URL(url).pathname.split('/').filter(Boolean).pop()?.replace(/\.\w+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) || 'episode-' + Date.now()
const tmp = fs.mkdtempSync('/tmp/listen-')
console.log(`${title}: ${paras.length} paragraphs, ${paras.join(' ').length} chars`)

// TTS, 6 at a time, retrying each paragraph twice
let next = 0
await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < paras.length) {
    const i = next++
    for (let tries = 0; ; tries++) {
      const r = await fetch('https://openrouter.ai/api/v1/audio/speech', { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'x-ai/grok-voice-tts-1.0', voice: 'rex', input: paras[i], response_format: 'mp3' }) })
      if (r.ok) { fs.writeFileSync(`${tmp}/${i}.mp3`, Buffer.from(await r.arrayBuffer())); break }
      if (tries === 2) throw new Error(`paragraph ${i}: ${r.status} ${await r.text()}`)
    }
  }
}))

// stitch into one mono mp3; each paragraph's length (decoded) sets the timings
let t = 0
const timed = paras.map((text, i) => {
  const d = +sh('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', `${tmp}/${i}.mp3`])
  const p = { t: +t.toFixed(2), d: +d.toFixed(2), text }
  t += d
  return p
})
fs.writeFileSync(`${tmp}/list.txt`, paras.map((_, i) => `file '${tmp}/${i}.mp3'`).join('\n'))
sh('ffmpeg', ['-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${tmp}/list.txt`, '-ac', '1', '-b:a', '64k', `${tmp}/${slug}.mp3`])

const token = fs.readFileSync('.env.local', 'utf8').match(/^BLOB_READ_WRITE_TOKEN="?([^"\n]*)/m)[1]
const up = spawnSync('vercel', ['blob', 'put', `${tmp}/${slug}.mp3`, '--pathname', `listen/${slug}.mp3`, '--allow-overwrite', 'true', '--access', 'public'], { encoding: 'utf8', env: { ...process.env, BLOB_READ_WRITE_TOKEN: token } })
const audio = (up.stdout + up.stderr).match(/https:\/\/\S+\.mp3/)?.[0]
  || (() => { throw new Error('blob upload gave no url') })()

const ep = { slug, title, url, date: new Date().toISOString().slice(0, 10), audio, duration: Math.round(t), paras: timed }
fs.mkdirSync('public/listen', { recursive: true })
fs.writeFileSync(`public/listen/${slug}.json`, JSON.stringify(ep))
const idx = fs.existsSync('public/listen/index.json') ? JSON.parse(fs.readFileSync('public/listen/index.json', 'utf8')) : []
const { paras: _, ...meta } = ep
fs.writeFileSync('public/listen/index.json', JSON.stringify([meta, ...idx.filter(e => e.slug !== slug)], null, 1))
console.log(`${slug}: ${Math.round(t / 60)} min, ${audio}`)
