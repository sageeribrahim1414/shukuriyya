import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { Row } from './useResource'
import { cached } from './cache'

export interface Lookups {
  categories: Row[]
  brands: Row[]
  units: Row[]
  taxes: Row[]
  ready: boolean
}

/** Categories, brands, units and taxes: used for names in tables and for dropdowns in forms. */
export function useLookups(): Lookups {
  const [v, setV] = useState<Lookups>({ categories: [], brands: [], units: [], taxes: [], ready: false })
  useEffect(() => {
    let alive = true
    cached('lookups', () => Promise.all([
      supabase.from('db_category').select('id, category_name, status').order('category_name').limit(2000),
      supabase.from('db_brands').select('id, brand_name, status').order('brand_name').limit(2000),
      supabase.from('db_units').select('id, unit_name, status').order('unit_name').limit(2000),
      supabase.from('db_tax').select('id, tax_name, tax, status').order('id').limit(2000),
    ])).then(([c, b, u, t]) => {
      if (alive) setV({ categories: (c.data ?? []) as Row[], brands: (b.data ?? []) as Row[], units: (u.data ?? []) as Row[], taxes: (t.data ?? []) as Row[], ready: true })
    })
    return () => { alive = false }
  }, [])
  return v
}

export const nameById = (rows: Row[], id: unknown, col: string) => rows.find((r) => String(r.id) === String(id))?.[col] as string | undefined
