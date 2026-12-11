import type { DocId } from './docConfigs'

const SLUG: Record<DocId, string> = { sale: 'sale', sales_return: 'sales-return', purchase: 'purchase', purchase_return: 'purchase-return' }

/** Address of the print page for one document. `f=pos` = 80 mm receipt (sales only). */
export const printPath = (doc: DocId, id: number, receipt = false) => `/print/${SLUG[doc]}/${id}${receipt ? '?f=pos' : ''}`
