import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import * as api from './api'
import { COLUMN_DEFS, DEFAULT_COLUMN_WIDTHS, DEFAULT_VISIBLE_COLS } from './constants'

const _inflight = new Map()
let _toastTimer = null
let _toastSeq = 0

function dedupedRequest(key, fn) {
  if (_inflight.has(key)) return _inflight.get(key)
  const promise = fn().finally(() => _inflight.delete(key))
  _inflight.set(key, promise)
  return promise
}

function replacePaper(items, updated) {
  return items.map((paper) => (
    paper.id === updated.id
      ? {
        ...paper,
        ...updated,
        survey_topics: updated.survey_topics ?? paper.survey_topics ?? [],
        survey_topic_ids: updated.survey_topic_ids ?? paper.survey_topic_ids ?? [],
        note_annotations: updated.note_annotations ?? paper.note_annotations ?? [],
        topic_matches: updated.topic_matches ?? paper.topic_matches ?? [],
      }
      : paper
  ))
}

function jobAffectsPapers(job) {
  return ['add_paper', 'citation_refresh', 'embedding_sync'].includes(job.job_type)
}

function jobStateSignature(job) {
  return `${job.id}:${job.status}:${job.updated_at}`
}

function normalizeCollectionId(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

// Helper: filter papers based on current filter state
export function filterPapers(papers, {
  filterMode, filterTagId, filterSurveyTopicId, activeCollectionId,
  filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin,
} = {}) {
  return papers.filter((p) => {
    if (filterMode === 'read' && !p.read) return false
    if (filterMode === 'unread' && p.read) return false
    if (filterTagId != null && !p.tags.some((t) => t.id === filterTagId)) return false
    if (filterSurveyTopicId != null && !(p.survey_topic_ids?.includes(filterSurveyTopicId) || p.topic_matches?.some((match) => match.topic?.id === filterSurveyTopicId))) return false
    if (activeCollectionId != null && !p.collections?.some((c) => c.id === activeCollectionId)) return false
    if (filterYearMin != null || filterYearMax != null) {
      const year = p.published_date ? parseInt(p.published_date.slice(0, 4), 10) : null
      if (year == null) return false
      if (filterYearMin != null && year < filterYearMin) return false
      if (filterYearMax != null && year > filterYearMax) return false
    }
    if (filterCitationMin != null && (p.citation_count ?? 0) < filterCitationMin) return false
    if (filterCitationMax != null && (p.citation_count ?? 0) > filterCitationMax) return false
    if (filterSimilarityMin != null && p.normalized_similarity != null && p.normalized_similarity < filterSimilarityMin) return false
    return true
  })
}

const useStore = create(
  persist(
    (set, get) => ({
      // ── Persisted view prefs ──────────────────────────────────────
      workspaceMode: 'papers',
      viewMode: 'list',
      paperViewBeforeGraph: 'list',
      visibleCols: DEFAULT_VISIBLE_COLS,
      columnWidths: DEFAULT_COLUMN_WIDTHS,
      sortCol: 'added',
      sortDir: 'desc',
      sidebarWidth: 220,
      listPanelWidth: 360,
      savedFilters: [],
      // tagSlots: { "1": tagId|null, ..., "9": tagId|null } — null means fallback to array index
      tagSlots: {},
      // recentOpens: last 20 paper opens (pdf or abstract), most recent first
      recentOpens: [],
      // graphXAxis: what drives the graph X axis
      graphXAxis: 'time',  // 'time' | 'embedding'
      graphYAxis: 'embedding', // 'embedding' | 'manual'
      lastRelationTypeId: null,
      graphViewStates: {},
      graphLinkFilters: {},

      // ── Runtime data ──────────────────────────────────────────────
      papers: [],
      tags: [],
      collections: [],
      surveyTopics: [],
      relationTypes: [],
      selectedId: null,
      selectedIds: [],
      selectionAnchorId: null,
      activeCollectionId: null,
      filterMode: 'all',
      filterTagId: null,
      filterSurveyTopicId: null,
      query: '',
      filterYearMin: null,
      filterYearMax: null,
      filterCitationMin: null,
      filterCitationMax: null,
      filterSimilarityMin: null,

      // ── Similar view ────────────────────────────────────────────────
      similarView: null,  // null | { referencePaper, originalPapers, originalViewMode, originalSortCol, originalSortDir, originalVisibleCols }

      // ── Modal states ──────────────────────────────────────────────
      addOpen: false,
      tagsModalPaper: null,
      importOpen: false,
      relatedTypePicker: null,
      graphView: { mode: 'scope', title: 'Current View', collectionId: null, selectedPaperId: null, paperId: null },
      clusterView: null,
      jobsOpen: false,
      selectedJobId: null,
      jobs: [],
      jobsSignature: '',
      pendingAddJump: null,
      lastSubmittedPaperId: null,
      helpOpen: false,
      tagOverlayOpen: false,
      settingsOpen: false,
      settingsSection: 'shortcuts',
      notesModalPaperId: null,
      hasHydrated: false,

      // ── Toast ─────────────────────────────────────────────────────
      toastMsg: null,

      // ── Notes editing ─────────────────────────────────────────────
      editingNotes: false,

      // ── View actions ──────────────────────────────────────────────
      setWorkspaceMode: (workspaceMode) => set({ workspaceMode }),
      setHasHydrated: (hasHydrated) => set({ hasHydrated }),
      setViewMode: (viewMode) =>
        set((s) => ({
          viewMode,
          paperViewBeforeGraph: s.workspaceMode === 'papers' ? viewMode : s.paperViewBeforeGraph,
        })),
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
          const cur = s.visibleCols
          const newVisible = cur.includes(colId)
            ? cur.filter((c) => c !== colId)
            : [...cur, colId]
          return { visibleCols: newVisible }
        }),
      reorderVisibleCols: (sourceColId, targetColId) =>
        set((s) => {
          if (sourceColId === targetColId) return {}
          const current = s.visibleCols.filter((id) => COLUMN_DEFS.some((col) => col.id === id))
          const sourceIndex = current.indexOf(sourceColId)
          const targetIndex = current.indexOf(targetColId)
          if (sourceIndex === -1 || targetIndex === -1) return {}

          const next = [...current]
          const [moved] = next.splice(sourceIndex, 1)
          next.splice(targetIndex, 0, moved)
          return { visibleCols: next }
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
      setActiveCollection: (id) => set({ activeCollectionId: id, filterSurveyTopicId: null, selectedId: null, selectedIds: [], selectionAnchorId: null }),
      setGraphXAxis: (graphXAxis) => set({ graphXAxis }),
      setGraphYAxis: (graphYAxis) => set({ graphYAxis }),
      rememberGraphViewState: (graphKey, nextState) =>
        set((s) => {
          const key = String(graphKey)
          const prevState = s.graphViewStates[key] ?? null
          const mergedState = {
            selectedId: nextState.selectedId ?? null,
            zoom: nextState.zoom ?? 1,
            pan: nextState.pan ?? { x: 0, y: 0 },
            graphXAxis: nextState.graphXAxis ?? s.graphXAxis,
            graphYAxis: nextState.graphYAxis ?? s.graphYAxis,
          }
          if (JSON.stringify(prevState) === JSON.stringify(mergedState)) return {}
          return {
            graphViewStates: {
              ...s.graphViewStates,
              [key]: mergedState,
            },
          }
        }),
      setGraphLinkFilter: (filterId, enabled) =>
        set((s) => ({
          graphLinkFilters: {
            ...s.graphLinkFilters,
            [filterId]: enabled,
          },
        })),
      setFilterMode: (filterMode) => set({ filterMode }),
      setFilterTagId: (filterTagId) => set({ filterTagId }),
      setFilterSurveyTopicId: (filterSurveyTopicId) => set({ filterSurveyTopicId, selectedId: null, selectedIds: [], selectionAnchorId: null }),
      setQuery: (query) => set({ query }),
      setFilterYear: (min, max) => set({ filterYearMin: min, filterYearMax: max }),
      setFilterCitationMin: (v) => set({ filterCitationMin: v }),
      setFilterCitationMax: (v) => set({ filterCitationMax: v }),
      setFilterSimilarityMin: (v) => set({ filterSimilarityMin: v }),
      clearAdvancedFilters: () => set({ filterYearMin: null, filterYearMax: null, filterCitationMin: null, filterCitationMax: null, filterSimilarityMin: null }),
      saveCurrentFilter: (name) =>
        set((s) => {
          const filter = {
            name,
            query: s.query,
            filterMode: s.filterMode,
            filterTagId: s.filterTagId,
            filterSurveyTopicId: s.filterSurveyTopicId,
            activeCollectionId: s.activeCollectionId,
            filterYearMin: s.filterYearMin,
            filterYearMax: s.filterYearMax,
            filterCitationMin: s.filterCitationMin,
            filterCitationMax: s.filterCitationMax,
          }
          return { savedFilters: [...s.savedFilters.filter((item) => item.name !== name), filter] }
        }),
      applySavedFilter: (name) =>
        set((s) => {
          const filter = s.savedFilters.find((item) => item.name === name)
          if (!filter) return {}
          return {
            query: filter.query,
            filterMode: filter.filterMode,
            filterTagId: filter.filterTagId,
            filterSurveyTopicId: filter.filterSurveyTopicId ?? null,
            activeCollectionId: filter.activeCollectionId,
            filterYearMin: filter.filterYearMin ?? null,
            filterYearMax: filter.filterYearMax ?? null,
            filterCitationMin: filter.filterCitationMin ?? null,
            filterCitationMax: filter.filterCitationMax ?? null,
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
      openSimilarView: async (paper) => {
        const s = get()
        set({
          similarView: {
            mode: 'similar',
            referencePaper: paper,
            originalPapers: s.papers,
            originalViewMode: s.viewMode,
            originalSortCol: s.sortCol,
            originalSortDir: s.sortDir,
            originalVisibleCols: s.visibleCols,
            originalSelectedId: s.selectedId,
            originalSelectedIds: s.selectedIds,
            isLoading: true,
            error: null,
          },
          papers: [],
          viewMode: 'table',
          sortCol: 'raw_similarity',
          sortDir: 'desc',
          visibleCols: ['index', 'raw_similarity', 'normalized_similarity', 'title', 'authors', 'date', 'citations', 'tags'],
          selectedId: null,
          selectedIds: [],
          selectionAnchorId: null,
        })
        try {
          const results = await dedupedRequest(`similar:${paper.id}`, () => api.getSimilar(paper.id))
          set((state) => {
            if (!state.similarView || state.similarView.referencePaper.id !== paper.id || state.similarView.mode !== 'similar') return {}
            return {
              papers: results.items ?? [],
              similarView: { ...state.similarView, isLoading: false, error: null, pendingEmbeddings: results.pending_embeddings ?? 0 },
            }
          })
        } catch (error) {
          set((state) => {
            if (!state.similarView || state.similarView.referencePaper.id !== paper.id || state.similarView.mode !== 'similar') return {}
            return {
              papers: [],
              similarView: { ...state.similarView, isLoading: false, error: error.message },
            }
          })
        }
      },
      closeSimilarView: () => {
        const s = get()
        if (!s.similarView) return
        set({
          papers: s.similarView.originalPapers,
          viewMode: s.similarView.originalViewMode,
          sortCol: s.similarView.originalSortCol,
          sortDir: s.similarView.originalSortDir,
          visibleCols: s.similarView.originalVisibleCols,
          similarView: null,
          selectedId: s.similarView.originalSelectedId,
          selectedIds: s.similarView.originalSelectedIds,
          selectionAnchorId: s.similarView.originalSelectedIds[0] ?? s.similarView.originalSelectedId,
        })
      },
      openRelatedTypePicker: (paper) => set({ relatedTypePicker: { paper } }),
      closeRelatedTypePicker: () => set({ relatedTypePicker: null }),
      openRelatedPicker: async (paper, relationType) => {
        const s = get()
        const existingIds = new Set(
          (s.papers.find((candidate) => candidate.id === paper.id)?.related_groups ?? [])
            .flatMap((group) => group.relations)
            .filter((relation) => relation.paper?.id != null)
            .map((relation) => relation.paper.id)
        )
        set({
          relatedTypePicker: null,
          lastRelationTypeId: relationType.id,
          similarView: {
            mode: 'add_related',
            referencePaper: paper,
            relationType,
            originalPapers: s.papers,
            originalViewMode: s.viewMode,
            originalSortCol: s.sortCol,
            originalSortDir: s.sortDir,
            originalVisibleCols: s.visibleCols,
            originalSelectedId: s.selectedId,
            originalSelectedIds: s.selectedIds,
            isLoading: true,
            error: null,
          },
          papers: [],
          viewMode: 'table',
          sortCol: 'raw_similarity',
          sortDir: 'desc',
          visibleCols: ['index', 'raw_similarity', 'normalized_similarity', 'title', 'authors', 'date', 'citations', 'tags'],
          selectedId: null,
          selectedIds: [],
          selectionAnchorId: null,
        })
        try {
          const results = await dedupedRequest(`related:${paper.id}`, () => api.getSimilar(paper.id))
          set((state) => {
            if (
              !state.similarView ||
              state.similarView.referencePaper.id !== paper.id ||
              state.similarView.mode !== 'add_related' ||
              state.similarView.relationType.id !== relationType.id
            ) return {}
            return {
              papers: (results.items ?? []).map((item) => ({
                ...item,
                relation_exists: existingIds.has(item.id),
              })),
              similarView: { ...state.similarView, isLoading: false, error: null, pendingEmbeddings: results.pending_embeddings ?? 0 },
            }
          })
        } catch (error) {
          set((state) => {
            if (
              !state.similarView ||
              state.similarView.referencePaper.id !== paper.id ||
              state.similarView.mode !== 'add_related' ||
              state.similarView.relationType.id !== relationType.id
            ) return {}
            return {
              papers: [],
              similarView: { ...state.similarView, isLoading: false, error: error.message },
            }
          })
        }
      },
      openGraph: (graphView) =>
        set((s) => ({
          workspaceMode: 'graph',
          paperViewBeforeGraph: s.workspaceMode === 'papers' ? s.viewMode : s.paperViewBeforeGraph,
          graphView: {
            mode: graphView.mode ?? 'scope',
            title: graphView.title ?? 'Current View',
            paperId: graphView.paperId ?? graphView.paper?.id ?? null,
            selectedPaperId: graphView.selectedPaperId ?? graphView.paperId ?? graphView.paper?.id ?? null,
            collectionId: graphView.collectionId ?? s.activeCollectionId ?? null,
          },
        })),
      closeGraph: () =>
        set((s) => ({
          workspaceMode: 'papers',
          viewMode: s.paperViewBeforeGraph ?? s.viewMode,
        })),
      jumpToPaper: async (paperId, options = {}) => {
        if (paperId == null) return null

        const s = get()
        const cachedPaper = s.papers.find((paper) => paper.id === paperId)
          ?? s.similarView?.originalPapers.find((paper) => paper.id === paperId)
          ?? null
        const targetPaper = cachedPaper ?? await api.getPaper(paperId)
        if (!targetPaper) return null

        const preferredCollectionId = normalizeCollectionId(options.preferredCollectionId ?? options.collectionId)
        const paperCollectionIds = targetPaper.collections?.map((collection) => collection.id) ?? []
        const currentCollectionId = normalizeCollectionId(s.activeCollectionId)

        let nextCollectionId = null
        if (preferredCollectionId != null && paperCollectionIds.includes(preferredCollectionId)) {
          nextCollectionId = preferredCollectionId
        } else if (currentCollectionId != null && paperCollectionIds.includes(currentCollectionId)) {
          nextCollectionId = currentCollectionId
        } else {
          nextCollectionId = paperCollectionIds[0] ?? null
        }

        const response = await api.getPapers('', nextCollectionId)
        const nextPapers = response.papers ?? []
        const targetExists = nextPapers.some((paper) => paper.id === paperId)
        if (!targetExists) return null

        set((state) => ({
          workspaceMode: 'papers',
          viewMode: state.workspaceMode === 'graph' ? (state.paperViewBeforeGraph ?? state.viewMode) : state.viewMode,
          papers: nextPapers,
          similarView: null,
          query: '',
          activeCollectionId: nextCollectionId,
          filterMode: 'all',
          filterTagId: null,
          filterYearMin: null,
          filterYearMax: null,
          filterCitationMin: null,
          filterCitationMax: null,
          filterSimilarityMin: null,
          selectedId: paperId,
          selectedIds: [paperId],
          selectionAnchorId: paperId,
          editingNotes: false,
          lastSubmittedPaperId: paperId,
        }))
        return targetPaper
      },
      openJobs: (selectedJobId = null) => set({ settingsOpen: true, settingsSection: 'jobs', selectedJobId, jobsOpen: false }),
      closeJobs: () => set({ jobsOpen: false, settingsOpen: false }),
      selectJob: (selectedJobId) => set({ selectedJobId }),
      openHelp: () => set({ helpOpen: true }),
      closeHelp: () => set({ helpOpen: false }),
      openCluster: (clusterView) => set({ clusterView }),
      closeCluster: () => set({ clusterView: null }),
      openTagOverlay: () => set({ tagOverlayOpen: true }),
      closeTagOverlay: () => set({ tagOverlayOpen: false }),
      openSettings: (settingsSection = 'shortcuts') => set({ settingsOpen: true, settingsSection }),
      closeSettings: () => set({ settingsOpen: false }),
      setSettingsSection: (settingsSection) => set({ settingsSection }),
      openNotesModal: (paperId) => set({ notesModalPaperId: paperId }),
      closeNotesModal: () => set({ notesModalPaperId: null }),
      setTagSlot: (digit, tagId) => set((s) => ({ tagSlots: { ...s.tagSlots, [String(digit)]: tagId ?? null } })),
      closeAllModals: () =>
        set({ addOpen: false, tagsModalPaper: null, importOpen: false, relatedTypePicker: null, clusterView: null, jobsOpen: false, helpOpen: false, tagOverlayOpen: false, settingsOpen: false, notesModalPaperId: null }),

      // ── Recent opens ──────────────────────────────────────────────
      recordOpen: (paper, type) => {
        if (!paper) return
        const url = type === 'pdf' ? paper.pdf_url : paper.url
        if (!url) return
        const entry = { paperId: paper.id, title: paper.title, url, type, openedAt: new Date().toISOString() }
        set((s) => ({
          recentOpens: [entry, ...s.recentOpens.filter((e) => !(e.paperId === paper.id && e.type === type))].slice(0, 20),
        }))
      },

      // ── Toast ─────────────────────────────────────────────────────
      showToast: (text, isError = false, options = {}) => {
        const duration = options.duration ?? 2500
        const toastId = ++_toastSeq
        if (_toastTimer) {
          window.clearTimeout(_toastTimer)
          _toastTimer = null
        }
        set({ toastMsg: { id: toastId, text, isError } })
        if (duration == null) return
        _toastTimer = window.setTimeout(() => {
          set((state) => (state.toastMsg?.id === toastId ? { toastMsg: null } : {}))
          _toastTimer = null
        }, duration)
      },
      hideToast: () => {
        if (_toastTimer) {
          window.clearTimeout(_toastTimer)
          _toastTimer = null
        }
        set({ toastMsg: null })
      },

      // ── Notes ─────────────────────────────────────────────────────
      startEditNotes: () => set({ editingNotes: true }),
      stopEditNotes: () => set({ editingNotes: false }),

      // ── API: papers ───────────────────────────────────────────────
      loadPapers: async () => {
        if (get().similarView) return  // Don't reload while in similar view
        const { query, activeCollectionId, filterSurveyTopicId } = get()
        const topicId = activeCollectionId != null ? filterSurveyTopicId : null
        const res = await api.getPapers(query, activeCollectionId, topicId)
        const papers = res.papers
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

      loadJobs: async () => {
        const res = await api.getJobs()
        const jobs = res.jobs ?? []
        const nextSignature = jobs.map(jobStateSignature).join('|')
        const prevJobs = get().jobs
        const changedRelevantJob = jobs.some((job) => {
          const prev = prevJobs.find((item) => item.id === job.id)
          return jobAffectsPapers(job)
            && ['completed', 'failed'].includes(job.status)
            && (!prev || prev.status !== job.status)
        })
        const pendingAddJump = get().pendingAddJump
        const pendingJob = pendingAddJump ? jobs.find((job) => job.id === pendingAddJump.jobId) ?? null : null
        set((s) => ({
          jobs,
          jobsSignature: nextSignature,
          selectedJobId: s.selectedJobId ?? jobs[0]?.id ?? null,
        }))
        if (pendingJob?.status === 'completed' && pendingJob.result?.paper_id != null) {
          set({
            pendingAddJump: null,
            lastSubmittedPaperId: pendingJob.result.paper_id,
            jobsOpen: false,
          })
          const paper = await get().jumpToPaper(pendingJob.result.paper_id, {
            preferredCollectionId: pendingAddJump?.collectionId,
          })
          if (paper) {
            get().showToast(pendingJob.result?.created ? 'Paper added and selected.' : 'Existing paper selected.')
          }
          return
        }
        if (pendingJob?.status === 'failed') {
          set({ pendingAddJump: null })
          get().showToast('Add paper failed. Check Settings > Jobs for details.', true)
          return
        }
        if (changedRelevantJob) {
          await get().loadPapers()
        }
      },

      addPaper: async ({ url = '', doi = '', collectionId = null } = {}) => {
        const result = await api.addPaper({ url, doi, collectionId })
        set({
          pendingAddJump: result.job?.id != null
            ? { jobId: result.job.id, collectionId: normalizeCollectionId(collectionId) }
            : null,
        })
        await get().loadJobs()
        return result
      },

      refreshPaperMetadata: async (id = null) => {
        const result = await api.refreshPaperMetadata(id)
        await get().loadJobs()
        return result
      },

      retryJob: async (id, force = false) => {
        const job = await api.retryJob(id, force)
        await get().loadJobs()
        return job
      },

      updatePaper: async (id, data) => {
        const updated = await api.updatePaper(id, data)
        set((s) => ({
          papers: replacePaper(s.papers, updated),
          similarView: s.similarView ? { ...s.similarView, originalPapers: replacePaper(s.similarView.originalPapers, updated) } : null,
        }))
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

      batchRemoveTag: async (paperIds, tagId) => {
        const papersById = Object.fromEntries(get().papers.map((paper) => [paper.id, paper]))
        await Promise.all(paperIds.map((paperId) => {
          const paper = papersById[paperId]
          const remaining = (paper?.tags.map((tag) => tag.id) ?? []).filter((id) => id !== tagId)
          return api.updatePaper(paperId, { tag_ids: remaining })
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
        set((s) => ({
          papers: replacePaper(s.papers, updated),
          similarView: s.similarView ? { ...s.similarView, originalPapers: replacePaper(s.similarView.originalPapers, updated) } : null,
        }))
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
      loadTags: async () => {
        const tags = await api.getTags()
        set((s) => ({
          tags,
          filterTagId: s.filterTagId == null || tags.some((tag) => tag.id === s.filterTagId) ? s.filterTagId : null,
        }))
      },

      createTag: async (name, color) => {
        const tag = await api.createTag(name, color)
        set((s) => ({ tags: [...s.tags.filter((t) => t.id !== tag.id), tag] }))
        return tag
      },

      updateTag: async (id, data) => {
        const tag = await api.updateTag(id, data)
        set((s) => ({ tags: s.tags.map((t) => (t.id === tag.id ? tag : t)) }))
        return tag
      },

      deleteTag: async (id) => {
        await api.deleteTag(id)
        set((s) => ({
          tags: s.tags.filter((t) => t.id !== id),
          // clear this tag from any slot assignments
          tagSlots: Object.fromEntries(
            Object.entries(s.tagSlots).map(([k, v]) => [k, v === id ? null : v])
          ),
        }))
      },

      // ── API: collections ──────────────────────────────────────────
      loadCollections: async () => {
        const collections = await api.getCollections()
        set((s) => ({
          collections,
          activeCollectionId: s.activeCollectionId == null || collections.some((collection) => collection.id === s.activeCollectionId)
            ? s.activeCollectionId
            : null,
          filterSurveyTopicId: s.activeCollectionId == null || collections.some((collection) => collection.id === s.activeCollectionId)
            ? s.filterSurveyTopicId
            : null,
        }))
      },

      loadSurveyTopics: async (collectionId = null) => {
        const targetId = normalizeCollectionId(collectionId ?? get().activeCollectionId)
        if (targetId == null) {
          set({ surveyTopics: [], filterSurveyTopicId: null })
          return []
        }
        const topics = await api.getCollectionTopics(targetId)
        set((s) => ({
          surveyTopics: topics,
          filterSurveyTopicId: s.filterSurveyTopicId == null || topics.some((topic) => topic.id === s.filterSurveyTopicId)
            ? s.filterSurveyTopicId
            : null,
        }))
        return topics
      },

      // ── API: relation types / relations ───────────────────────────
      loadRelationTypes: async () => set({ relationTypes: await api.getRelationTypes() }),

      createRelationType: async (name, color = null) => {
        const relationType = await api.createRelationType(name, color)
        set((s) => ({
          relationTypes: [...s.relationTypes.filter((item) => item.id !== relationType.id), relationType]
            .sort((a, b) => a.name.localeCompare(b.name)),
        }))
        return relationType
      },

      updateRelationType: async (id, data) => {
        const rt = await api.updateRelationType(id, data)
        set((s) => ({
          relationTypes: s.relationTypes.map((item) => (item.id === rt.id ? rt : item))
            .sort((a, b) => a.name.localeCompare(b.name)),
        }))
        return rt
      },

      deleteRelationType: async (id) => {
        await api.deleteRelationType(id)
        set((s) => ({ relationTypes: s.relationTypes.filter((item) => item.id !== id) }))
      },

      addPaperRelation: async (paperId, relationTypeId, targetPaperId) => {
        const result = await api.createPaperRelation(paperId, { relation_type_id: relationTypeId, target_paper_id: targetPaperId })
        const updated = result.paper
        set((s) => ({
          lastRelationTypeId: relationTypeId,
          papers: s.similarView?.mode === 'add_related'
            ? s.papers.map((paper) => (paper.id === targetPaperId ? { ...paper, relation_exists: true } : paper))
            : replacePaper(s.papers, updated),
          similarView: s.similarView ? { ...s.similarView, originalPapers: replacePaper(s.similarView.originalPapers, updated) } : null,
        }))
        return result
      },

      updatePaperRelation: async (paperId, relationId, data) => {
        const updated = await api.updatePaperRelation(paperId, relationId, data)
        set((s) => ({
          papers: replacePaper(s.papers, updated),
          similarView: s.similarView ? { ...s.similarView, originalPapers: replacePaper(s.similarView.originalPapers, updated) } : null,
        }))
        return updated
      },

      removePaperRelation: async (paperId, relationId) => {
        const updated = await api.deletePaperRelation(paperId, relationId)
        set((s) => ({
          papers: replacePaper(s.papers, updated),
          similarView: s.similarView ? { ...s.similarView, originalPapers: replacePaper(s.similarView.originalPapers, updated) } : null,
        }))
        return updated
      },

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
          surveyTopics: s.activeCollectionId === id ? [] : s.surveyTopics,
          filterSurveyTopicId: s.activeCollectionId === id ? null : s.filterSurveyTopicId,
        }))
      },

      createSurveyTopic: async (data) => {
        const collectionId = normalizeCollectionId(data.collectionId ?? get().activeCollectionId)
        if (collectionId == null) throw new Error('Select a collection before creating survey topics')
        const topic = await api.createCollectionTopic(collectionId, {
          name: data.name,
          color: data.color,
          description: data.description ?? '',
          parent_id: data.parent_id ?? null,
          sort_order: data.sort_order ?? null,
        })
        set((s) => ({
          surveyTopics: [...s.surveyTopics.filter((item) => item.id !== topic.id), topic]
            .sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name)),
        }))
        return topic
      },

      updateSurveyTopic: async (topicId, data) => {
        const collectionId = normalizeCollectionId(data.collectionId ?? get().activeCollectionId)
        if (collectionId == null) throw new Error('Select a collection before updating survey topics')
        const topic = await api.updateCollectionTopic(collectionId, topicId, data)
        set((s) => ({
          surveyTopics: s.surveyTopics.map((item) => (item.id === topic.id ? topic : item))
            .sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name)),
        }))
        return topic
      },

      deleteSurveyTopic: async (topicId) => {
        const collectionId = normalizeCollectionId(get().activeCollectionId)
        if (collectionId == null) throw new Error('Select a collection before deleting survey topics')
        await api.deleteCollectionTopic(collectionId, topicId)
        set((s) => ({
          surveyTopics: s.surveyTopics.filter((item) => item.id !== topicId),
          filterSurveyTopicId: s.filterSurveyTopicId === topicId ? null : s.filterSurveyTopicId,
          papers: s.papers.map((paper) => ({
            ...paper,
            survey_topics: paper.survey_topics?.filter((topic) => topic.id !== topicId) ?? [],
            survey_topic_ids: paper.survey_topic_ids?.filter((id) => id !== topicId) ?? [],
            topic_matches: paper.topic_matches?.filter((match) => match.topic?.id !== topicId) ?? [],
          })),
        }))
      },

      replaceNoteTopicAnnotations: async (paperId, collectionId, annotations) => {
        const updatedAnnotations = await api.replaceNoteTopicAnnotations(paperId, collectionId, annotations)
        const topicsById = Object.fromEntries(
          updatedAnnotations
            .filter((annotation) => annotation.topic)
            .map((annotation) => [annotation.topic.id, annotation.topic])
        )
        const surveyTopics = Object.values(topicsById)
        const filterTopicId = get().filterSurveyTopicId
        const topicMatches = filterTopicId == null
          ? []
          : updatedAnnotations
            .filter((annotation) => annotation.topic_id === filterTopicId)
            .map((annotation) => ({
              id: annotation.id,
              block_id: annotation.block_id,
              excerpt: annotation.excerpt,
              topic: annotation.topic,
            }))
        set((s) => ({
          papers: s.papers.map((paper) => (
            paper.id === paperId
              ? {
                ...paper,
                survey_topics: surveyTopics,
                survey_topic_ids: surveyTopics.map((topic) => topic.id),
                note_annotations: updatedAnnotations,
                topic_matches: topicMatches,
              }
              : paper
          )),
          similarView: s.similarView
            ? {
              ...s.similarView,
              originalPapers: s.similarView.originalPapers.map((paper) => (
                paper.id === paperId
                  ? {
                    ...paper,
                    survey_topics: surveyTopics,
                    survey_topic_ids: surveyTopics.map((topic) => topic.id),
                    note_annotations: updatedAnnotations,
                    topic_matches: topicMatches,
                  }
                  : paper
              )),
            }
            : null,
        }))
        return updatedAnnotations
      },

      loadNoteTopicAnnotations: async (paperId, collectionId) => (
        api.getNoteTopicAnnotations(paperId, collectionId)
      ),
    }),
    {
      name: 'pr_view',
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true)
      },
      partialize: (s) => ({
        workspaceMode: s.workspaceMode,
        viewMode: s.viewMode,
        paperViewBeforeGraph: s.paperViewBeforeGraph,
        visibleCols: s.visibleCols,
        columnWidths: s.columnWidths,
        sortCol: s.sortCol,
        sortDir: s.sortDir,
        activeCollectionId: s.activeCollectionId,
        filterMode: s.filterMode,
        filterTagId: s.filterTagId,
        filterSurveyTopicId: s.filterSurveyTopicId,
        query: s.query,
        filterYearMin: s.filterYearMin,
        filterYearMax: s.filterYearMax,
        filterCitationMin: s.filterCitationMin,
        filterCitationMax: s.filterCitationMax,
        filterSimilarityMin: s.filterSimilarityMin,
        sidebarWidth: s.sidebarWidth,
        listPanelWidth: s.listPanelWidth,
        savedFilters: s.savedFilters,
        graphXAxis: s.graphXAxis,
        graphYAxis: s.graphYAxis,
        lastRelationTypeId: s.lastRelationTypeId,
        graphViewStates: s.graphViewStates,
        graphLinkFilters: s.graphLinkFilters,
      }),
    }
  )
)

export default useStore
