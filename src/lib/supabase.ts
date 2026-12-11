import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const isSupabaseConfigured = Boolean(url && anonKey)

// Only the public "anon" key ever goes in the browser. Row Level Security in the
// database is what protects the data. The service_role key must never be used here.
export const supabase = createClient(url ?? 'http://localhost', anonKey ?? 'missing-anon-key')
