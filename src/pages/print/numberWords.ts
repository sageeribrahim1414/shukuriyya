// "Amount in words" for invoices. Standard (millions) or Indian (lakh / crore) grouping, as chosen in Site settings.

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

/** 0-999 in words. */
function below1000(n: number): string {
  const parts: string[] = []
  const h = Math.floor(n / 100)
  const rest = n % 100
  if (h) parts.push(`${ONES[h]} Hundred`)
  if (rest) {
    const tail = rest < 20 ? ONES[rest] : `${TENS[Math.floor(rest / 10)]}${rest % 10 ? `-${ONES[rest % 10]}` : ''}`
    parts.push(h ? `and ${tail}` : tail)
  }
  return parts.join(' ')
}

function whole(n: number, indian: boolean): string {
  if (n === 0) return 'Zero'
  const units: [number, string][] = indian
    ? [[10_000_000, 'Crore'], [100_000, 'Lakh'], [1_000, 'Thousand']]
    : [[1_000_000_000, 'Billion'], [1_000_000, 'Million'], [1_000, 'Thousand']]
  const out: string[] = []
  let left = n
  for (const [size, name] of units) {
    const q = Math.floor(left / size)
    if (q) { out.push(`${whole(q, indian)} ${name}`); left -= q * size }
  }
  if (left) out.push(below1000(left).replace(/^and /, ''))
  // "Five Thousand and Fifty": the last small part is joined with "and" when there is something before it
  return out.length > 1 && left > 0 && left < 100 ? `${out.slice(0, -1).join(' ')} and ${out[out.length - 1]}` : out.join(' ')
}

export function amountInWords(amount: number | string | null | undefined, indian = false): string {
  const a = Math.abs(Number(amount) || 0)
  const cents = Math.round((a - Math.floor(a)) * 100)
  const base = whole(Math.floor(a + (cents === 100 ? 1 : 0)), indian)
  const c = cents === 100 ? 0 : cents
  return `${base}${c ? ` and ${String(c).padStart(2, '0')}/100` : ''}`
}
