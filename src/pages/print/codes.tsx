import { useEffect, useRef, useState } from 'react'
import JsBarcode from 'jsbarcode'
import QRCode from 'qrcode'

/** A QR code drawn as a picture (works on every printer, no network needed). */
export function QrCode({ text, size = 96, className = '' }: { text: string; size?: number; className?: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    let alive = true
    QRCode.toDataURL(text, { margin: 0, width: size * 3, errorCorrectionLevel: 'M' }).then((u) => alive && setSrc(u), () => alive && setSrc(''))
    return () => { alive = false }
  }, [text, size])
  return src ? <img src={src} alt="" width={size} height={size} className={className} /> : <span style={{ width: size, height: size, display: 'inline-block' }} />
}

/** A Code 128 barcode as SVG. Anything a scanner can read: letters, digits and common symbols. */
export function Barcode({ value, height = 28, className = '' }: { value: string; height?: number; className?: string }) {
  const ref = useRef<SVGSVGElement>(null)
  const [bad, setBad] = useState(false)
  useEffect(() => {
    if (!ref.current || !value) return
    try {
      JsBarcode(ref.current, value, { format: 'CODE128', displayValue: true, fontSize: 11, height, margin: 0, width: 1.6, textMargin: 1, background: 'transparent' })
      ref.current.setAttribute('preserveAspectRatio', 'xMidYMid meet')
      setBad(false)
    } catch { setBad(true) }
  }, [value, height])
  return bad ? <span className="text-[9px]">{value}</span> : <svg ref={ref} className={className} />
}
