import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { RequireAuth, RequirePerm } from './auth/guards'
import { AuthProvider } from './auth/AuthProvider'
import { ToastProvider } from './components/ToastProvider'
import { useAuth } from './auth/useAuth'
import AppShell from './layout/AppShell'
import { flatRoutes } from './config/menu'
import { DOCS } from './pages/docs/docConfigs'
import { FullScreenLoader } from './components/Brand'
import Login from './pages/Login'
import NoAccess from './pages/NoAccess'
import Placeholder from './pages/Placeholder'

// Every screen is its own small download, fetched the first time it is opened (and quietly ahead of time, see prefetch.ts).
// Only the sign-in page and the frame around the screens are in the first download.
const page = <P extends object>(load: () => Promise<{ default: ComponentType<P> }>) => lazy(load)
const named = <P extends object>(load: () => Promise<Record<string, unknown>>, name: string) =>
  lazy(() => load().then((m) => ({ default: m[name] as ComponentType<P> })))

const ResetPassword = page(() => import('./pages/ResetPassword'))
const Dashboard = page(() => import('./pages/Dashboard'))
const Account = page(() => import('./pages/Account'))
const Roles = page(() => import('./pages/Roles'))
const RoleEditor = page(() => import('./pages/RoleEditor'))
const Users = page(() => import('./pages/Users'))
const TaxPage = page(() => import('./pages/master/Tax'))
const Items = page(() => import('./pages/items/Items'))
const ItemForm = page(() => import('./pages/items/ItemForm'))
const LabelsPage = page(() => import('./pages/items/Labels'))
const Company = page(() => import('./pages/settings/Company'))
const Site = page(() => import('./pages/settings/Site'))
const Backup = page(() => import('./pages/settings/Backup'))
const Pos = page(() => import('./pages/pos/Pos'))
const Expenses = page(() => import('./pages/expenses/Expenses'))
const Damages = page(() => import('./pages/damages/Damages'))
const ProfitLoss = page(() => import('./pages/reports/ProfitLoss'))
const ReportRoute = page<{ id: string }>(() => import('./pages/reports/ReportRoute'))
const AuditTrail = page(() => import('./pages/audit/AuditTrail'))
const PrintPage = page(() => import('./pages/print/PrintPage'))
const ImportPage = page<{ kind: 'items' | 'customers' | 'suppliers' }>(() => import('./pages/import/ImportPage'))
const SmsSend = page(() => import('./pages/sms/SmsSend'))
const SmsApi = page(() => import('./pages/sms/SmsApi'))
const CustomersPage = named(() => import('./pages/contacts/pages'), 'CustomersPage')
const SuppliersPage = named(() => import('./pages/contacts/pages'), 'SuppliersPage')
const DocListRoute = named<{ doc: keyof typeof DOCS }>(() => import('./pages/docs/DocRoute'), 'DocListRoute')
const DocFormRoute = named<{ doc: keyof typeof DOCS }>(() => import('./pages/docs/DocRoute'), 'DocFormRoute')
const master = (name: string) => named(() => import('./pages/master/configs'), name)
const SmsTemplatesPage = master('SmsTemplatesPage')
const BrandsPage = master('BrandsPage')
const CategoriesPage = master('CategoriesPage')
const CountriesPage = master('CountriesPage')
const CurrencyPage = master('CurrencyPage')
const ExpenseCategoriesPage = master('ExpenseCategoriesPage')
const PaymentTypesPage = master('PaymentTypesPage')
const StatesPage = master('StatesPage')
const UnitsPage = master('UnitsPage')

const ROUTES = flatRoutes()
const report = (id: string) => <ReportRoute id={id} />

