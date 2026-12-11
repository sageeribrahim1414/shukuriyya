import ContactPage, { type ContactKind } from './ContactPage'

const customers: ContactKind = {
  noun: 'Customer', plural: 'Customers', table: 'db_customers', nameCol: 'customer_name', codeCol: 'customer_code', dueCol: 'sales_due',
  perms: { add: 'customers_add', edit: 'customers_edit', delete: 'customers_delete' }, protectedId: 1, idsAreText: true,
  blurb: 'People and businesses you sell to. Their dues update as they buy and pay.',
}
const suppliers: ContactKind = {
  noun: 'Supplier', plural: 'Suppliers', table: 'db_suppliers', nameCol: 'supplier_name', codeCol: 'supplier_code', dueCol: 'purchase_due',
  perms: { add: 'suppliers_add', edit: 'suppliers_edit', delete: 'suppliers_delete' }, idsAreText: false,
  blurb: 'Who you buy from. Their dues update as you receive purchases and pay.',
}

export const CustomersPage = () => <ContactPage kind={customers} />
export const SuppliersPage = () => <ContactPage kind={suppliers} />
