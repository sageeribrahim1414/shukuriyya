/** Every privilege a role can hold, grouped like the original role editor. `key` is stored in the database. */
export interface PermItem { key: string; label: string }
export interface PermGroup { id: string; title: string; hint?: string; items: PermItem[] }

const crud = (prefix: string, noun = ''): PermItem[] => [
  { key: `${prefix}_add`, label: `Add${noun}` },
  { key: `${prefix}_edit`, label: `Edit${noun}` },
  { key: `${prefix}_delete`, label: `Delete${noun}` },
  { key: `${prefix}_view`, label: `View${noun}` },
]

export const PERMISSION_GROUPS: PermGroup[] = [
  { id: 'dashboard', title: 'Dashboard', items: [{ key: 'dashboard_view', label: 'View dashboard data' }] },
  {
    id: 'sales', title: 'Sales & POS',
    items: [
      { key: 'pos', label: 'Use the POS' },
      ...crud('sales'),
      { key: 'view_all_users_sales_invoices', label: "View all users' sales invoices" },
      { key: 'sales_payment_view', label: 'View sales payments' },
      { key: 'sales_payment_add', label: 'Add sales payments' },
      { key: 'sales_payment_delete', label: 'Delete sales payments' },
    ],
  },
  {
    id: 'sales_return', title: 'Sales returns',
    items: [
      ...crud('sales_return'),
      { key: 'view_all_users_sales_return_invoices', label: "View all users' sales return invoices" },
      { key: 'sales_return_payment_view', label: 'View sales return payments' },
      { key: 'sales_return_payment_add', label: 'Add sales return payments' },
      { key: 'sales_return_payment_delete', label: 'Delete sales return payments' },
    ],
  },
  {
    id: 'purchase', title: 'Purchases',
    items: [
      ...crud('purchase'),
      { key: 'view_all_users_purchase_invoices', label: "View all users' purchase invoices" },
      { key: 'purchase_payment_view', label: 'View purchase payments' },
      { key: 'purchase_payment_add', label: 'Add purchase payments' },
      { key: 'purchase_payment_delete', label: 'Delete purchase payments' },
    ],
  },
  {
    id: 'purchase_return', title: 'Purchase returns',
    items: [
      ...crud('purchase_return'),
      { key: 'view_all_users_purchase_return_invoices', label: "View all users' purchase return invoices" },
      { key: 'purchase_return_payment_view', label: 'View purchase return payments' },
      { key: 'purchase_return_payment_add', label: 'Add purchase return payments' },
      { key: 'purchase_return_payment_delete', label: 'Delete purchase return payments' },
    ],
  },
  {
    id: 'items', title: 'Items',
    items: [
      ...crud('items'),
      { key: 'items_category_add', label: 'Add category' },
      { key: 'items_category_edit', label: 'Edit category' },
      { key: 'items_category_delete', label: 'Delete category' },
      { key: 'items_category_view', label: 'View categories' },
      { key: 'print_labels', label: 'Print labels' },
      { key: 'import_items', label: 'Import items' },
    ],
  },
  { id: 'brand', title: 'Brands', items: crud('brand') },
  { id: 'customers', title: 'Customers', items: [...crud('customers'), { key: 'import_customers', label: 'Import customers' }] },
  { id: 'suppliers', title: 'Suppliers', items: [...crud('suppliers'), { key: 'import_suppliers', label: 'Import suppliers' }] },
  {
    id: 'expense', title: 'Expenses',
    items: [
      ...crud('expense'),
      { key: 'expense_category_add', label: 'Add category' },
      { key: 'expense_category_edit', label: 'Edit category' },
      { key: 'expense_category_delete', label: 'Delete category' },
      { key: 'expense_category_view', label: 'View categories' },
    ],
  },
  { id: 'damages', title: 'Damages', hint: 'Recording a damage takes the quantity off stock and counts as a loss.', items: crud('damages') },
  { id: 'places', title: 'Places (countries & states)', items: crud('places') },
  {
    id: 'reports', title: 'Reports',
    items: [
      { key: 'profit_report', label: 'Profit & loss report' },
      { key: 'sales_report', label: 'Sales report' },
      { key: 'item_sales_report', label: 'Sales items report' },
      { key: 'sales_payments_report', label: 'Sales payments report' },
      { key: 'sales_return_report', label: 'Sales return report' },
      { key: 'purchase_report', label: 'Purchase report' },
      { key: 'item_purchase_report', label: 'Purchase items report' },
      { key: 'purchase_payments_report', label: 'Purchase payments report' },
      { key: 'purchase_return_report', label: 'Purchase return report' },
      { key: 'stock_report', label: 'Stock report' },
      { key: 'expense_report', label: 'Expense report' },
      { key: 'expired_items_report', label: 'Expired items report' },
    ],
  },
  { id: 'users', title: 'Users', items: crud('users') },
  { id: 'roles', title: 'Roles & permissions', hint: 'Be careful: people with these can change who can do what.', items: crud('roles') },
  { id: 'audit', title: 'Audit trail', hint: 'Shows who did what and when, including the activity of other staff.', items: [{ key: 'audit_view', label: 'View the audit trail' }] },
  {
    id: 'sms', title: 'SMS',
    items: [
      { key: 'send_sms', label: 'Send SMS' },
      { key: 'sms_template_add', label: 'Add SMS template' },
      { key: 'sms_template_edit', label: 'Edit SMS template' },
      { key: 'sms_template_delete', label: 'Delete SMS template' },
      { key: 'sms_template_view', label: 'View SMS templates' },
      { key: 'sms_api_view', label: 'View SMS API settings' },
      { key: 'sms_api_edit', label: 'Edit SMS API settings' },
    ],
  },
  { id: 'tax', title: 'Tax', items: crud('tax') },
  { id: 'units', title: 'Units', items: crud('units') },
  { id: 'payment_types', title: 'Payment types', items: crud('payment_types') },
  { id: 'currency', title: 'Currency', items: crud('currency') },
  {
    id: 'settings', title: 'Company & site settings',
    items: [
      { key: 'company_edit', label: 'Edit company profile' },
      { key: 'site_edit', label: 'Edit site settings' },
    ],
  },
  { id: 'backup', title: 'Backup', hint: 'A backup holds every record in the system, so give this only to people you fully trust.', items: [{ key: 'backup_download', label: 'Download a backup' }] },
]

export const ALL_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.key))
