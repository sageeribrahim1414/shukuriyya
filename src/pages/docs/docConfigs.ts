// One description per document type. The list, the editor and the detail view are all driven by these.
export type DocId = 'sale' | 'sales_return' | 'purchase' | 'purchase_return'

export interface DocKind {
  id: DocId
  title: string           // page title, e.g. "Sales"
  singular: string        // "Sale"
  listPath: string
  newPath: string
  editPath: (id: number) => string
  header: string          // table with the document
  listView: string        // the same rows with the customer / supplier name attached, so a list needs one trip
  lines: string           // table with its lines
  payments: string        // table with its payments
  fk: 'sales_id' | 'return_id' | 'purchase_id'   // column in lines / payments pointing to the header
  codeCol: string
  dateCol: string
  noteCol: string
  statusCol: string | null
  statuses: string[]
  defaultStatus: string
  /** Customer or supplier. */
  party: { table: 'db_customers' | 'db_suppliers'; nameCol: string; codeCol: string; idCol: 'customer_id' | 'supplier_id'; noun: string; defaultId?: number }
  qtyCol: 'sales_qty' | 'return_qty' | 'purchase_qty'
  priceLabel: string
  payLabel: string        // "Payment" or "Refund"
  rpc: { save: string; remove: string; addPayment: string; removePayment: string }
  perms: { add: string; edit: string; delete: string; view: string; payAdd: string; payDelete: string; payView: string }
  /** What the price field means for a newly added item. */
  priceFrom: 'sales_price' | 'price'
  /** +1 adds stock, -1 removes stock. */
  stockEffect: 1 | -1
  /** Returns can point at the invoice they undo. */
  linked?: { idCol: 'sales_id' | 'purchase_id'; table: 'db_sales' | 'db_purchase'; codeCol: string; dateCol: string; label: string; linesTable: string; linesFk: string; linesQty: string; partyCol: string }
  newLabel: string
  blurb: string
}

