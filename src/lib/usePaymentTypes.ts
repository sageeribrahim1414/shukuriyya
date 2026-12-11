import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { cached } from './cache'

/** Active payment types (Cash, Transfer, Card...) for payment dropdowns. */
export function usePaymentTypes() {
  const [types, setTypes] = useState<string[]>([])
  useEffect(() => {
    cached('paytypes', async () => (await supabase.from('db_paymenttypes').select('payment_type, status').order('id').limit(100)).data ?? []).then((data) => {
      setTypes(data.filter((t) => t.status !== 0).map((t) => String(t.payment_type)))
    })
  }, [])
  return types
}
