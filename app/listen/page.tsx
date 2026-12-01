import fs from 'node:fs'
import { PageHeading } from 'app/components/page-heading'
import { CenteredContent } from '../components/sidebar'
import Player from './player'

export const metadata = { title: 'listen', description: 'articles i want to hear, read aloud.' }

// episodes are made by scripts/listen.mjs; the player loads one episode's text + timings on demand
export default function Page() {
  const eps = JSON.parse(fs.readFileSync('public/listen/index.json', 'utf8'))
  return (
    <CenteredContent>
      <PageHeading count={`${eps.length} episode${eps.length === 1 ? '' : 's'}`}>listen</PageHeading>
      <Player eps={eps} />
    </CenteredContent>
  )
}
