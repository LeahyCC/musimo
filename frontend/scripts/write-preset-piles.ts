// Files every preset as calm, middling or loud from the scores `watch-presets.ts` wrote down, and
// writes the three lists the app reads. Run it after a new watch, or after changing the rule
// (`pileFor` in `preset-watch.ts`). It needs no browser and no Musimo.
//
//   node scripts/write-preset-piles.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { format, resolveConfig } from 'prettier'

import { pileFor } from '../src/features/visualizer/preset-watch.ts'
import type { Scene } from '../src/features/visualizer/visualizer-scenes.ts'
import { scoreFile, SCORES } from './score-file.ts'

const PILES = fileURLToPath(
  new URL('../src/features/visualizer/visualizer-scenes-watched.ts', import.meta.url),
)

const { presets, black, failed } = scoreFile.parse(JSON.parse(readFileSync(SCORES, 'utf8')))

const piles: Record<Scene, string[]> = { soft: [], pulse: [], hard: [] }
// By character code, not by the machine's language, so the lists come out the same everywhere.
const names = Object.keys(presets).sort((a, b) => (a < b ? -1 : 1))
for (const name of names) {
  const score = presets[name]
  if (score) piles[pileFor(score)].push(name)
}

const list = (name: string, items: readonly string[]) =>
  `export const ${name} = ${JSON.stringify(items)} as const\n`

const unseen = [...black, ...failed].sort((a, b) => (a < b ? -1 : 1))

const source = `// Every preset, filed as calm, middling or loud by watching it draw against a drum loop. Written
// by \`scripts/write-preset-piles.ts\` from the scores in \`scripts/preset-scores.json\`, so an edit
// made here is lost: change the rule (\`pileFor\` in \`preset-watch.ts\`) or watch again, and run it.
// \`docs/visualizer.md\` says how the watching is done.

${list('WATCHED_SOFT_PRESETS', piles.soft)}
${list('WATCHED_PULSE_PRESETS', piles.pulse)}
${list('WATCHED_HARD_PRESETS', piles.hard)}
/**
 * Presets that drew black, or never appeared, on the machine that watched them. Nothing was seen,
 * so there is nothing to file: they are in no pile and the music never picks one. They are still
 * in the picker, since a preset that is black here can draw on another graphics card, or with
 * other music. One that is black for most people is taken out of the app instead
 * (\`BROKEN_PRESETS\`), and then it is not watched or listed here.
 */
${list('WATCHED_UNSEEN_PRESETS', unseen)}`

writeFileSync(PILES, await format(source, { ...(await resolveConfig(PILES)), filepath: PILES }))
console.log(
  `soft ${piles.soft.length}, pulse ${piles.pulse.length}, hard ${piles.hard.length}. Wrote ${PILES}`,
)
for (const name of black) console.log(`drew black, in no pile: ${name}`)
for (const name of failed) console.log(`never appeared, in no pile: ${name}`)