export const DOCS: Record<DocId, DocKind> = {
  sale: {
    id: 'sale', title: 'Sales', singular: 'Sale', listPath: '/sales', newPath: '/sales/new', editPath: (id) => `/sales/${id}`,
    header: 'db_sales', listView: 'v_sales_list', lines: 'db_salesitems', payments: 'db_salespayments', fk: 'sales_id',
    codeCol: 'sales_code', dateCol: 'sales_date', noteCol: 'sales_note', statusCol: 'sales_status', statuses: ['Final', 'Quotation'], defaultStatus: 'Final',
    party: { table: 'db_customers', nameCol: 'customer_name', codeCol: 'customer_code', idCol: 'customer_id', noun: 'Customer', defaultId: 1 },
    qtyCol: 'sales_qty', priceLabel: 'Price', payLabel: 'Payment',
    rpc: { save: 'save_sale', remove: 'delete_sales', addPayment: 'add_sale_payment', removePayment: 'delete_sale_payment' },
    perms: { add: 'sales_add', edit: 'sales_edit', delete: 'sales_delete', view: 'sales_view', payAdd: 'sales_payment_add', payDelete: 'sales_payment_delete', payView: 'sales_payment_view' },
    priceFrom: 'sales_price', stockEffect: -1, newLabel: 'New sale', blurb: 'Every invoice, with what was paid and what is still owed.',
  },
  sales_return: {
    id: 'sales_return', title: 'Sales returns', singular: 'Sales return', listPath: '/sales-returns', newPath: '/sales-returns/new', editPath: (id) => `/sales-returns/${id}`,
    header: 'db_salesreturn', listView: 'v_salesreturn_list', lines: 'db_salesitemsreturn', payments: 'db_salespaymentsreturn', fk: 'return_id',
    codeCol: 'return_code', dateCol: 'return_date', noteCol: 'return_note', statusCol: null, statuses: ['Return'], defaultStatus: 'Return',
    party: { table: 'db_customers', nameCol: 'customer_name', codeCol: 'customer_code', idCol: 'customer_id', noun: 'Customer', defaultId: 1 },
    qtyCol: 'return_qty', priceLabel: 'Price', payLabel: 'Refund',
    rpc: { save: 'save_sales_return', remove: 'delete_sales_returns', addPayment: 'add_sales_return_payment', removePayment: 'delete_sales_return_payment' },
    perms: { add: 'sales_return_add', edit: 'sales_return_edit', delete: 'sales_return_delete', view: 'sales_return_view', payAdd: 'sales_return_payment_add', payDelete: 'sales_return_payment_delete', payView: 'sales_return_payment_view' },
    priceFrom: 'sales_price', stockEffect: 1, newLabel: 'New return', blurb: 'Goods customers brought back, and the refunds you owe or have paid.',
    linked: { idCol: 'sales_id', table: 'db_sales', codeCol: 'sales_code', dateCol: 'sales_date', label: 'Invoice', linesTable: 'db_salesitems', linesFk: 'sales_id', linesQty: 'sales_qty', partyCol: 'customer_id' },
  },
  purchase: {
    id: 'purchase', title: 'Purchases', singular: 'Purchase', listPath: '/purchases', newPath: '/purchases/new', editPath: (id) => `/purchases/${id}`,
    header: 'db_purchase', listView: 'v_purchase_list', lines: 'db_purchaseitems', payments: 'db_purchasepayments', fk: 'purchase_id',
    codeCol: 'purchase_code', dateCol: 'purchase_date', noteCol: 'purchase_note', statusCol: 'purchase_status', statuses: ['Received', 'Pending', 'Ordered'], defaultStatus: 'Received',
    party: { table: 'db_suppliers', nameCol: 'supplier_name', codeCol: 'supplier_code', idCol: 'supplier_id', noun: 'Supplier' },
    qtyCol: 'purchase_qty', priceLabel: 'Cost', payLabel: 'Payment',
    rpc: { save: 'save_purchase', remove: 'delete_purchases', addPayment: 'add_purchase_payment', removePayment: 'delete_purchase_payment' },
    perms: { add: 'purchase_add', edit: 'purchase_edit', delete: 'purchase_delete', view: 'purchase_view', payAdd: 'purchase_payment_add', payDelete: 'purchase_payment_delete', payView: 'purchase_payment_view' },
    priceFrom: 'price', stockEffect: 1, newLabel: 'New purchase', blurb: 'Stock you bought, and what you still owe suppliers.',
  },
  purchase_return: {
    id: 'purchase_return', title: 'Purchase returns', singular: 'Purchase return', listPath: '/purchase-returns', newPath: '/purchase-returns/new', editPath: (id) => `/purchase-returns/${id}`,
    header: 'db_purchasereturn', listView: 'v_purchasereturn_list', lines: 'db_purchaseitemsreturn', payments: 'db_purchasepaymentsreturn', fk: 'return_id',
    codeCol: 'return_code', dateCol: 'return_date', noteCol: 'return_note', statusCol: null, statuses: ['Return'], defaultStatus: 'Return',
    party: { table: 'db_suppliers', nameCol: 'supplier_name', codeCol: 'supplier_code', idCol: 'supplier_id', noun: 'Supplier' },
    qtyCol: 'return_qty', priceLabel: 'Cost', payLabel: 'Payment received',
    rpc: { save: 'save_purchase_return', remove: 'delete_purchase_returns', addPayment: 'add_purchase_return_payment', removePayment: 'delete_purchase_return_payment' },
    perms: { add: 'purchase_return_add', edit: 'purchase_return_edit', delete: 'purchase_return_delete', view: 'purchase_return_view', payAdd: 'purchase_return_payment_add', payDelete: 'purchase_return_payment_delete', payView: 'purchase_return_payment_view' },
    priceFrom: 'price', stockEffect: -1, newLabel: 'New return', blurb: 'Goods you sent back to suppliers, and what they owe you.',
    linked: { idCol: 'purchase_id', table: 'db_purchase', codeCol: 'purchase_code', dateCol: 'purchase_date', label: 'Purchase', linesTable: 'db_purchaseitems', linesFk: 'purchase_id', linesQty: 'purchase_qty', partyCol: 'supplier_id' },
  },
}

/** Permission key that lets someone see every user's documents (otherwise only their own). */
export const VIEW_ALL: Record<DocId, string> = {
  sale: 'view_all_users_sales_invoices', sales_return: 'view_all_users_sales_return_invoices',
  purchase: 'view_all_users_purchase_invoices', purchase_return: 'view_all_users_purchase_return_invoices',
}
