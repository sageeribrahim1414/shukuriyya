// Sets every record counter back to just after the highest record that exists (so an empty table starts again at 1).
//   node reset-counters.js --target=local|supabase
// Why: the automated tests run in transactions that are rolled back, but a rolled-back insert still uses up a number, so
// after running tests on a real database the first real sale or customer would get a code like SL0045 instead of SL0001.
// It never sets a counter below the highest existing id, so it cannot cause a clash, and it changes no records.
import { connectPg, parseTarget } from './lib.js'

const c = await connectPg(parseTarget(process.argv))
try {
  const cols = (await c.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' AND is_identity='YES' ORDER BY 1`)).rows
  await c.query('BEGIN')
  for (const { table_name: t, column_name: col } of cols) {
    await c.query(`SELECT setval(pg_get_serial_sequence($1, $2), COALESCE(MAX("${col}"), 1), MAX("${col}") IS NOT NULL) FROM public."${t}"`, [`public."${t}"`, col])
  }
  await c.query('COMMIT')
  console.log(`Counters reset on ${cols.length} tables.`)
} catch (e) {
  await c.query('ROLLBACK').catch(() => {})
  console.error('FAILED, nothing changed:', e.message)
  process.exitCode = 1
} finally {
  await c.end()
}
