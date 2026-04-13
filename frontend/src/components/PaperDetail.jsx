import { useState, useEffect, useRef } from 'react'
import useStore from '../store'

function TagChip({ tag }) {
  return (
    <span className="tag-chip" style={{ background: tag.color + '33', color: tag.color }}>
      {tag.name}
    </span>
  )
}

export default function PaperDetail({ paper }) {
  const {
    editingNotes, stopEditNotes, startEditNotes,
    updatePaper, deletePaper, openTags, openSimilar, openGraph, showToast,
    addToCollection, removeFromCollection, collections, refreshPaperMetadata, openRefreshLog,
  } = useStore()

  const [notesVal, setNotesVal] = useState(paper.notes || '')
  const [editingCitation, setEditingCitation] = useState(false)
  const [citationCountVal, setCitationCountVal] = useState(String(paper.citation_count ?? 0))
  const [citationSourceVal, setCitationSourceVal] = useState(paper.citation_source || '')
  const notesRef = useRef(null)

  // Sync notes value when paper changes
  useEffect(() => { setNotesVal(paper.notes || '') }, [paper.id, paper.notes])
  useEffect(() => {
    setCitationCountVal(String(paper.citation_count ?? 0))
    setCitationSourceVal(paper.citation_source || '')
    setEditingCitation(false)
  }, [paper.id, paper.citation_count, paper.citation_source])

  // Focus textarea when editing starts
  useEffect(() => {
    if (editingNotes && notesRef.current) {
      notesRef.current.focus()
      notesRef.current.selectionStart = notesRef.current.value.length
    }
  }, [editingNotes])

  const saveNotes = async () => {
    stopEditNotes()
    if (notesVal !== (paper.notes || '')) {
      await updatePaper(paper.id, { notes: notesVal })
    }
  }

  const handleDelete = async () => {
    if (window.confirm(`Delete "${paper.title}"?`)) {
      await deletePaper(paper.id)
      showToast('Paper deleted.')
    }
  }

  const handleToggleRead = () => updatePaper(paper.id, { read: !paper.read })
  const handleRefreshMetadata = async () => {
    try {
      const result = await refreshPaperMetadata(paper.id)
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

  const saveCitation = async () => {
    const nextCount = Number.parseInt(citationCountVal, 10)
    if (Number.isNaN(nextCount) || nextCount < 0) {
      showToast('Citation count must be a non-negative integer.', true)
      return
    }
    await updatePaper(paper.id, {
      citation_count: nextCount,
      citation_source: citationSourceVal.trim(),
    })
    setEditingCitation(false)
    showToast('Citation info updated.')
  }

  return (
    <div id="detail-view">
      <div id="detail-header">
        <div id="detail-meta">arXiv:{paper.arxiv_id}</div>
        <div id="detail-actions">
          <button className="btn-pdf" onClick={() => window.open(paper.pdf_url, '_blank')} title="Open PDF (p)">PDF</button>
          <button onClick={() => window.open(paper.url, '_blank')} title="Abstract page (Enter)">Abstract</button>
          <button onClick={handleRefreshMetadata} title="Refresh metadata">Refresh</button>
          <button onClick={() => openSimilar(paper)} title="Similar papers (s)">Similar</button>
          <button onClick={() => openGraph({ mode: 'paper', paper, title: paper.title })} title="Graph view">Graph</button>
          <button
            className={paper.read ? 'is-read' : ''}
            onClick={handleToggleRead}
            title="Toggle read (r)"
          >
            {paper.read ? 'Mark Unread' : 'Mark Read'}
          </button>
          <button className="btn-delete" onClick={handleDelete} title="Delete (D)">Delete</button>
        </div>
      </div>

      <div id="detail-title">{paper.title}</div>
      <div id="detail-authors">
        {paper.authors.length ? paper.authors.join(', ') : 'Unknown'}
      </div>
      {paper.published_date && (
        <div id="detail-date">Published: {paper.published_date}</div>
      )}
      <div id="detail-citations">Citations: {paper.citation_count ?? 0}</div>
      {paper.citation_source && (
        <div id="detail-citation-source">Source: {paper.citation_source}</div>
      )}
      {paper.citation_last_refreshed && (
        <div id="detail-citation-refresh">Last refresh: {paper.citation_last_refreshed.slice(0, 19).replace('T', ' ')}</div>
      )}
      {paper.citation_refresh_error && (
        <div id="detail-citation-error">Citation refresh error: {paper.citation_refresh_error}</div>
      )}
      <div id="detail-citation-edit">
        {editingCitation ? (
          <div className="citation-edit-form">
            <input
              type="text"
              value={citationCountVal}
              onChange={(e) => setCitationCountVal(e.target.value)}
              placeholder="Citation count"
            />
            <input
              type="text"
              value={citationSourceVal}
              onChange={(e) => setCitationSourceVal(e.target.value)}
              placeholder="Source, e.g. Google Scholar 2026-04-13"
            />
            <button className="btn-secondary" onClick={saveCitation}>Save</button>
            <button className="btn-secondary" onClick={() => setEditingCitation(false)}>Cancel</button>
          </div>
        ) : (
          <button className="btn-secondary" onClick={() => setEditingCitation(true)}>Edit citation info</button>
        )}
      </div>

      {/* Tags */}
      <div id="detail-tags">
        {paper.tags.map((t) => <TagChip key={t.id} tag={t} />)}
        <button className="add-tag-btn" onClick={() => openTags({ mode: 'single', paperId: paper.id })}>+ tag</button>
      </div>

      {/* Collections */}
      {collections.length > 0 && (
        <div id="detail-collections">
          <div className="detail-section-label">Collections</div>
          <div className="detail-collections-row">
            {collections.map((col) => {
              const inCol = paper.collections?.some((c) => c.id === col.id)
              return (
                <button
                  key={col.id}
                  className={`col-assign-btn${inCol ? ' in-col' : ''}`}
                  style={inCol ? { background: col.color + '22', borderColor: col.color, color: col.color } : {}}
                  onClick={() => inCol ? removeFromCollection(paper.id, col.id) : addToCollection(paper.id, col.id)}
                  title={inCol ? `Remove from ${col.name}` : `Add to ${col.name}`}
                >
                  <span className="col-dot-sm" style={{ background: col.color }} />
                  {col.name}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Abstract */}
      <div className="detail-section">
        <div className="detail-section-label">Abstract</div>
        <div id="detail-abstract">{paper.abstract}</div>
      </div>

      {/* Notes */}
      <div className="detail-section">
        <div className="detail-section-label">
          Notes <span className="hint-small">(e to edit)</span>
        </div>
        {editingNotes ? (
          <textarea
            ref={notesRef}
            id="detail-notes-editor"
            value={notesVal}
            onChange={(e) => setNotesVal(e.target.value)}
            onBlur={saveNotes}
            onKeyDown={(e) => {
              if (e.key === 'Escape') saveNotes()
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveNotes()
            }}
            placeholder="Add notes…"
          />
        ) : (
          <div
            id="detail-notes"
            style={{ color: paper.notes ? 'var(--text2)' : 'var(--text3)' }}
            onClick={startEditNotes}
          >
            {paper.notes || '(no notes — click or press e to edit)'}
          </div>
        )}
      </div>
    </div>
  )
}
