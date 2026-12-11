import type { Row } from '../../lib/useResource'
import type { Column } from '../../components/DataTable'
import MasterPage, { type MasterConfig } from './MasterPage'

const code = (key: string): Column => ({
  header: 'Code', sortKey: key,
  render: (r: Row) => <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">{r[key] || '—'}</span>,
})
const text = (header: string, key: string, sortable = true): Column => ({
  header, sortKey: sortable ? key : undefined,
  render: (r: Row) => <span className={key === 'description' ? 'text-slate-500' : 'font-medium text-slate-900'}>{r[key] || '—'}</span>,
})

const categories: MasterConfig = {
  title: 'Categories', subtitle: 'Group your items into categories.', singular: 'Category', table: 'db_category',
  perms: { add: 'items_category_add', edit: 'items_category_edit', delete: 'items_category_delete' },
  columns: [code('category_code'), text('Name', 'category_name'), text('Description', 'description', false)],
  searchCols: ['category_name', 'category_code', 'description'], order: { col: 'id', asc: false },
  fields: [{ name: 'category_name', label: 'Category name', required: true, maxLength: 100 }, { name: 'description', label: 'Description', type: 'textarea' }],
  hasStatus: true,
}

const brands: MasterConfig = {
  title: 'Brands', subtitle: 'The brands your items belong to.', singular: 'Brand', table: 'db_brands',
  perms: { add: 'brand_add', edit: 'brand_edit', delete: 'brand_delete' },
  columns: [code('brand_code'), text('Name', 'brand_name'), text('Description', 'description', false)],
  searchCols: ['brand_name', 'brand_code', 'description'], order: { col: 'id', asc: false },
  fields: [{ name: 'brand_name', label: 'Brand name', required: true, maxLength: 100 }, { name: 'description', label: 'Description', type: 'textarea' }],
  hasStatus: true,
}

const units: MasterConfig = {
  title: 'Units', subtitle: 'How items are measured or counted (bags, kg, pieces…).', singular: 'Unit', table: 'db_units',
  perms: { add: 'units_add', edit: 'units_edit', delete: 'units_delete' },
  columns: [text('Unit', 'unit_name'), text('Description', 'description', false)],
  searchCols: ['unit_name', 'description'], order: { col: 'id', asc: false },
  fields: [{ name: 'unit_name', label: 'Unit name', required: true, maxLength: 50 }, { name: 'description', label: 'Description', type: 'textarea' }],
  hasStatus: true,
}

const paymentTypes: MasterConfig = {
  title: 'Payment types', subtitle: 'Ways customers and suppliers can pay (cash, transfer, card…).', singular: 'Payment type', table: 'db_paymenttypes',
  perms: { add: 'payment_types_add', edit: 'payment_types_edit', delete: 'payment_types_delete' },
  columns: [text('Payment type', 'payment_type')],
  searchCols: ['payment_type'], order: { col: 'id', asc: true },
  fields: [{ name: 'payment_type', label: 'Payment type', required: true, maxLength: 50 }],
  hasStatus: true,
}

const currencies: MasterConfig = {
  title: 'Currency', subtitle: 'The currency shown on prices and invoices.', singular: 'Currency', table: 'db_currency',
  perms: { add: 'currency_add', edit: 'currency_edit', delete: 'currency_delete' },
  columns: [text('Name', 'currency_name'), text('Code', 'currency_code'), text('Symbol', 'currency')],
  searchCols: ['currency_name', 'currency_code'], order: { col: 'id', asc: true },
  fields: [
    { name: 'currency_name', label: 'Currency name', required: true, maxLength: 50, placeholder: 'e.g. Naira' },
    { name: 'currency_code', label: 'Code', required: true, maxLength: 10, placeholder: 'e.g. NGN' },
    { name: 'currency', label: 'Symbol', required: true, maxLength: 10, placeholder: 'e.g. ₦', hint: 'Shown next to amounts.' },
  ],
  hasStatus: true,
}

