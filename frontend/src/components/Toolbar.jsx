import { useState, useRef, useEffect, useMemo } from 'react'
import useStore, { filterPapers } from '../store'
import { COLUMN_DEFS } from '../constants'
import { pickDistinctColor } from '../utils/color'

export default function Toolbar() {
  const {
    query, setQuery, filterMode, setFilterMode,
    filterTagId, setFilterTagId, tags,
    filterSurveyTopicId, setFilterSurveyTopicId, surveyTopics, activeCollectionId, createSurveyTopic, deleteSurveyTopic,
    workspaceMode, setWorkspaceMode, viewMode, setViewMode, visibleCols, toggleCol,
    closeGraph,
    openImport, openGraph, openCluster, openJobs, clearSelection, selectAllPapers,
    savedFilters, saveCurrentFilter, applySavedFilter, deleteSavedFilter,
    papers, selectedIds, refreshPaperMetadata, showToast, similarView,
    filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin,
    setFilterYear, setFilterCitationMin, setFilterCitationMax, setFilterSimilarityMin, clearAdvancedFilters,
  } = useStore()

  const [colPickerOpen, setColPickerOpen] = useState(false)
  const [advOpen, setAdvOpen] = useState(false)
  const pickerRef = useRef(null)

  useEffect(() => {
    const handler = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) setColPickerOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const filtered = useMemo(
    () => filterPapers(papers, { filterMode, filterTagId, filterSurveyTopicId, activeCollectionId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin }),
    [papers, filterMode, filterTagId, filterSurveyTopicId, activeCollectionId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin]
  )

  // Year bounds from current data for placeholder hints
  const yearBounds = useMemo(() => {
    const years = papers.map((p) => p.published_date ? parseInt(p.published_date.slice(0, 4), 10) : null).filter(Boolean)
    return years.length ? { min: Math.min(...years), max: Math.max(...years) } : { min: 2000, max: new Date().getFullYear() }
  }, [papers])

  const advFilterCount = [filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin].filter((v) => v != null).length

  const handleRefreshMetadata = async () => {
    try {
      const result = await refreshPaperMetadata()
      openJobs(result.citation_jobs?.[0]?.id ?? result.embedding_jobs?.[0]?.id ?? null)
      showToast(`Queued ${result.queued} jobs.`)
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleOpenGraph = () => {
    if (!filtered.length) { showToast('No visible papers to graph.', true); return }
    openGraph({ mode: 'scope', title: 'Current View' })
  }

  const handleOpenCluster = () => {
    if (!filtered.length) { showToast('No visible papers to cluster.', true); return }
    openCluster({ paperIds: filtered.map((p) => p.id) })
  }

  const handleSaveFilter = () => {
    const name = window.prompt('Saved filter name?')
    if (!name?.trim()) return
    saveCurrentFilter(name.trim())
    showToast('Saved smart filter.')
  }

  const handleCreateSurveyTopic = async () => {
    if (activeCollectionId == null) {
      showToast('Select a collection before creating survey topics.', true)
      return
    }
    const name = window.prompt('Survey topic name?')
    if (!name?.trim()) return
    try {
      const topic = await createSurveyTopic({
        name: name.trim(),
        color: pickDistinctColor(surveyTopics.map((topic) => topic.color)),
      })
      setFilterSurveyTopicId(topic.id)
      showToast(`Created survey topic "${topic.name}".`)
    } catch (error) {
      showToast(error.message, true)
    }
  }

  const handleDeleteSurveyTopic = async (topic, event) => {
    event.stopPropagation()
    if (!window.confirm(`Delete survey topic "${topic.name}"? Its note annotations will be removed.`)) return
    try {
      await deleteSurveyTopic(topic.id)
      showToast(`Survey topic "${topic.name}" deleted.`)
    } catch (error) {
      showToast(error.message, true)
    }
  }

  const parseNum = (v) => { const n = parseInt(v, 10); return isNaN(n) ? null : n }
  const parseFloat01 = (v) => { const n = parseFloat(v); return isNaN(n) ? null : Math.min(1, Math.max(0, n)) }

  return (
    <div id="toolbar">
      <input
        id="search-input"
        type="text"
        placeholder="/ search..."
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      <div id="filter-bar">
        {['all', 'unread', 'read'].map((mode) => (
          <button
            key={mode}
            className={`filter-btn${filterMode === mode ? ' active' : ''}`}
            onClick={() => setFilterMode(mode)}
          >
            {mode.charAt(0).toUpperCase() + mode.slice(1)}
          </button>
        ))}
        <button
          className={`filter-btn adv-filter-toggle${advFilterCount > 0 ? ' active' : ''}`}
          onClick={() => setAdvOpen((v) => !v)}
          title="Advanced filters"
        >
          Filters{advFilterCount > 0 ? ` (${advFilterCount})` : ''}
        </button>
      </div>

      {advOpen && (
        <div id="advanced-filter-bar">
          <div className="adv-filter-group">
            <span className="adv-filter-label">Year</span>
            <input
              type="number"
              className="adv-filter-input"
              placeholder={yearBounds.min}
              value={filterYearMin ?? ''}
              onChange={(e) => setFilterYear(parseNum(e.target.value), filterYearMax)}
            />
            <span className="adv-filter-sep">–</span>
            <input
              type="number"
              className="adv-filter-input"
              placeholder={yearBounds.max}
              value={filterYearMax ?? ''}
              onChange={(e) => setFilterYear(filterYearMin, parseNum(e.target.value))}
            />
          </div>
          <div className="adv-filter-group">
            <span className="adv-filter-label">Citations</span>
            <input
              type="number"
              className="adv-filter-input"
              placeholder="min"
              value={filterCitationMin ?? ''}
              onChange={(e) => setFilterCitationMin(parseNum(e.target.value))}
            />
            <span className="adv-filter-sep">–</span>
            <input
              type="number"
              className="adv-filter-input"
              placeholder="max"
              value={filterCitationMax ?? ''}
              onChange={(e) => setFilterCitationMax(parseNum(e.target.value))}
            />
          </div>
          {similarView && (
            <div className="adv-filter-group">
              <span className="adv-filter-label">Similarity ≥</span>
              <input
                type="range"
                className="adv-filter-slider"
                min="0" max="1" step="0.05"
                value={filterSimilarityMin ?? 0}
                onChange={(e) => setFilterSimilarityMin(parseFloat(e.target.value) || null)}
              />
              <span className="adv-filter-value">{filterSimilarityMin != null ? filterSimilarityMin.toFixed(2) : '—'}</span>
            </div>
          )}
          {advFilterCount > 0 && (
            <button className="adv-filter-clear" onClick={clearAdvancedFilters}>Clear ×</button>
          )}
        </div>
      )}

      {tags.length > 0 && (
        <div id="tag-filter-bar">
          {tags.map((t) => (
            <button
              key={t.id}
              className={`filter-btn${filterTagId === t.id ? ' active' : ''}`}
              style={filterTagId === t.id ? { background: t.color, borderColor: t.color } : {}}
              onClick={() => setFilterTagId(filterTagId === t.id ? null : t.id)}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}

      {activeCollectionId != null && (
        <div id="survey-topic-filter-bar">
          <span className="survey-topic-label">Survey Topics</span>
          {surveyTopics.map((topic) => (
            <button
              key={topic.id}
              className={`survey-topic-filter${filterSurveyTopicId === topic.id ? ' active' : ''}`}
              style={filterSurveyTopicId === topic.id ? { background: topic.color, borderColor: topic.color } : { borderColor: topic.color + '88', color: topic.color }}
              onClick={() => setFilterSurveyTopicId(filterSurveyTopicId === topic.id ? null : topic.id)}
              title={topic.description || topic.name}
            >
              <span>{topic.name}</span>
              <span className="survey-topic-delete" onClick={(event) => handleDeleteSurveyTopic(topic, event)}>×</span>
            </button>
          ))}
          <button className="survey-topic-create" onClick={handleCreateSurveyTopic}>+ Topic</button>
        </div>
      )}

      <div id="toolbar-actions">
        <div id="top-action-bar">
          <button id="btn-save-filter" onClick={handleSaveFilter} title="Save current filter">
            Save Filter
          </button>
          <button id="btn-open-import" onClick={openImport} title="Import .bib (I)">
            Import
          </button>
          <button id="btn-refresh-meta" onClick={handleRefreshMetadata} title="Refresh citations and embeddings">
            Refresh
          </button>
          <button id="btn-open-jobs" onClick={() => openJobs()} title="Open jobs in settings">
            Queue
          </button>
          <button id="btn-open-graph" onClick={handleOpenGraph} title="Graph current view">
            Graph
          </button>
          <button id="btn-open-cluster" onClick={handleOpenCluster} title="Cluster papers by similarity">
            Cluster
          </button>
        </div>
        <div id="view-toggle">
          <button
            className={`view-btn${workspaceMode === 'papers' && viewMode === 'list' ? ' active' : ''}`}
            onClick={() => { setWorkspaceMode('papers'); setViewMode('list') }}
            title="List view"
          >☰</button>
          <button
            className={`view-btn${workspaceMode === 'papers' && viewMode === 'table' ? ' active' : ''}`}
            onClick={() => { setWorkspaceMode('papers'); setViewMode('table') }}
            title="Table view"
          >⊞</button>
          <button
            className={`view-btn${workspaceMode === 'graph' ? ' active' : ''}`}
            onClick={() => {
              if (workspaceMode === 'graph') closeGraph()
              else handleOpenGraph()
            }}
            title="Graph view"
          >◌</button>
        </div>
      </div>

      {savedFilters.length > 0 && (
        <div id="saved-filter-bar">
          {savedFilters.map((filter) => (
            <div key={filter.name} className="saved-filter-chip">
              <button className="saved-filter-main" onClick={() => applySavedFilter(filter.name)} title={`Apply ${filter.name}`}>
                {filter.name}
              </button>
              <button className="saved-filter-delete" onClick={() => deleteSavedFilter(filter.name)} title={`Delete ${filter.name}`}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {workspaceMode === 'papers' && viewMode === 'table' && (
        <div id="col-picker-bar" ref={pickerRef}>
          <button
            id="btn-col-picker"
            className={colPickerOpen ? 'open' : ''}
            onClick={() => setColPickerOpen((v) => !v)}
          >
            Columns ▾
          </button>
          {colPickerOpen && (
            <div id="col-picker-dropdown">
              {COLUMN_DEFS.map((col) => {
                const checked = visibleCols.includes(col.id)
                return (
                  <div
                    key={col.id}
                    className={`col-pick-item${checked ? ' checked' : ''}${col.alwaysOn ? ' disabled' : ''}`}
                    onClick={() => !col.alwaysOn && toggleCol(col.id)}
                  >
                    <span className="col-pick-check">{checked ? '✓' : ''}</span>
                    <span>{col.id === 'read' ? 'Read status' : col.label}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      <div id="list-footer">
        <span>{filtered.length} paper{filtered.length !== 1 ? 's' : ''}</span>
        {filtered.length > 0 && (
          <div id="selection-bar">
            <span>{selectedIds.length} selected</span>
            {selectedIds.length < filtered.length && (
              <button className="selection-bar-btn" onClick={() => selectAllPapers(filtered.map((p) => p.id))}>Select all</button>
            )}
            {selectedIds.length > 0 && (
              <button className="selection-bar-btn" onClick={clearSelection}>Clear</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
