import ReportPage from './ReportPage'
import { REPORT_BY_ID } from './reportDefs'

/** One report by name, so the route table does not have to load every report definition up front. */
export default function ReportRoute({ id }: { id: string }) {
  return <ReportPage def={REPORT_BY_ID[id]} />
}
