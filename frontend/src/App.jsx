import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { shallow } from 'zustand/shallow'
import useStore, { filterPapers } from './store'
import { useKeyboard } from './hooks/useKeyboard'
import CollectionsSidebar from './components/CollectionsSidebar'
import Toolbar from './components/Toolbar'
import PaperList from './components/PaperList'
import PaperDetail from './components/PaperDetail'
import BatchDetail from './components/BatchDetail'
import AddModal from './components/modals/AddModal'
import TagsModal from './components/modals/TagsModal'
import RelatedTypeModal from './components/modals/RelatedTypeModal'

const GraphPanel = lazy(() => import('./components/GraphPanel'))
const ImportModal = lazy(() => import('./components/modals/ImportModal'))
const ClusterModal = lazy(() => import('./components/modals/ClusterModal'))
const HelpModal = lazy(() => import('./components/modals/HelpModal'))
const TagOverlay = lazy(() => import('./components/TagOverlay'))
const SettingsModal = lazy(() => import('./components/modals/SettingsModal'))
const NotesModal = lazy(() => import('./components/modals/NotesModal'))

export default function App() {
  const contextMenuRef = useRef(null)
  const {
    papers, selectedId, selectedIds, workspaceMode, viewMode, sidebarWidth, listPanelWidth,
    addOpen, tagsModalPaper, importOpen, relatedTypePicker, graphView, clusterView, helpOpen, tagOverlayOpen, settingsOpen, notesModalPaperId,
    similarView,
    toastMsg,
    hasHydrated,
    loadPapers, loadTags, loadCollections, loadSurveyTopics, loadRelationTypes, loadJobs, setSidebarWidth, setListPanelWidth,
    query, activeCollectionId, filterMode, filterTagId, filterSurveyTopicId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin,
    setWorkspaceMode, setViewMode, openAdd, openImport, refreshPaperMetadata, openJobs, openGraph, closeGraph, openSettings, openHelp, clearSelection, showToast,
  } = useStore((s) => ({
    papers: s.papers,
    selectedId: s.selectedId,
    selectedIds: s.selectedIds,
    workspaceMode: s.workspaceMode,
    viewMode: s.viewMode,
    sidebarWidth: s.sidebarWidth,
    listPanelWidth: s.listPanelWidth,
    addOpen: s.addOpen,
    tagsModalPaper: s.tagsModalPaper,
    importOpen: s.importOpen,
    relatedTypePicker: s.relatedTypePicker,
    graphView: s.graphView,
    clusterView: s.clusterView,
    helpOpen: s.helpOpen,
    tagOverlayOpen: s.tagOverlayOpen,
    settingsOpen: s.settingsOpen,
    notesModalPaperId: s.notesModalPaperId,
    similarView: s.similarView,
    toastMsg: s.toastMsg,
    hasHydrated: s.hasHydrated,
    loadPapers: s.loadPapers,
    loadTags: s.loadTags,
    loadCollections: s.loadCollections,
    loadSurveyTopics: s.loadSurveyTopics,
    loadRelationTypes: s.loadRelationTypes,
    loadJobs: s.loadJobs,
    setSidebarWidth: s.setSidebarWidth,
    setListPanelWidth: s.setListPanelWidth,
    query: s.query,
    activeCollectionId: s.activeCollectionId,
    filterMode: s.filterMode,
    filterTagId: s.filterTagId,
    filterSurveyTopicId: s.filterSurveyTopicId,
    filterYearMin: s.filterYearMin,
    filterYearMax: s.filterYearMax,
    filterCitationMin: s.filterCitationMin,
    filterCitationMax: s.filterCitationMax,
    filterSimilarityMin: s.filterSimilarityMin,
    setWorkspaceMode: s.setWorkspaceMode,
    setViewMode: s.setViewMode,
    openAdd: s.openAdd,
    openImport: s.openImport,
    refreshPaperMetadata: s.refreshPaperMetadata,
    openJobs: s.openJobs,
    openGraph: s.openGraph,
    closeGraph: s.closeGraph,
    openSettings: s.openSettings,
    openHelp: s.openHelp,
    clearSelection: s.clearSelection,
    showToast: s.showToast,
  }), shallow)
  const [contextMenu, setContextMenu] = useState(null)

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
  const filteredPapers = useMemo(
    () => filterPapers(papers, { filterMode, filterTagId, filterSurveyTopicId, activeCollectionId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin }),
    [papers, filterMode, filterTagId, filterSurveyTopicId, activeCollectionId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin]
  )

  useKeyboard()

  // Initial load
  useEffect(() => {
    if (!hasHydrated) return
    loadTags()
    loadCollections()
    loadRelationTypes()
  }, [hasHydrated])

  useEffect(() => {
    if (!hasHydrated) return
    loadSurveyTopics(activeCollectionId)
  }, [hasHydrated, activeCollectionId])

  // Reload papers when query or active collection changes
  useEffect(() => {
    if (!hasHydrated) return
    loadPapers()
  }, [hasHydrated, query, activeCollectionId, filterSurveyTopicId])

  useEffect(() => {
    if (!hasHydrated) return undefined
    loadJobs().catch(() => {})
    const timer = window.setInterval(() => {
      loadJobs().catch(() => {})
    }, 2000)
    return () => window.clearInterval(timer)
  }, [hasHydrated, loadJobs])

  useEffect(() => {
    if (!contextMenu) return undefined
    const close = () => setContextMenu(null)
    const closeOnScroll = (event) => {
      if (contextMenuRef.current?.contains(event.target)) return
      close()
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', closeOnScroll, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', closeOnScroll, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [contextMenu])

  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return
    const rect = contextMenuRef.current.getBoundingClientRect()
    const nextX = Math.min(contextMenu.x, Math.max(8, window.innerWidth - rect.width - 8))
    const nextY = Math.min(contextMenu.y, Math.max(8, window.innerHeight - rect.height - 8))
    if (nextX === contextMenu.x && nextY === contextMenu.y) return
    setContextMenu((prev) => (prev ? { ...prev, x: nextX, y: nextY } : prev))
  }, [contextMenu])

  const handleContextMenu = (event) => {
    if (event.target.closest('input, textarea, select, [contenteditable="true"]')) return
    if (event.target.closest('.app-context-menu')) return
    event.preventDefault()
    setContextMenu({ x: event.clientX, y: event.clientY })
  }

  const runContextAction = (action) => {
    setContextMenu(null)
    action()
  }

  const handleRefreshMetadata = async () => {
    try {
      const result = await refreshPaperMetadata()
      openJobs(result.citation_jobs?.[0]?.id ?? result.embedding_jobs?.[0]?.id ?? null)
      showToast(`Queued ${result.queued} jobs.`)
    } catch (error) {
      showToast(error.message, true)
    }
  }

  const handleGraphCurrentView = () => {
    if (workspaceMode === 'graph') {
      closeGraph()
      return
    }
    if (!filteredPapers.length) {
      showToast('No visible papers to graph.', true)
      return
    }
    openGraph({ mode: 'scope', title: 'Current View' })
  }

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
    <div
      id="app"
      className={`${viewMode === 'table' ? 'view-table' : ''}${workspaceMode === 'graph' ? ' workspace-graph' : ''}`}
      onContextMenu={handleContextMenu}
    >
      <CollectionsSidebar width={sidebarWidth} />
      <div className="panel-resizer" onMouseDown={(e) => startDrag('sidebar', e)} />

      <div id="left-panel" style={workspaceMode === 'graph' ? undefined : { width: listPanelWidth }}>
        <Toolbar />
        {workspaceMode === 'graph' ? (
          <Suspense fallback={<div className="empty-list">Loading graph…</div>}>
            <GraphPanel graphView={graphView} />
          </Suspense>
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
      <Suspense fallback={null}>
      {importOpen && <ImportModal />}
      {relatedTypePicker && <RelatedTypeModal paper={relatedTypePicker.paper} />}
      {clusterView && <ClusterModal paperIds={clusterView.paperIds} k={clusterView.k} />}
      {helpOpen && <HelpModal />}
      {tagOverlayOpen && <TagOverlay />}
      {settingsOpen && <SettingsModal />}
      {notesModalPaper && <NotesModal paper={notesModalPaper} />}
      </Suspense>

      {toastMsg && (
        <div className={`toast${toastMsg.isError ? ' toast-error' : ''}`}>
          {toastMsg.text}
        </div>
      )}

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="app-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button onClick={() => runContextAction(openAdd)}>Add paper</button>
          <button onClick={() => runContextAction(openImport)}>Import BibTeX</button>
          <button onClick={() => runContextAction(handleRefreshMetadata)}>Refresh metadata</button>
          <div className="context-menu-separator" />
          <button onClick={() => runContextAction(() => { setWorkspaceMode('papers'); setViewMode('list') })}>List view</button>
          <button onClick={() => runContextAction(() => { setWorkspaceMode('papers'); setViewMode('table') })}>Table view</button>
          <button onClick={() => runContextAction(handleGraphCurrentView)}>
            {workspaceMode === 'graph' ? 'Back to papers' : 'Graph current view'}
          </button>
          <div className="context-menu-separator" />
          <button disabled={selectedIds.length === 0} onClick={() => runContextAction(clearSelection)}>
            Clear selection
          </button>
          <button onClick={() => runContextAction(() => openSettings())}>Settings</button>
          <button onClick={() => runContextAction(openHelp)}>Help</button>
        </div>
      )}
    </div>
  )
}
