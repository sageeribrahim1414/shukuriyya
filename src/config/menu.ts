import {
  BarChart3,
  LayoutDashboard,
  MapPin,
  MessageSquare,
  Package,
  PackageX,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  Truck,
  UserCog,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

/** A page. `perms` = permission keys, any one of which is enough (empty = every signed-in staff member). */
export interface MenuLeaf {
  label: string
  to: string
  perms: string[]
  /** The build phase in which this page is delivered (shown on pages not built yet). */
  phase: number
}

export interface MenuItem {
  label: string
  icon: LucideIcon
  to?: string
  perms?: string[]
  phase?: number
  children?: MenuLeaf[]
}

// Same structure and permission keys as the original application's sidebar.
export const MENU: MenuItem[] = [
  { label: 'Dashboard', icon: LayoutDashboard, to: '/dashboard', perms: ['dashboard_view'], phase: 4 },
  { label: 'POS', icon: Store, to: '/pos', perms: ['pos'], phase: 3 },
  {
    label: 'Sales',
    icon: ShoppingCart,
    children: [
      { label: 'New Sale', to: '/sales/new', perms: ['sales_add'], phase: 3 },
      { label: 'Sales List', to: '/sales', perms: ['sales_view'], phase: 3 },
      { label: 'Sales Return', to: '/sales-returns/new', perms: ['sales_return_add'], phase: 3 },
      { label: 'Sales Return List', to: '/sales-returns', perms: ['sales_return_view'], phase: 3 },
    ],
  },
  {
    label: 'Purchase',
    icon: ShoppingBag,
    children: [
      { label: 'New Purchase', to: '/purchases/new', perms: ['purchase_add'], phase: 3 },
      { label: 'Purchase List', to: '/purchases', perms: ['purchase_view'], phase: 3 },
      { label: 'Purchase Return', to: '/purchase-returns/new', perms: ['purchase_return_add'], phase: 3 },
      { label: 'Purchase Return List', to: '/purchase-returns', perms: ['purchase_return_view'], phase: 3 },
    ],
  },
  {
    label: 'Items',
    icon: Package,
    children: [
      { label: 'New Item', to: '/items/new', perms: ['items_add'], phase: 2 },
      { label: 'Items List', to: '/items', perms: ['items_view'], phase: 2 },
      { label: 'Categories', to: '/categories', perms: ['items_category_view'], phase: 2 },
      { label: 'Brands', to: '/brands', perms: ['brand_view'], phase: 2 },
      { label: 'Print Labels', to: '/items/labels', perms: ['print_labels'], phase: 5 },
      { label: 'Import Items', to: '/items/import', perms: ['import_items'], phase: 6 },
    ],
  },
  {
    label: 'Customers',
    icon: Users,
    children: [
      { label: 'Customers List', to: '/customers', perms: ['customers_view'], phase: 2 },
      { label: 'Import Customers', to: '/customers/import', perms: ['import_customers'], phase: 6 },
    ],
  },
  {
    label: 'Suppliers',
    icon: Truck,
    children: [
      { label: 'Suppliers List', to: '/suppliers', perms: ['suppliers_view'], phase: 2 },
      { label: 'Import Suppliers', to: '/suppliers/import', perms: ['import_suppliers'], phase: 6 },
    ],
  },
  {
    label: 'Expenses',
    icon: Wallet,
    children: [
      { label: 'New Expense', to: '/expenses/new', perms: ['expense_add'], phase: 3 },
      { label: 'Expenses List', to: '/expenses', perms: ['expense_view'], phase: 3 },
      { label: 'Expense Categories', to: '/expense-categories', perms: ['expense_category_view'], phase: 2 },
    ],
  },
  {
    label: 'Damages',
    icon: PackageX,
    children: [
      { label: 'Log Damage', to: '/damages/new', perms: ['damages_add'], phase: 4 },
      { label: 'Damages List', to: '/damages', perms: ['damages_view'], phase: 4 },
    ],
  },
  {
    label: 'Places',
    icon: MapPin,
    children: [
      { label: 'Countries', to: '/countries', perms: ['places_view'], phase: 2 },
      { label: 'States', to: '/states', perms: ['places_view'], phase: 2 },
    ],
  },
  {
    label: 'Reports',
    icon: BarChart3,
    children: [
      { label: 'Profit & Loss', to: '/reports/profit-loss', perms: ['profit_report'], phase: 4 },
      { label: 'Sales Report', to: '/reports/sales', perms: ['sales_report'], phase: 4 },
      { label: 'Sales Items Report', to: '/reports/sales-items', perms: ['item_sales_report'], phase: 4 },
      { label: 'Sales Payments', to: '/reports/sales-payments', perms: ['sales_payments_report'], phase: 4 },
      { label: 'Sales Return Report', to: '/reports/sales-returns', perms: ['sales_return_report'], phase: 4 },
      { label: 'Purchase Report', to: '/reports/purchases', perms: ['purchase_report'], phase: 4 },
      { label: 'Purchase Items Report', to: '/reports/purchase-items', perms: ['item_purchase_report'], phase: 4 },
      { label: 'Purchase Payments', to: '/reports/purchase-payments', perms: ['purchase_payments_report'], phase: 4 },
      { label: 'Purchase Return Report', to: '/reports/purchase-returns', perms: ['purchase_return_report'], phase: 4 },
      { label: 'Stock Report', to: '/reports/stock', perms: ['stock_report'], phase: 4 },
      { label: 'Expense Report', to: '/reports/expenses', perms: ['expense_report'], phase: 4 },
      { label: 'Expired Items', to: '/reports/expired-items', perms: ['expired_items_report'], phase: 4 },
    ],
  },
  {
    label: 'Users & Roles',
    icon: UserCog,
    children: [
      { label: 'Users', to: '/users', perms: ['users_view'], phase: 1 },
      { label: 'Roles & Permissions', to: '/roles', perms: ['roles_view'], phase: 1 },
      { label: 'Audit Trail', to: '/audit', perms: ['audit_view'], phase: 1 },
    ],
  },
  {
    label: 'SMS',
    icon: MessageSquare,
    children: [
      { label: 'Send SMS', to: '/sms/send', perms: ['send_sms'], phase: 6 },
      { label: 'SMS Templates', to: '/sms/templates', perms: ['sms_template_view'], phase: 6 },
      { label: 'SMS API', to: '/sms/api', perms: ['sms_api_view'], phase: 6 },
    ],
  },
  {
    label: 'Settings',
    icon: Settings,
    children: [
      { label: 'Company Profile', to: '/settings/company', perms: ['company_edit'], phase: 2 },
      { label: 'Site Settings', to: '/settings/site', perms: ['site_edit'], phase: 2 },
      { label: 'Tax', to: '/settings/tax', perms: ['tax_view'], phase: 2 },
      { label: 'Units', to: '/settings/units', perms: ['units_view'], phase: 2 },
      { label: 'Payment Types', to: '/settings/payment-types', perms: ['payment_types_view'], phase: 2 },
      { label: 'Currency', to: '/settings/currency', perms: ['currency_view'], phase: 2 },
      { label: 'Backup', to: '/settings/backup', perms: ['backup_download'], phase: 7 },
    ],
  },
]

export interface FlatRoute {
  label: string
  to: string
  perms: string[]
  phase: number
  group?: string
}

/** Every page in the menu as a flat list (used to register routes and the page title). */
export function flatRoutes(): FlatRoute[] {
  const out: FlatRoute[] = []
  for (const m of MENU) {
    if (m.to) out.push({ label: m.label, to: m.to, perms: m.perms ?? [], phase: m.phase ?? 0 })
    for (const c of m.children ?? []) out.push({ ...c, group: m.label })
  }
  return out
}