const countries: MasterConfig = {
  title: 'Countries', subtitle: 'Countries used in customer and supplier addresses.', singular: 'Country', table: 'db_country',
  perms: { add: 'places_add', edit: 'places_edit', delete: 'places_delete' },
  columns: [text('Country', 'country'), { header: 'Code', sortKey: 'country_code', render: (r: Row) => r.country_code || '—' }],
  searchCols: ['country', 'country_code'], order: { col: 'country', asc: true },
  fields: [{ name: 'country', label: 'Country', required: true, maxLength: 50 }, { name: 'country_code', label: 'Code (optional)', maxLength: 10 }],
  hasStatus: true,
}

const states: MasterConfig = {
  title: 'States', subtitle: 'States or regions within a country.', singular: 'State', table: 'db_states',
  perms: { add: 'places_add', edit: 'places_edit', delete: 'places_delete' },
  columns: [text('State', 'state'), text('Country', 'country')],
  searchCols: ['state', 'country', 'state_code'], order: { col: 'state', asc: true },
  fields: [
    { name: 'state', label: 'State', required: true, maxLength: 50 },
    { name: 'country', label: 'Country', type: 'select', required: true, optionsFrom: { table: 'db_country', value: 'country', label: 'country' } },
    { name: 'state_code', label: 'Code (optional)', maxLength: 10 },
  ],
  hasStatus: true,
}

const expenseCategories: MasterConfig = {
  title: 'Expense categories', subtitle: 'Group your expenses (fuel, salaries, repairs…).', singular: 'Expense category', table: 'db_expense_category',
  perms: { add: 'expense_category_add', edit: 'expense_category_edit', delete: 'expense_category_delete' },
  columns: [code('category_code'), text('Name', 'category_name'), text('Description', 'description', false)],
  searchCols: ['category_name', 'category_code', 'description'], order: { col: 'id', asc: false },
  fields: [{ name: 'category_name', label: 'Category name', required: true, maxLength: 100 }, { name: 'description', label: 'Description', type: 'textarea' }],
  hasStatus: true,
  onCreate: ({ username }) => ({ created_by: username }),
}

const smsTemplates: MasterConfig = {
  title: 'SMS templates', subtitle: 'The wording of the messages sent to customers. The two built-in ones are used when you tick “Send SMS” on a sale or a sales return.', singular: 'SMS template', table: 'db_smstemplates',
  perms: { add: 'sms_template_add', edit: 'sms_template_edit', delete: 'sms_template_delete' },
  columns: [text('Template', 'template_name'), { header: 'Message', render: (r: Row) => <span className="line-clamp-2 max-w-md whitespace-pre-line text-slate-500">{r.content || '—'}</span> }],
  searchCols: ['template_name', 'content'], order: { col: 'id', asc: true },
  fields: [
    { name: 'template_name', label: 'Template name', required: true, maxLength: 100 },
    { name: 'content', label: 'Message', type: 'textarea', required: true, hint: 'Use {{customer_name}}, {{sales_id}} (or {{return_id}}), {{sales_date}}, {{sales_amount}}, {{paid_amt}}, {{invoice_due_amt}}, {{cust_tot_due_amt}}, {{company_name}}, {{company_mobile}}, {{company_address}}, {{company_website}} and {{company_email}}. They are replaced with the real details.' },
  ],
  hasStatus: true,
  protectedIds: [1, 2],
}

export const CategoriesPage = () => <MasterPage cfg={categories} />
export const BrandsPage = () => <MasterPage cfg={brands} />
export const UnitsPage = () => <MasterPage cfg={units} />
export const PaymentTypesPage = () => <MasterPage cfg={paymentTypes} />
export const CurrencyPage = () => <MasterPage cfg={currencies} />
export const CountriesPage = () => <MasterPage cfg={countries} />
export const StatesPage = () => <MasterPage cfg={states} />
export const ExpenseCategoriesPage = () => <MasterPage cfg={expenseCategories} />
export const SmsTemplatesPage = () => <MasterPage cfg={smsTemplates} />
