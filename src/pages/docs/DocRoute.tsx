import DocumentForm from './DocumentForm'
import DocumentList from './DocumentList'
import { DOCS, type DocId } from './docConfigs'

export function DocListRoute({ doc }: { doc: DocId }) { return <DocumentList kind={DOCS[doc]} /> }
export function DocFormRoute({ doc }: { doc: DocId }) { return <DocumentForm kind={DOCS[doc]} /> }
