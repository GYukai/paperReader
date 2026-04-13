import { useEffect } from 'react'
import useStore from './store'
import { useKeyboard } from './hooks/useKeyboard'
import CollectionsSidebar from './components/CollectionsSidebar'
import Toolbar from './components/Toolbar'
import PaperList from './components/PaperList'
import PaperDetail from './components/PaperDetail'
import BatchDetail from './components/BatchDetail'
import AddModal from './components/modals/AddModal'
import TagsModal from './components/modals/TagsModal'
import ImportModal from './components/modals/ImportModal'
import SimilarModal from './components/modals/SimilarModal'
import GraphModal from './components/modals/GraphModal'
import RefreshLogModal from './components/modals/RefreshLogModal'
import HelpModal from './components/modals/HelpModal'

export default function App() {
  const {
    papers, selectedId, selectedIds, viewMode, sidebarWidth, listPanelWidth,
    addOpen, tagsModalPaper, importOpen, similarPaper, graphView, refreshLog, helpOpen,
    toastMsg,
    loadPapers, loadTags, loadCollections, setSidebarWidth, setListPanelWidth,
    query, activeCollectionId,
  } = useStore()

  const selectedPaper = papers.find((p) => p.id === selectedId) ?? null
  const selectedPapers = papers.filter((p) => selectedIds.includes(p.id))

  useKeyboard()

  // Initial load
  useEffect(() => {
    loadTags()
    loadCollections()
  }, [])

  // Reload papers when query or active collection changes
  useEffect(() => {
    loadPapers()
  }, [query, activeCollectionId])

  const startDrag = (kind, event) => {
    event.preventDefault()
    const startX = event.clientX
    const startSidebar = sidebarWidth
    const startList = listPanelWidth

    const onMove = (moveEvent) => {
      const delta = moveEvent.clientX - startX
      if (kind === 'sidebar') {
        setSidebarWidth(Math.max(160, Math.min(420, startSidebar + delta)))
      } else {
        setListPanelWidth(Math.max(260, Math.min(window.innerWidth - 280, startList + delta)))
      }
    }

    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div id="app" className={viewMode === 'table' ? 'view-table' : ''}>
      <CollectionsSidebar width={sidebarWidth} />
      <div className="panel-resizer" onMouseDown={(e) => startDrag('sidebar', e)} />

      <div id="left-panel" style={{ width: listPanelWidth }}>
        <Toolbar />
        <div id="paper-list" className={viewMode === 'table' ? 'table-mode' : ''}>
          <PaperList />
        </div>
      </div>

      <div className="panel-resizer" onMouseDown={(e) => startDrag('list', e)} />

      <div id="right-panel">
        {selectedIds.length > 1 ? (
          <BatchDetail papers={selectedPapers} />
        ) : selectedPaper ? (
          <PaperDetail paper={selectedPaper} />
        ) : (
          <div id="detail-empty">
            <div className="empty-hint">
              <p>No paper selected</p>
              <p className="hint-keys">
                <kbd>a</kbd> add &nbsp;·&nbsp; <kbd>j/k</kbd> navigate &nbsp;·&nbsp; <kbd>?</kbd> help
              </p>
            </div>
          </div>
        )}
      </div>

      {addOpen && <AddModal />}
      {tagsModalPaper && <TagsModal selection={tagsModalPaper} />}
      {importOpen && <ImportModal />}
      {similarPaper && <SimilarModal paper={similarPaper} />}
      {graphView && <GraphModal graphView={graphView} />}
      {refreshLog && <RefreshLogModal refreshLog={refreshLog} />}
      {helpOpen && <HelpModal />}

      {toastMsg && (
        <div className={`toast${toastMsg.isError ? ' toast-error' : ''}`}>
          {toastMsg.text}
        </div>
      )}
    </div>
  )
}
