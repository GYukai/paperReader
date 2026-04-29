import * as api from '../api'
import useStore from '../store'
import { getPaperMetaLine } from '../utils/papers'

function downloadText(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

function escapeCsv(value) {
  const text = String(value ?? '')
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export default function BatchDetail({ papers }) {
  const {
    openTags,
    openJobs,
    collections,
    batchSetCollection,
    batchMoveToCollection,
    batchUpdateRead,
    batchDeletePapers,
    refreshPaperMetadata,
    showToast,
  } = useStore()

  const handleCollectionToggle = async (collectionId, shouldAdd) => {
    try {
      await batchSetCollection(papers.map((paper) => paper.id), collectionId, shouldAdd)
      showToast(`${shouldAdd ? 'Added to' : 'Removed from'} collection.`)
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleMoveToCollection = async (collectionId) => {
    try {
      await batchMoveToCollection(papers.map((paper) => paper.id), collectionId)
      showToast('Moved selected papers to collection.')
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleReadUpdate = async (read) => {
    try {
      await batchUpdateRead(papers.map((paper) => paper.id), read)
      showToast(read ? 'Marked selected papers as read.' : 'Marked selected papers as unread.')
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm(`Delete ${papers.length} selected papers?`)) return
    try {
      await batchDeletePapers(papers.map((paper) => paper.id))
      showToast('Deleted selected papers.')
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleRefreshMetadata = async () => {
    try {
      const result = await refreshPaperMetadata(papers.map((p) => p.id))
      openJobs(result.citation_jobs?.[0]?.id ?? result.embedding_jobs?.[0]?.id ?? null)
      showToast(`Queued ${result.queued} jobs.`)
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleExportCsv = () => {
    const header = ['id', 'source_type', 'arxiv_id', 'doi', 'title', 'authors', 'published_date', 'citation_count', 'citation_source', 'url', 'pdf_url', 'tags', 'collections']
    const rows = papers.map((paper) => ([
      paper.id,
      paper.source_type || '',
      paper.arxiv_id,
      paper.doi || '',
      paper.title,
      (paper.authors || []).join('; '),
      paper.published_date,
      paper.citation_count ?? 0,
      paper.citation_source || '',
      paper.url || '',
      paper.pdf_url || '',
      (paper.tags || []).map((tag) => tag.name).join('; '),
      (paper.collections || []).map((col) => col.name).join('; '),
    ]))
    const content = [header, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\n')
    downloadText('papers-selection.csv', content, 'text/csv;charset=utf-8')
    showToast('Exported selection as CSV.')
  }

  const handleExportBibLaTeX = async () => {
    try {
      const result = await api.exportBiblatex({ paperIds: papers.map((paper) => paper.id) })
      if (!result.count) {
        showToast('No selected papers to export.', true)
        return
      }
      downloadText(result.filename || 'papers-selection.bib', result.content || '', result.mime_type || 'application/x-bibtex;charset=utf-8')
      showToast('Exported selection as BibLaTeX.')
    } catch (e) {
      showToast(e.message, true)
    }
  }

  return (
    <div id="detail-view">
      <div id="detail-header">
        <div id="detail-meta">{papers.length} papers selected</div>
      </div>

      <div id="detail-title">Batch Actions</div>
      <div id="detail-authors">Use Shift for a range and Cmd/Ctrl for additive selection.</div>

      <div id="detail-actions">
        <button onClick={handleRefreshMetadata}>Refresh Metadata</button>
        <button onClick={() => handleReadUpdate(true)}>Mark Read</button>
        <button onClick={() => handleReadUpdate(false)}>Mark Unread</button>
        <button onClick={handleExportCsv}>Export CSV</button>
        <button onClick={handleExportBibLaTeX}>Export BibLaTeX</button>
        <button className="btn-delete" onClick={handleDelete}>Delete Selected</button>
      </div>

      <div id="detail-tags">
        <button className="add-tag-btn" onClick={() => openTags({ mode: 'batch', paperIds: papers.map((paper) => paper.id) })}>
          + add tags to selected
        </button>
      </div>

      {collections.length > 0 && (
        <div id="detail-collections">
          <div className="detail-section-label">Collections: Copy Or Move</div>
          <div id="batch-collection-actions">
            {collections.map((col) => {
              const count = papers.filter((paper) => paper.collections?.some((c) => c.id === col.id)).length
              const allIn = count === papers.length
              return (
                <div key={col.id} className="batch-collection-row">
                  <div className="batch-collection-label">
                    <span className="col-dot-sm" style={{ background: col.color }} />
                    {col.name} ({count}/{papers.length})
                  </div>
                  <div className="batch-collection-buttons">
                    <button
                      className={`col-assign-btn${allIn ? ' in-col' : ''}`}
                      style={allIn ? { background: col.color + '22', borderColor: col.color, color: col.color } : {}}
                      onClick={() => handleCollectionToggle(col.id, !allIn)}
                      title={allIn ? `Remove all from ${col.name}` : `Copy all to ${col.name}`}
                    >
                      {allIn ? 'Remove' : 'Copy'}
                    </button>
                    <button className="col-assign-btn" onClick={() => handleMoveToCollection(col.id)} title={`Move all to ${col.name}`}>
                      Move
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="detail-section">
        <div className="detail-section-label">Selected Papers</div>
        <div id="batch-paper-list">
          {papers.map((paper) => (
            <div key={paper.id} className="batch-paper-item">
              <div className="batch-paper-title">{paper.title}</div>
              <div className="batch-paper-meta">{getPaperMetaLine(paper)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
