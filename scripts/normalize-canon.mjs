import { readFileSync, writeFileSync } from 'node:fs'
const read = (n) => JSON.parse(readFileSync('book/' + n, 'utf8'))
const write = (n, v) => writeFileSync('book/' + n, JSON.stringify(v, null, 2) + '\n')
const clues = JSON.parse(readFileSync('src/content/clues.json', 'utf8'))
const chars = JSON.parse(readFileSync('src/content/characters.json', 'utf8'))
const evidence = read('evidence.json')
const mappings = read('mapping.json')
const meta = read('meta.json')
const byKey = new Map(evidence.map((e) => [e.key, e]))

for (const m of mappings) {
  m.gameName = m.gameType === '线索'
    ? clues.find((c) => c.id === m.gameId)?.title ?? m.gameName
    : chars.find((c) => c.id === m.gameId)?.name ?? m.gameName
  if (m.gameType === '线索') {
    const ev = m.canonKey ? byKey.get(m.canonKey) : null
    if (ev) {
      m.canonType = '证据'
      m.canonName = ev.title
      if (m.status === '游戏原创') m.status = '改名对应'
    } else {
      m.canonKey = null
      m.canonName = null
      m.status = '游戏原创'
      if (!/本库|原著/.test(m.note ?? '')) m.note = '本库只收凶喜第 1–40 章，未收对应原著物证'
    }
  }
}
for (const e of evidence) e.gameClues = mappings.filter((m) => m.canonKey === e.key && m.gameType === '线索').map((m) => m.gameId).sort()
meta.counts = {
  characters: read('characters.json').length,
  events: read('events.json').length,
  evidence: evidence.length,
  relations: read('relations.json').length,
  places: read('places.json').length,
  mappings: mappings.length,
  differences: read('differences.json').length
}
write('evidence.json', evidence)
write('mapping.json', mappings)
write('meta.json', meta)
console.log(JSON.stringify({ mappings: mappings.length, generated: mappings.filter((m) => m.status === '游戏原创').length }))
