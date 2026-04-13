import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import * as api from './api'
import { COLUMN_DEFS, DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLS } from './constants'

// Helper: filter papers based on current filter state
export function filterPapers(papers, { filterMode, filterTagId, activeCollectionId }) {
  return papers.filter((p) => {
    if (filterMode === 'read' && !p.read) return false
    if (filterMode === 'unread' && p.read) return false
    if (filterTagId !== null && !p.tags.some((t) => t.id === filterTagId)) return false
    if (activeCollectionId !== null && !p.collections?.some((c) => c.id === activeCollectionId)) return false
    return true
  })
}

const useStore = create(
  persist(
    (set, get) => ({
      // ── Persisted view prefs ──────────────────────────────────────
      viewMode: 'list',
      visibleCols: DEFAULT_VISIBLE_COLS,
      columnWidths: DEFAULT_COLUMN_WIDTHS,
      sortCol: 'added',
      sortDir: 'desc',
      sidebarWidth: 220,
      listPanelWidth: 360,
      savedFilters: [],

      // ── Runtime data ──────────────────────────────────────────────
      papers: [],
      tags: [],
      collections: [],
      selectedId: null,
      selectedIds: [],
      selectionAnchorId: null,
      activeCollectionId: null,
      filterMode: 'all',
      filterTagId: null,
      query: '',

      // ── Modal states ──────────────────────────────────────────────
      addOpen: false,
      tagsModalPaper: null,
      importOpen: false,
      similarPaper: null,
      graphView: null,
      refreshLog: null,
      helpOpen: false,

      // ── Toast ─────────────────────────────────────────────────────
      toastMsg: null,

      // ── Notes editing ─────────────────────────────────────────────
      editingNotes: false,

      // ── View actions ──────────────────────────────────────────────
      setViewMode: (viewMode) => set({ viewMode }),
      setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
      setListPanelWidth: (listPanelWidth) => set({ listPanelWidth }),
      setColumnWidth: (colId, width) =>
        set((s) => ({ columnWidths: { ...s.columnWidths, [colId]: width } })),
      setSort: (col) =>
        set((s) => ({
          sortCol: col,
          sortDir: s.sortCol === col ? (s.sortDir === 'asc' ? 'desc' : 'asc') : 'desc',
        })),
      toggleCol: (colId) =>
        set((s) => {
          if (COLUMN_DEFS.find((c) => c.id === colId)?.alwaysOn) return {}
          const allIds = COLUMN_DEFS.map((c) => c.id)
          const cur = s.visibleCols
          const newVisible = cur.includes(colId)
            ? cur.filter((c) => c !== colId)
            : allIds.filter((id) => cur.includes(id) || id === colId)
          return { visibleCols: newVisible }
        }),

      // ── Selection & filter ────────────────────────────────────────
      selectPaper: (id, options = {}) =>
        set((s) => {
          const orderedIds = options.orderedIds ?? s.papers.map((p) => p.id)
          if (options.range) {
            const anchor = s.selectionAnchorId ?? s.selectedId ?? id
            const start = orderedIds.indexOf(anchor)
            const end = orderedIds.indexOf(id)
            if (start !== -1 && end !== -1) {
              const [from, to] = start < end ? [start, end] : [end, start]
              return {
                selectedId: id,
                selectedIds: orderedIds.slice(from, to + 1),
                selectionAnchorId: anchor,
                editingNotes: false,
              }
            }
          }

          if (options.toggle) {
            const has = s.selectedIds.includes(id)
            const nextIds = has ? s.selectedIds.filter((pid) => pid !== id) : [...s.selectedIds, id]
            return {
              selectedId: has ? (nextIds[nextIds.length - 1] ?? null) : id,
              selectedIds: nextIds,
              selectionAnchorId: id,
              editingNotes: false,
            }
          }

          return { selectedId: id, selectedIds: [id], selectionAnchorId: id, editingNotes: false }
        }),
      clearSelection: () => set({ selectedId: null, selectedIds: [], selectionAnchorId: null, editingNotes: false }),
      setActiveCollection: (id) => set({ activeCollectionId: id, selectedId: null, selectedIds: [], selectionAnchorId: null }),
      setFilterMode: (filterMode) => set({ filterMode }),
      setFilterTagId: (filterTagId) => set({ filterTagId }),
      setQuery: (query) => set({ query }),
      saveCurrentFilter: (name) =>
        set((s) => {
          const filter = {
            name,
            query: s.query,
            filterMode: s.filterMode,
            filterTagId: s.filterTagId,
            activeCollectionId: s.activeCollectionId,
          }
          return {
            savedFilters: [
              ...s.savedFilters.filter((item) => item.name !== name),
              filter,
            ],
          }
        }),
      applySavedFilter: (name) =>
        set((s) => {
          const filter = s.savedFilters.find((item) => item.name === name)
          if (!filter) return {}
          return {
            query: filter.query,
            filterMode: filter.filterMode,
            filterTagId: filter.filterTagId,
            activeCollectionId: filter.activeCollectionId,
            selectedId: null,
            selectedIds: [],
            selectionAnchorId: null,
          }
        }),
      deleteSavedFilter: (name) =>
        set((s) => ({ savedFilters: s.savedFilters.filter((item) => item.name !== name) })),
      setSelectedIds: (selectedIds) => set({
        selectedIds,
        selectedId: selectedIds[selectedIds.length - 1] ?? null,
        selectionAnchorId: selectedIds[0] ?? null,
        editingNotes: false,
      }),
      selectAllPapers: (paperIds) => set({
        selectedIds: paperIds,
        selectedId: paperIds[paperIds.length - 1] ?? null,
        selectionAnchorId: paperIds[0] ?? null,
        editingNotes: false,
      }),

      navigate: (dir) => {
        const s = get()
        const filtered = filterPapers(s.papers, s)
        const ids = filtered.map((p) => p.id)
        const idx = ids.indexOf(s.selectedId)
        const next =
          idx === -1 ? ids[0] : ids[Math.max(0, Math.min(ids.length - 1, idx + dir))]
        if (next !== undefined) set({ selectedId: next, selectedIds: [next], selectionAnchorId: next, editingNotes: false })
      },

      // ── Modals ────────────────────────────────────────────────────
      openAdd: () => set({ addOpen: true }),
      closeAdd: () => set({ addOpen: false }),
      openTags: (selection) => set({ tagsModalPaper: selection }),
      closeTags: () => set({ tagsModalPaper: null }),
      openImport: () => set({ importOpen: true }),
      closeImport: () => set({ importOpen: false }),
      openSimilar: (paper) => set({ similarPaper: paper }),
      closeSimilar: () => set({ similarPaper: null }),
      openGraph: (graphView) => set({ graphView }),
      closeGraph: () => set({ graphView: null }),
      openRefreshLog: (refreshLog) => set({ refreshLog }),
      closeRefreshLog: () => set({ refreshLog: null }),
      openHelp: () => set({ helpOpen: true }),
      closeHelp: () => set({ helpOpen: false }),
      closeAllModals: () =>
        set({ addOpen: false, tagsModalPaper: null, importOpen: false, similarPaper: null, graphView: null, refreshLog: null, helpOpen: false }),

      // ── Toast ─────────────────────────────────────────────────────
      showToast: (text, isError = false) => {
        set({ toastMsg: { text, isError } })
        setTimeout(() => set({ toastMsg: null }), 2500)
      },

      // ── Notes ─────────────────────────────────────────────────────
      startEditNotes: () => set({ editingNotes: true }),
      stopEditNotes: () => set({ editingNotes: false }),

      // ── API: papers ───────────────────────────────────────────────
      loadPapers: async () => {
        const { query, activeCollectionId } = get()
        const papers = await api.getPapers(query, activeCollectionId)
        set((s) => {
          const nextSelectedIds = s.selectedIds.filter((id) => papers.some((p) => p.id === id))
          const nextSelectedId = nextSelectedIds.includes(s.selectedId) ? s.selectedId : (nextSelectedIds[nextSelectedIds.length - 1] ?? null)
          return {
            papers,
            selectedId: nextSelectedId,
            selectedIds: nextSelectedIds,
            selectionAnchorId: nextSelectedId,
          }
        })
      },

      addPaper: async (url) => {
        const { paper, created } = await api.addPaper(url)
        set((s) => {
          const exists = s.papers.some((p) => p.id === paper.id)
          const nextPapers = exists ? s.papers.map((p) => (p.id === paper.id ? paper : p)) : [paper, ...s.papers]
          return {
            papers: nextPapers,
            selectedId: paper.id,
            selectedIds: [paper.id],
            selectionAnchorId: paper.id,
          }
        })
        return { paper, created }
      },

      refreshPaperMetadata: async (id = null) => {
        const result = await api.refreshPaperMetadata(id)
        await get().loadPapers()
        return result
      },

      updatePaper: async (id, data) => {
        const updated = await api.updatePaper(id, data)
        set((s) => ({ papers: s.papers.map((p) => (p.id === id ? updated : p)) }))
        // Sync tagsModalPaper if open for this paper
        if (get().tagsModalPaper?.mode === 'single' && get().tagsModalPaper?.paperId === id) {
          set({ tagsModalPaper: { mode: 'single', paperId: id } })
        }
        return updated
      },

      batchUpdateRead: async (paperIds, read) => {
        await Promise.all(paperIds.map((paperId) => api.updatePaper(paperId, { read })))
        await get().loadPapers()
      },

      batchAddTags: async (paperIds, tagIds) => {
        const papersById = Object.fromEntries(get().papers.map((paper) => [paper.id, paper]))
        await Promise.all(paperIds.map((paperId) => {
          const paper = papersById[paperId]
          const merged = Array.from(new Set([...(paper?.tags.map((tag) => tag.id) ?? []), ...tagIds]))
          return api.updatePaper(paperId, { tag_ids: merged })
        }))
        await get().loadPapers()
      },

      deletePaper: async (id) => {
        await api.deletePaper(id)
        set((s) => ({
          papers: s.papers.filter((p) => p.id !== id),
          selectedId: s.selectedId === id ? null : s.selectedId,
          selectedIds: s.selectedIds.filter((pid) => pid !== id),
          selectionAnchorId: s.selectionAnchorId === id ? null : s.selectionAnchorId,
        }))
      },

      batchDeletePapers: async (paperIds) => {
        await Promise.all(paperIds.map((paperId) => api.deletePaper(paperId)))
        set((s) => ({
          papers: s.papers.filter((paper) => !paperIds.includes(paper.id)),
          selectedId: null,
          selectedIds: [],
          selectionAnchorId: null,
        }))
      },

      addToCollection: async (paperId, colId) => {
        const updated = await api.addToCollection(paperId, colId)
        set((s) => ({ papers: s.papers.map((p) => (p.id === paperId ? updated : p)) }))
        return updated
      },

      removeFromCollection: async (paperId, colId) => {
        const updated = await api.removeFromCollection(paperId, colId)
        set((s) => ({ papers: s.papers.map((p) => (p.id === paperId ? updated : p)) }))
        return updated
      },

      batchSetCollection: async (paperIds, colId, shouldAdd) => {
        await Promise.all(
          paperIds.map((paperId) => (
            shouldAdd ? api.addToCollection(paperId, colId) : api.removeFromCollection(paperId, colId)
          ))
        )
        await get().loadPapers()
      },

      batchMoveToCollection: async (paperIds, targetColId) => {
        const papersById = Object.fromEntries(get().papers.map((paper) => [paper.id, paper]))
        await Promise.all(
          paperIds.map(async (paperId) => {
            const paper = papersById[paperId]
            const currentIds = (paper?.collections || []).map((col) => col.id)
            await Promise.all(currentIds.filter((id) => id !== targetColId).map((colId) => api.removeFromCollection(paperId, colId)))
            if (!currentIds.includes(targetColId)) {
              await api.addToCollection(paperId, targetColId)
            }
          })
        )
        await get().loadPapers()
      },

      // ── API: tags ─────────────────────────────────────────────────
      loadTags: async () => set({ tags: await api.getTags() }),

      createTag: async (name, color) => {
        const tag = await api.createTag(name, color)
        set((s) => ({ tags: [...s.tags.filter((t) => t.id !== tag.id), tag] }))
        return tag
      },

      // ── API: collections ──────────────────────────────────────────
      loadCollections: async () => set({ collections: await api.getCollections() }),

      createCollection: async (name, color, parentId = null) => {
        const col = await api.createCollection(name, color, parentId)
        set((s) => ({ collections: [...s.collections, col] }))
        return col
      },

      updateCollection: async (id, data) => {
        const col = await api.updateCollection(id, data)
        set((s) => ({ collections: s.collections.map((c) => (c.id === id ? col : c)) }))
        return col
      },

      deleteCollection: async (id) => {
        await api.deleteCollection(id)
        set((s) => ({
          collections: s.collections.filter((c) => c.id !== id),
          activeCollectionId: s.activeCollectionId === id ? null : s.activeCollectionId,
        }))
      },
    }),
    {
      name: 'pr_view',
      partialize: (s) => ({
        viewMode: s.viewMode,
        visibleCols: s.visibleCols,
        columnWidths: s.columnWidths,
        sortCol: s.sortCol,
        sortDir: s.sortDir,
        sidebarWidth: s.sidebarWidth,
        listPanelWidth: s.listPanelWidth,
        savedFilters: s.savedFilters,
      }),
    }
  )
)

export default useStore
