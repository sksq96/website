'use client'
import Link from 'next/link'

// the black dot: light/dark (also on the read-along page, app/links/listen.tsx)
export const toggle = () => {
  const el = document.documentElement
  el.classList.toggle('dark')
  try {
    localStorage.setItem('theme', el.classList.contains('dark') ? 'dark' : 'light')
  } catch {}
}
export const Dot = () => (
  <button onClick={toggle} aria-label="toggle black and white theme" className="w-3.5 h-3.5 md:w-4 md:h-4 mt-px rounded-full border border-current bg-current cursor-pointer" />
)

export default function Header() {

  // Link (client-side nav) keeps the listen bar playing between pages; /photos and /vibes are static pages
  return (
    <header className="flex justify-between items-center gap-x-3 px-4 pt-5 pb-3 md:px-6 md:pt-6 text-[12px] md:text-[17px] font-bold whitespace-nowrap">
      <Link href="/">Shubham</Link>
      <nav className="flex items-center gap-x-[5px] md:gap-4">
        <Link href="/links" className="underline">links</Link>
        <Link href="/writings" className="underline">writings</Link>
        <a href="/photos" className="underline">photos</a>
        <Link href="/work" className="underline">work</Link>
        <Link href="/reading" className="underline">reading</Link>
        <a href="/vibes" className="underline">vibes</a>
        <Dot />
      </nav>
    </header>
  )
}
