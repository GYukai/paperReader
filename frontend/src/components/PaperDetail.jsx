import { useState, useEffect, useRef } from 'react'
import useStore from '../store'
import MarkdownPreview from './MarkdownPreview'
import { handleMarkdownListEditing, handleMarkdownShortcut } from '../utils/markdownEditing'
import useTextHistory from '../hooks/useTextHistory'
import { openInDefaultApp } from '../utils/native'
import { toBibTeXEntry } from '../utils/bibtex'
import { getPaperIdentifierText, getPaperMetaLine } from '../utils/papers'

function TagChip({ tag }) {
  return (
    <span className="tag-chip" style={{ background: tag.color + '33', color: tag.color }}>
      {tag.name}
    </span>
  )
}

function RelationItem({ relation, groupName, onSelectPaper, onUpdateDescription, onRemoveRelation, showToast }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(relation.description || '')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDraft(relation.description || '')
    setEditing(false)
    setSaving(false)
  }, [relation.id, relation.description])

  const saveDescription = async () => {
    if (saving) return
    setSaving(true)
    try {
      await onUpdateDescription(relation.id, draft)
      setEditing(false)
      showToast(draft.trim() ? 'Relation description updated.' : 'Relation description cleared.')
    } catch (error) {
      showToast(error.message, true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="related-relation-item">
      <button
        className="related-paper-link"
        onClick={() => onSelectPaper(relation.paper.id)}
        title={relation.paper.title}
      >
        {relation.paper.title}
      </button>
      <div className="related-relation-meta">
        <span className="related-direction">{relation.direction === 'incoming' ? '← from' : '→ to'}</span>
        {relation.paper.authors?.[0] || 'Unknown'} · {getPaperMetaLine(relation.paper)}
      </div>
      <div className="related-description-block">
        <div className="related-description-label">Graph label</div>
        {editing ? (
          <div className="related-description-editor">
            <input
              type="text"
              className="related-description-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setDraft(relation.description || '')
                  setEditing(false)
                }
                if (e.key === 'Enter') saveDescription()
              }}
              placeholder="Short description shown on graph"
              autoFocus
            />
            <button className="btn-secondary" onClick={saveDescription} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              className="btn-secondary"
              onClick={() => {
                setDraft(relation.description || '')
                setEditing(false)
              }}
              disabled={saving}
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="related-description-row">
            <div className={`related-description-text${relation.description ? '' : ' empty'}`}>
              {relation.description || 'No graph label yet.'}
            </div>
            <button className="btn-secondary" onClick={() => setEditing(true)}>
              {relation.description ? 'Edit' : 'Add label'}
            </button>
          </div>
        )}
      </div>
      <button
        className="related-remove-btn"
        onClick={async () => {
          await onRemoveRelation(relation.id)
          showToast(`Removed from ${groupName}.`)
        }}
        title={`Remove from ${groupName}`}
      >
        Remove
      </button>
    </div>
  )
}

