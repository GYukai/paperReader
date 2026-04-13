import { useState, useRef, useEffect } from 'react'
import useStore from '../store'
import { COLUMN_DEFS } from '../constants'

export default function Toolbar() {
  const {
    query, setQuery, filterMode, setFilterMode,
    filterTagId, setFilterTagId, tags,
    viewMode, setViewMode, visibleCols, toggleCol,
    openImport, openGraph, openRefreshLog, clearSelection, selectAllPapers,
    savedFilters, saveCurrentFilter, applySavedFilter, deleteSavedFilter,
    papers, selectedIds, refreshPaperMetadata, showToast,
  } = useStore()

  const [colPickerOpen, setColPickerOpen] = useState(false)
  const pickerRef = useRef(null)

  // Close picker on outside click
  useEffect(() => {
    const handler = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) setColPickerOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const filtered = papers.filter((p) => {
    if (filterMode === 'read' && !p.read) return false
    if (filterMode === 'unread' && p.read) return false
    if (filterTagId !== null && !p.tags.some((t) => t.id === filterTagId)) return false
    return true
  })

  const handleRefreshMetadata = async () => {
    try {
      const result = await refreshPaperMetadata()
      openRefreshLog(result)
      const parts = [`${result.citations_updated} citation updates`]
      if (result.embeddings_enabled) {
        parts.push(`${result.embeddings_created} embeddings created`)
      }
      showToast(parts.join(' · '))
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleOpenGraph = () => {
    if (!filtered.length) {
      showToast('No visible papers to graph.', true)
      return
    }
    openGraph({
      mode: 'subset',
      paperIds: filtered.map((p) => p.id),
      selectedId: filtered[0]?.id ?? null,
      title: 'Current View',
    })
  }

  const handleSaveFilter = () => {
    const name = window.prompt('Saved filter name?')
    if (!name?.trim()) return
    saveCurrentFilter(name.trim())
    showToast('Saved smart filter.')
  }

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
      </div>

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
          <button id="btn-open-graph" onClick={handleOpenGraph} title="Graph current view">
            Graph
          </button>
        </div>
        <div id="view-toggle">
          <button
            className={`view-btn${viewMode === 'list' ? ' active' : ''}`}
            onClick={() => setViewMode('list')}
            title="List view"
          >☰</button>
          <button
            className={`view-btn${viewMode === 'table' ? ' active' : ''}`}
            onClick={() => setViewMode('table')}
            title="Table view"
          >⊞</button>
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

      {viewMode === 'table' && (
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
