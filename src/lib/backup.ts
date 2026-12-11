// Builds a backup file from the database, page by page, and checks it before offering it.
// Pure logic (no screens), so the same code is tested against the real database from the command line.

export type Cell = string | null
export type BackupRow = Record<string, Cell>

export interface Manifest {
  created_at: string
  tables: { name: string; rows: number }[]
  migrations: string[]
}

export interface BackupFile {
  format: 'shukuriyya-backup'
  version: 1
  created_at: string
  created_by: string
  /** Database versions installed when the backup was taken (a restore needs the same or newer). */
  migrations: string[]
  /** Records per table. A restore refuses a file whose tables do not match these numbers. */
  counts: Record<string, number>
  /** SHA-256 of the data: any damage to the file is noticed. */
  checksum: string
  tables: Record<string, BackupRow[]>
}

export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<unknown>

export interface Progress {
  table: string
  tablesDone: number
  tablesTotal: number
  recordsDone: number
  recordsTotal: number
}

const PAGE = 1000
const PARALLEL = 4

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The same fingerprint is computed when making and when restoring a backup. */
export async function fingerprint(counts: Record<string, number>, tables: Record<string, BackupRow[]>): Promise<string> {
  return sha256(JSON.stringify({ counts, tables }))
}

async function downloadTable(rpc: Rpc, name: string, onRows: (n: number) => void): Promise<BackupRow[]> {
  const out: BackupRow[] = []
  let after = 0
  for (;;) {
    const page = (await rpc('backup_rows', { p_table: name, p_after: after, p_limit: PAGE })) as { rows: BackupRow[]; last_id: number | null }
    out.push(...page.rows)
    onRows(page.rows.length)
    if (page.last_id == null || page.rows.length < PAGE) return out
    after = Number(page.last_id)
  }
}

/** Downloads every table, then asks the database again how many records each table has now. If somebody saved
 *  something while the download ran, the tables that changed are fetched again, so the file is always complete. */
export async function collectBackup(rpc: Rpc, who: string, onProgress: (p: Progress) => void = () => undefined): Promise<BackupFile> {
  const first = (await rpc('backup_manifest')) as Manifest
  const names = first.tables.map((t) => t.name)
  const total = first.tables.reduce((s, t) => s + Number(t.rows), 0)
  const tables: Record<string, BackupRow[]> = {}
  let recordsDone = 0
  let tablesDone = 0
  const report = (table: string) => onProgress({ table, tablesDone, tablesTotal: names.length, recordsDone, recordsTotal: total })

  const queue = [...names]
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      report(name)
      tables[name] = await downloadTable(rpc, name, (n) => { recordsDone += n; report(name) })
      tablesDone++
      report(name)
    }
  }))

  // Settle: the downloaded numbers must equal what the database holds right now.
  for (let attempt = 0; ; attempt++) {
    const now = (await rpc('backup_manifest')) as Manifest
    const changed = now.tables.filter((t) => tables[t.name]?.length !== Number(t.rows)).map((t) => t.name)
    if (changed.length === 0) { first.migrations = now.migrations; break }
    if (attempt >= 3) throw new Error('Records were being saved while the backup ran. Please try again in a quiet moment.')
    for (const name of changed) tables[name] = await downloadTable(rpc, name, () => undefined)
  }

  const ordered: Record<string, BackupRow[]> = {}
  const counts: Record<string, number> = {}
  for (const n of names) { ordered[n] = tables[n]; counts[n] = tables[n].length }
  return {
    format: 'shukuriyya-backup', version: 1, created_at: new Date().toISOString(), created_by: who,
    migrations: first.migrations, counts, checksum: await fingerprint(counts, ordered), tables: ordered,
  }
}

/** Throws a plain sentence if the file is damaged, incomplete or not a Shukuriyya backup. */
export async function verifyBackup(file: BackupFile): Promise<{ tables: number; records: number }> {
  if (file?.format !== 'shukuriyya-backup' || file.version !== 1) throw new Error('This is not a Shukuriyya backup file.')
  let records = 0
  for (const [name, count] of Object.entries(file.counts)) {
    const have = file.tables[name]?.length
    if (have !== count) throw new Error(`The table ${name} has ${have ?? 0} records but the backup says ${count}. The file is incomplete.`)
    records += count
  }
  if ((await fingerprint(file.counts, file.tables)) !== file.checksum) throw new Error('The backup file has been changed or damaged (its checksum does not match).')
  return { tables: Object.keys(file.counts).length, records }
}

/** JSON, squeezed with gzip when the browser can (all current ones can). */
export async function encodeBackup(file: BackupFile): Promise<{ blob: Blob; name: string }> {
  const stamp = file.created_at.slice(0, 16).replace('T', '-').replace(':', '')
  const json = new Blob([JSON.stringify(file)], { type: 'application/json' })
  if (typeof CompressionStream === 'undefined') return { blob: json, name: `shukuriyya-backup-${stamp}.json` }
  const zipped = await new Response(json.stream().pipeThrough(new CompressionStream('gzip'))).blob()
  return { blob: new Blob([zipped], { type: 'application/gzip' }), name: `shukuriyya-backup-${stamp}.json.gz` }
}
