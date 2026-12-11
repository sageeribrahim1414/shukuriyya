import { createContext, useContext } from 'react'

export type ToastTone = 'success' | 'error'
export const ToastContext = createContext<(message: string, tone?: ToastTone) => void>(() => {})

/** Show a short message in the corner: `const toast = useToast(); toast('Saved')`. */
export const useToast = () => useContext(ToastContext)
