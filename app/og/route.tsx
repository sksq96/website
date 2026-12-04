import { ImageResponse } from 'next/og'

const FONT_ITALIC = 'https://fonts.gstatic.com/s/alegreya/v41/4UaSrEBBsBhlBjvfkSLk3abBFkvpkARTPlZguKqm.ttf'
const FONT_REG = 'https://fonts.gstatic.com/s/alegreya/v41/4UacrEBBsBhlBjvfkQjt71kZfyBzPgNG9hUI_A.ttf'

let fontCache: Promise<[ArrayBuffer | null, ArrayBuffer | null]> | null = null
function loadFonts() {
  if (!fontCache) {
    fontCache = Promise.all([
      fetch(FONT_ITALIC).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
      fetch(FONT_REG).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
    ])
  }
  return fontCache
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const title = (searchParams.get('title') || 'shubham.lol').slice(0, 140)
  const kicker = (searchParams.get('kicker') || 'SHUBHAM.LOL').slice(0, 48)
  const sub = (searchParams.get('sub') || '').slice(0, 90)
  const excerpt = (searchParams.get('excerpt') || '').slice(0, 190)
  const mins = (searchParams.get('mins') || '').slice(0, 20)

  const [italicData, regData] = await loadFonts()
  const fonts: { name: string; data: ArrayBuffer; weight: 400 | 800; style: 'normal' | 'italic' }[] = []
  if (italicData) fonts.push({ name: 'Alegreya', data: italicData, weight: 800, style: 'italic' })
  if (regData) fonts.push({ name: 'Alegreya', data: regData, weight: 400, style: 'normal' })

  const titleSize = title.length > 70 ? 62 : title.length > 42 ? 74 : title.length > 24 ? 86 : 100

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#141414',
          color: '#f3f1ec',
          padding: '64px 76px',
          fontFamily: fonts.length ? 'Alegreya, Georgia, serif' : 'Georgia, serif',
        }}
      >
        {/* Top bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              fontSize: '26px',
              letterSpacing: '0.16em',
              color: '#8e8a82',
              textTransform: 'uppercase',
            }}
          >
            <div style={{ width: '10px', height: '10px', borderRadius: '999px', backgroundColor: '#f3f1ec' }} />
            <span>{kicker}</span>
          </div>
          {mins ? (
            <div
              style={{
                display: 'flex',
                fontSize: '28px',
                color: '#a8a49c',
                border: '1px solid #2e2e2e',
                borderRadius: '999px',
                padding: '6px 18px',
              }}
            >
              {mins} min listen
            </div>
          ) : null}
        </div>

        {/* Center title + excerpt */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', marginTop: '12px', marginBottom: '12px' }}>
          <div
            style={{
              fontSize: `${titleSize}px`,
              fontWeight: 800,
              fontStyle: 'italic',
              lineHeight: 1.08,
              letterSpacing: '-0.01em',
              color: '#f7f5f0',
              display: 'flex',
            }}
          >
            {title}
          </div>
          {sub ? (
            <div style={{ fontSize: '36px', color: '#b5b1a8', display: 'flex' }}>
              {sub}
            </div>
          ) : null}
          {excerpt ? (
            <div
              style={{
                fontSize: '32px',
                lineHeight: 1.42,
                color: '#c9c5bc',
                marginTop: '4px',
                display: 'flex',
              }}
            >
              {excerpt}
            </div>
          ) : null}
        </div>

        {/* Bottom editorial rule / player strip */}
        {mins ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '22px',
              paddingTop: '24px',
              borderTop: '1px solid #282828',
              width: '100%',
            }}
          >
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '999px',
                backgroundColor: '#f3f1ec',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="#141414" style={{ marginLeft: '3px' }}>
                <path d="M7 4l13 8-13 8z" />
              </svg>
            </div>
            <div
              style={{
                display: 'flex',
                flex: 1,
                alignItems: 'center',
                position: 'relative',
                height: '6px',
                backgroundColor: '#2d2d2d',
                borderRadius: '999px',
              }}
            >
              <div
                style={{
                  width: '32%',
                  height: '6px',
                  backgroundColor: '#f3f1ec',
                  borderRadius: '999px',
                  display: 'flex',
                }}
              />
              <div
                style={{
                  width: '16px',
                  height: '16px',
                  borderRadius: '999px',
                  backgroundColor: '#f3f1ec',
                  marginLeft: '-8px',
                  display: 'flex',
                }}
              />
            </div>
            <div style={{ fontSize: '26px', color: '#8e8a82', display: 'flex' }}>
              read &amp; listen · shubham.lol
            </div>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: '22px',
              borderTop: '1px solid #282828',
              fontSize: '26px',
              color: '#8e8a82',
              width: '100%',
            }}
          >
            <span>read &amp; listen</span>
            <span>shubham.lol</span>
          </div>
        )}
      </div>
    ),
    {
      width: 1200,
      height: 630,
      ...(fonts.length ? { fonts } : {}),
      headers: { 'cache-control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800' },
    }
  )
}
