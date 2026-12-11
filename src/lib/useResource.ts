import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>

export interface ResourceOptions {
  table: string
  select?: string
  /** Columns the search box looks in (text columns). */
  searchCols?: string[]
  order: { col: string; asc?: boolean }
  pageSize?: number
  /** Extra exact-match filters, e.g. { status: 1 }. */
  filters?: Record<string, string | number | boolean | null>
  /** Extra conditions (ranges etc.). Pass a changing `applyKey` whenever they change so the list reloads. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apply?: (q: any) => any
  applyKey?: string
}

/** Server-side paging, searching and sorting of one table, so lists stay fast however large they grow. */
export function useResource({ table, select = '*', searchCols = [], order, pageSize = 15, filters, apply, applyKey = '' }: ResourceOptions) {
  const [rows, setRows] = useState<Row[]>([])
  const [count, setCount] = useState(0)
  const [page, setPage] = useState(0)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState(order)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const seq = useRef(0)
  const filtersKey = JSON.stringify(filters ?? {})

  useEffect(() => {
    const mine = ++seq.current
    const t = setTimeout(async () => {
      setLoading(true)
      let query = supabase.from(table).select(select, { count: 'exact' })
      for (const [k, v] of Object.entries(JSON.parse(filtersKey) as Record<string, string | number | boolean | null>)) {
        query = v === null ? query.is(k, null) : query.eq(k, v)
      }
      if (apply) query = apply(query)
      // Keep only characters that are safe inside a PostgREST "or" filter.
      const term = q.trim().replace(/[,()%*\\:"]/g, ' ').trim()
      if (term && searchCols.length) query = query.or(searchCols.map((c) => `${c}.ilike.%${term}%`).join(','))
      query = query.order(sort.col, { ascending: sort.asc ?? true }).order('id', { ascending: true })
      const { data, count: total, error: err } = await query.range(page * pageSize, page * pageSize + pageSize - 1)
      if (mine !== seq.current) return // a newer request replaced this one
      setLoading(false)
      if (err) return setError(err.message)
      setError(null)
      setRows((data ?? []) as unknown as Row[])
      setCount(total ?? 0)
    }, q ? 250 : 0) // wait a moment while the person is still typing
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, select, q, sort, page, pageSize, tick, filtersKey, applyKey])

  const search = useCallback((v: string) => { setQ(v); setPage(0) }, [])
  const toggleSort = useCallback((col: string) => {
    setSort((s) => (s.col === col ? { col, asc: !(s.asc ?? true) } : { col, asc: true }))
    setPage(0)
  }, [])
  const reload = useCallback(() => setTick((t) => t + 1), [])

  return { rows, count, page, setPage, pageSize, q, search, sort, toggleSort, loading, error, reload }
}