// Pages that are built. Anything else in the menu shows a placeholder.
const BUILT: Record<string, ReactNode> = {
  '/dashboard': <Dashboard />,
  '/users': <Users />,
  '/roles': <Roles />,
  '/audit': <AuditTrail />,
  '/settings/backup': <Backup />,
  '/items/labels': <LabelsPage />,
  '/items/import': <ImportPage kind="items" />,
  '/customers/import': <ImportPage kind="customers" />,
  '/suppliers/import': <ImportPage kind="suppliers" />,
  '/sms/send': <SmsSend />,
  '/sms/templates': <SmsTemplatesPage />,
  '/sms/api': <SmsApi />,
  '/categories': <CategoriesPage />,
  '/brands': <BrandsPage />,
  '/settings/units': <UnitsPage />,
  '/settings/tax': <TaxPage />,
  '/settings/payment-types': <PaymentTypesPage />,
  '/settings/currency': <CurrencyPage />,
  '/countries': <CountriesPage />,
  '/states': <StatesPage />,
  '/expense-categories': <ExpenseCategoriesPage />,
  '/items': <Items />,
  '/items/new': <ItemForm />,
  '/customers': <CustomersPage />,
  '/suppliers': <SuppliersPage />,
  '/settings/company': <Company />,
  '/settings/site': <Site />,
  '/pos': <Pos />,
  '/reports/profit-loss': <ProfitLoss />,
  '/reports/sales': report('sales'),
  '/reports/sales-items': report('sales-items'),
  '/reports/sales-payments': report('sales-payments'),
  '/reports/sales-returns': report('sales-returns'),
  '/reports/purchases': report('purchases'),
  '/reports/purchase-items': report('purchase-items'),
  '/reports/purchase-payments': report('purchase-payments'),
  '/reports/purchase-returns': report('purchase-returns'),
  '/reports/stock': report('stock'),
  '/reports/expenses': report('expenses'),
  '/reports/expired-items': report('expired-items'),
  '/expenses': <Expenses />,
  '/expenses/new': <Navigate to="/expenses?new=1" replace />,
  '/damages': <Damages />,
  '/damages/new': <Navigate to="/damages?new=1" replace />,
  '/sales': <DocListRoute doc="sale" />,
  '/sales/new': <DocFormRoute doc="sale" />,
  '/sales-returns': <DocListRoute doc="sales_return" />,
  '/sales-returns/new': <DocFormRoute doc="sales_return" />,
  '/purchases': <DocListRoute doc="purchase" />,
  '/purchases/new': <DocFormRoute doc="purchase" />,
  '/purchase-returns': <DocListRoute doc="purchase_return" />,
  '/purchase-returns/new': <DocFormRoute doc="purchase_return" />,
}

/** "/home" sends staff to the first page their role allows. */
function Home() {
  const { can } = useAuth()
  const first = ROUTES.find((r) => can(...r.perms) && r.perms.length > 0)
  return first ? <Navigate to={first.to} replace /> : <NoAccess />
}

export default function StaffApp() {
  return (
    <AuthProvider>
    <ToastProvider>
    <Suspense fallback={<FullScreenLoader />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route element={<RequireAuth />}>
          <Route path="/print/:doc/:id" element={<PrintPage />} />
          <Route element={<AppShell />}>
            <Route path="/home" element={<Home />} />
            <Route path="/account" element={<Account />} />
            {ROUTES.map((r) => (
              <Route
                key={r.to}
                path={r.to}
                element={
                  <RequirePerm perms={r.perms}>
                    {BUILT[r.to] ?? <Placeholder title={r.label} phase={r.phase} />}
                  </RequirePerm>
                }
              />
            ))}
            {Object.values(DOCS).map((d) => (
              <Route key={d.id} path={`${d.listPath}/:id`} element={<RequirePerm perms={[d.perms.edit]}><DocFormRoute doc={d.id} /></RequirePerm>} />
            ))}
            <Route path="/items/:id" element={<RequirePerm perms={['items_edit']}><ItemForm /></RequirePerm>} />
            <Route path="/roles/new" element={<RequirePerm perms={['roles_add']}><RoleEditor /></RequirePerm>} />
            <Route path="/roles/:id" element={<RequirePerm perms={['roles_view', 'roles_edit']}><RoleEditor /></RequirePerm>} />
            <Route path="*" element={<Placeholder title="Page not found" phase={0} />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
    </ToastProvider>
    </AuthProvider>
  )
}