export default function PaperDetail({ paper }) {
  const {
    editingNotes, stopEditNotes, startEditNotes,
    updatePaper, deletePaper, openTags, openSimilarView, openGraph, showToast, recordOpen,
    addToCollection, removeFromCollection, collections, refreshPaperMetadata, openJobs,
    openRelatedTypePicker, openRelatedPicker, removePaperRelation, updatePaperRelation, selectPaper, openNotesModal,
  } = useStore()

  const [editingCitation, setEditingCitation] = useState(false)
  const [citationCountVal, setCitationCountVal] = useState(String(paper.citation_count ?? 0))
  const [citationSourceVal, setCitationSourceVal] = useState(paper.citation_source || '')
  const [editingLinks, setEditingLinks] = useState(false)
  const [sourceUrlVal, setSourceUrlVal] = useState(paper.url || '')
  const [pdfUrlVal, setPdfUrlVal] = useState(paper.pdf_url || '')
  const notesRef = useRef(null)
  const {
    value: notesVal,
    setValue: setNotesVal,
    resetValue: resetNotesVal,
    undo: undoNotes,
    redo: redoNotes,
    canUndo: canUndoNotes,
    canRedo: canRedoNotes,
  } = useTextHistory(paper.notes || '')

  // Sync notes value when paper changes
  useEffect(() => { resetNotesVal(paper.notes || '') }, [paper.id, paper.notes])
  useEffect(() => {
    setCitationCountVal(String(paper.citation_count ?? 0))
    setCitationSourceVal(paper.citation_source || '')
    setEditingCitation(false)
  }, [paper.id, paper.citation_count, paper.citation_source])
  useEffect(() => {
    setSourceUrlVal(paper.url || '')
    setPdfUrlVal(paper.pdf_url || '')
    setEditingLinks(false)
  }, [paper.id, paper.url, paper.pdf_url])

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
      openJobs(result.citation_jobs?.[0]?.id ?? result.embedding_jobs?.[0]?.id ?? null)
      showToast(`Queued ${result.queued} jobs.`)
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleCopyBibTeX = async () => {
    const entry = toBibTeXEntry(paper)
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(entry)
      } else {
        const textarea = document.createElement('textarea')
        textarea.value = entry
        textarea.setAttribute('readonly', '')
        textarea.style.position = 'fixed'
        textarea.style.opacity = '0'
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand('copy')
        document.body.removeChild(textarea)
      }
      showToast('Copied BibTeX reference.')
    } catch (error) {
      showToast(error?.message || 'Failed to copy BibTeX reference.', true)
    }
  }

  const handleOpenScholar = async () => {
    const params = new URLSearchParams({ q: paper.title || '' })
    await openInDefaultApp(`https://scholar.google.com/scholar?${params.toString()}`)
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

  const saveLinks = async () => {
    await updatePaper(paper.id, {
      url: sourceUrlVal.trim(),
      pdf_url: pdfUrlVal.trim(),
    })
    setEditingLinks(false)
    showToast('Paper links updated.')
  }

  const cancelLinkEdit = () => {
    setSourceUrlVal(paper.url || '')
    setPdfUrlVal(paper.pdf_url || '')
    setEditingLinks(false)
  }

  const identifierText = getPaperIdentifierText(paper)

  return (
    <div id="detail-view">
      <div id="detail-header">
        <div id="detail-meta">{identifierText || `Paper #${paper.id}`}</div>
        <div id="detail-actions">
          <button
            className="btn-pdf"
            onClick={async () => {
              await openInDefaultApp(paper.pdf_url)
              recordOpen(paper, 'pdf')
            }}
            title="Open PDF (p)"
            disabled={!paper.pdf_url}
          >
            PDF
          </button>
          <button
            onClick={async () => {
              await openInDefaultApp(paper.url)
              recordOpen(paper, 'abstract')
            }}
            title="Open abstract page"
            disabled={!paper.url}
          >
            Abstract
          </button>
          <button onClick={handleRefreshMetadata} title="Refresh metadata">Refresh</button>
          <button onClick={handleCopyBibTeX} title="Copy BibTeX reference">Copy BibTeX</button>
          <button onClick={handleOpenScholar} title="Search this title on Google Scholar">Scholar</button>
          <button onClick={() => openSimilarView(paper)} title="Similar papers (s)">Similar</button>
          <button onClick={() => openRelatedTypePicker(paper)} title="Add related paper">Add Related</button>
          <button onClick={() => openGraph({ mode: 'paper', paperId: paper.id, title: paper.title, selectedPaperId: paper.id })} title="Graph view">Graph</button>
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

      {/* Notes */}
      <div className="detail-section">
        <div className="detail-section-label">
          Notes <span className="hint-small">(Enter to edit, e for overlay, Cmd+Enter to save)</span>
          <button className="notes-expand-btn" onClick={() => openNotesModal(paper.id)} title="Open notes overlay">&#x26F6;</button>
        </div>
        {editingNotes ? (
          <textarea
            ref={notesRef}
            id="detail-notes-editor"
            value={notesVal}
            onChange={(e) => setNotesVal(e.target.value)}
            onBlur={saveNotes}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
                e.preventDefault()
                if (e.shiftKey) {
                  if (canRedoNotes) redoNotes()
                } else if (canUndoNotes) {
                  undoNotes()
                }
                return
              }
              if (handleMarkdownListEditing(e, notesRef.current, setNotesVal)) return
              if (handleMarkdownShortcut(e, notesRef.current, setNotesVal)) return
              if (e.key === 'Escape') saveNotes()
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveNotes()
            }}
            placeholder="Add notes..."
          />
        ) : (
          <div
            id="detail-notes"
            className="markdown-body"
            style={{ color: paper.notes ? 'var(--text2)' : 'var(--text3)' }}
            onClick={startEditNotes}
          >
            {paper.notes
              ? <MarkdownPreview>{paper.notes}</MarkdownPreview>
              : '(no notes - press Enter to edit, or e for overlay)'}
          </div>
        )}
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
        <div id="detail-citation-refresh">
          Last refresh: {paper.citation_last_refreshed.slice(0, 19).replace('T', ' ')}
          {paper.citation_refresh_error && (
            <span
              className="detail-inline-notice"
              title={paper.citation_refresh_error}
            >
              Issue
            </span>
          )}
        </div>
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

      <div className="detail-section">
        <div className="detail-section-label">Links</div>
        {editingLinks ? (
          <div className="citation-edit-form">
            <input
              type="text"
              value={sourceUrlVal}
              onChange={(e) => setSourceUrlVal(e.target.value)}
              placeholder="Source URL"
            />
            <input
              type="text"
              value={pdfUrlVal}
              onChange={(e) => setPdfUrlVal(e.target.value)}
              placeholder="PDF URL (leave blank if unknown)"
            />
            <button className="btn-secondary" onClick={saveLinks}>Save</button>
            <button className="btn-secondary" onClick={cancelLinkEdit}>Cancel</button>
          </div>
        ) : (
          <div className="detail-link-list">
            <div className="detail-link-row">
              <span className="detail-link-label">Source</span>
              <span className={`detail-link-value${paper.url ? '' : ' empty'}`}>{paper.url || 'No source URL'}</span>
            </div>
            <div className="detail-link-row">
              <span className="detail-link-label">PDF</span>
              <span className={`detail-link-value${paper.pdf_url ? '' : ' empty'}`}>
                {paper.pdf_url || 'No PDF link yet. Edit links to add one manually.'}
              </span>
            </div>
            <button className="btn-secondary" onClick={() => setEditingLinks(true)}>Edit links</button>
          </div>
        )}
      </div>

      {/* Tags */}
      <div id="detail-tags">
        {paper.tags.map((t) => <TagChip key={t.id} tag={t} />)}
        <button className="add-tag-btn" onClick={() => openTags({ mode: 'single', paperId: paper.id })}>+ tag</button>
      </div>

      {/* Related */}
      <div className="detail-section">
        <div className="detail-section-label">
          Related <span className="hint-small">manual relation networks</span>
        </div>
        <div className="related-groups">
          {paper.related_groups?.map((group) => (
            <div key={group.id} className="related-group-card">
              <div className="related-group-header">
                <div className="related-group-title">
                  <span className="related-type-dot" style={{ background: group.color }} />
                  <span>{group.name}</span>
                  <span className="hint-small">{group.relations.length}</span>
                </div>
                <button className="btn-secondary" onClick={() => openRelatedPicker(paper, group)}>Add</button>
              </div>
              <div className="related-relation-list">
                {group.relations.map((relation) => (
                  <RelationItem
                    key={relation.id}
                    relation={relation}
                    groupName={group.name}
                    onSelectPaper={selectPaper}
                    onUpdateDescription={(relationId, description) => updatePaperRelation(paper.id, relationId, { description })}
                    onRemoveRelation={(relationId) => removePaperRelation(paper.id, relationId)}
                    showToast={showToast}
                  />
                ))}
              </div>
            </div>
          ))}
          {!paper.related_groups?.length && (
            <div className="hint-small">No related papers yet. Use "Add Related" to create a relation network and attach papers.</div>
          )}
        </div>
      </div>

      {/* Abstract */}
      <div className="detail-section">
        <div className="detail-section-label">Abstract</div>
        <div id="detail-abstract">{paper.abstract}</div>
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
    </div>
  )
}
