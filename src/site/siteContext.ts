import { createContext, useContext } from 'react'

export interface SiteValue {
  ready: boolean
  siteName: string
  symbol: string
  symbolLeft: boolean
  roundOff: boolean
  taxDisabled: boolean
  changeReturn: boolean
  /** 1.234,00 with the currency symbol on the configured side. */
  money: (n: number | string | null | undefined) => string
}

export const SiteContext = createContext<SiteValue>({
  ready: false, siteName: '', symbol: '', symbolLeft: true, roundOff: false, taxDisabled: false, changeReturn: true,
  money: (n) => (n == null || n === '' ? '—' : Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
})
export const useSite = () => useContext(SiteContext)
