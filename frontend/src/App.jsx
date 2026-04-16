import { useEffect } from 'react'
import useStore from './store'
import { useKeyboard } from './hooks/useKeyboard'
import CollectionsSidebar from './components/CollectionsSidebar'
import Toolbar from './components/Toolbar'
import PaperList from './components/PaperList'
import PaperDetail from './components/PaperDetail'
import BatchDetail from './components/BatchDetail'
import GraphPanel from './components/GraphPanel'
import AddModal from './components/modals/AddModal'
import TagsModal from './components/modals/TagsModal'
import ImportModal from './components/modals/ImportModal'
import RelatedTypeModal from './components/modals/RelatedTypeModal'
import ClusterModal from './components/modals/ClusterModal'
import JobQueueModal from './components/modals/JobQueueModal'
import HelpModal from './components/modals/HelpModal'
import TagOverlay from './components/TagOverlay'
import SettingsModal from './components/modals/SettingsModal'
import NotesModal from './components/modals/NotesModal'

export default function App() {
  const {
    papers, selectedId, selectedIds, workspaceMode, viewMode, sidebarWidth, listPanelWidth,
    addOpen, tagsModalPaper, importOpen, relatedTypePicker, graphView, clusterView, jobsOpen, helpOpen, tagOverlayOpen, settingsOpen, notesModalPaperId,
    similarView,
    toastMsg,
    loadPapers, loadTags, loadCollections, loadRelationTypes, loadJobs, setSidebarWidth, setListPanelWidth,
    query, activeCollectionId,
  } = useStore()

  const selectedPaper = similarView
    ? (
      similarView.originalPapers.find((p) => p.id === selectedId)
      ?? similarView.originalPapers.find((p) => p.id === similarView.referencePaper.id)
      ?? similarView.referencePaper
    )
    : (papers.find((p) => p.id === selectedId) ?? null)
  const notesModalPaper = notesModalPaperId == null
    ? null
    : (
      papers.find((paper) => paper.id === notesModalPaperId)
      ?? similarView?.originalPapers.find((paper) => paper.id === notesModalPaperId)
      ?? null
    )
  const selectedPapers = papers.filter((p) => selectedIds.includes(p.id))

  useKeyboard()

  // Initial load
  useEffect(() => {
    loadTags()
    loadCollections()
    loadRelationTypes()
  }, [])

  // Reload papers when query or active collection changes
  useEffect(() => {
    loadPapers()
  }, [query, activeCollectionId])

  useEffect(() => {
    loadJobs().catch(() => {})
    const timer = window.setInterval(() => {
      loadJobs().catch(() => {})
    }, 2000)
    return () => window.clearInterval(timer)
  }, [loadJobs])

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
    <div id="app" className={`${viewMode === 'table' ? 'view-table' : ''}${workspaceMode === 'graph' ? ' workspace-graph' : ''}`}>
      <CollectionsSidebar width={sidebarWidth} />
      <div className="panel-resizer" onMouseDown={(e) => startDrag('sidebar', e)} />

      <div id="left-panel" style={workspaceMode === 'graph' ? undefined : { width: listPanelWidth }}>
        <Toolbar />
        {workspaceMode === 'graph' ? (
          <GraphPanel graphView={graphView} />
        ) : (
          <div id="paper-list" className={viewMode === 'table' ? 'table-mode' : ''}>
            <PaperList />
          </div>
        )}
      </div>

      {workspaceMode !== 'graph' && (
        <div className="panel-resizer" onMouseDown={(e) => startDrag('list', e)} />
      )}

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
      {relatedTypePicker && <RelatedTypeModal paper={relatedTypePicker.paper} />}
      {clusterView && <ClusterModal paperIds={clusterView.paperIds} k={clusterView.k} />}
      {jobsOpen && <JobQueueModal />}
      {helpOpen && <HelpModal />}
      {tagOverlayOpen && <TagOverlay />}
      {settingsOpen && <SettingsModal />}
      {notesModalPaper && <NotesModal paper={notesModalPaper} />}

      {toastMsg && (
        <div className={`toast${toastMsg.isError ? ' toast-error' : ''}`}>
          {toastMsg.text}
        </div>
      )}
    </div>
  )
}
