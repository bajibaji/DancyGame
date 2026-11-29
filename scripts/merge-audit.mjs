import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
const write = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2) + '\n')
const index = read('book/chapters_index.json')
const chOf = (line) => index.find((e) => line >= e.start_line && line <= e.end_line)
const files = {
  characters: 'book/characters.json',
  events: 'book/events.json',
  evidence: 'book/evidence.json',
  relations: 'book/relations.json',
  places: 'book/places.json',
  mapping: 'book/mapping.json',
  differences: 'book/differences.json'
}
const ids = {
  characters: (r) => r.name,
  events: (r) => r.key,
  evidence: (r) => r.key,
  relations: (r) => r.from + '-' + r.to,
  places: (r) => r.name,
  mapping: (r) => r.gameId,
  differences: (r) => r.id
}
const reportDir = 'book/audit'
const applied = []
const unresolved = []
if (existsSync(reportDir)) {
  for (const file of readdirSync(reportDir).filter((f) => f.endsWith('.json') && f !== 'score.json')) {
    const rows = read(reportDir + '/' + file)
    for (const row of rows) {
      const table = String(row.table).replace(/^book\//, '').replace(/\.json$/, '')
      const path = files[table]
      if (!path) continue
      const list = read(path)
      const find = ids[table]
      const item = list.find((x) => String(find(x)) === String(row.id))
      if (!item) { unresolved.push({ ...row, reason: 'record missing' }); continue }
      if (row.verdict === 'unverifiable') { unresolved.push(row); continue }
      if (Number.isInteger(row.line)) {
        const owner = chOf(row.line)
        if (owner) {
          item.line = row.line
          if ('chapter' in item) item.chapter = owner.idx
          if ('firstChapter' in item) item.firstChapter = owner.idx
          if ('sinceChapter' in item) item.sinceChapter = owner.idx
          if ('firstLine' in item) item.firstLine = row.line
        }
      }
      if (row.field && row.value !== undefined) {
        const listFields = new Set(['participants', 'whoKnows', 'aliases', 'gameClues'])
        const numFields = new Set(['chapter', 'firstChapter', 'sinceChapter', 'line', 'firstLine'])
        item[row.field] = listFields.has(row.field) && typeof row.value === 'string' ? row.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) : numFields.has(row.field) ? Number(row.value) : row.value
      }
      applied.push({ table, id: row.id, line: row.line, field: row.field })
      write(path, list)
    }
  }
}
write('book/audit/applied.json', applied)
write('book/audit/unresolved.json', unresolved)
console.log(JSON.stringify({ applied: applied.length, unresolved: unresolved.length }))
