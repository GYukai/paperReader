import useStore from '../store'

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

function toBibTeXKey(paper) {
  const author = (paper.authors?.[0] || 'paper').split(/\s+/).pop()?.toLowerCase() || 'paper'
  const year = (paper.published_date || '').slice(0, 4) || 'nodate'
  const suffix = (paper.arxiv_id || paper.id).toString().replaceAll('.', '')
  return `${author}${year}${suffix}`
}

function toBibTeXEntry(paper) {
  const authors = (paper.authors || []).join(' and ')
  const year = (paper.published_date || '').slice(0, 4)
  const citationNote = paper.citation_source ? `  note = {Citations: ${paper.citation_count ?? 0} (${paper.citation_source})},\n` : ''
  return `@misc{${toBibTeXKey(paper)},
  title = {${paper.title || ''}},
  author = {${authors}},
  year = {${year}},
  eprint = {${paper.arxiv_id || ''}},
  archivePrefix = {arXiv},
  url = {${paper.url || ''}},
${citationNote}}`
}

export default function BatchDetail({ papers }) {
  const {
    openTags,
    openRefreshLog,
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
      const logs = []
      let citationsUpdated = 0
      let embeddingsCreated = 0
      let embeddingsEnabled = false

      for (const paper of papers) {
        const result = await refreshPaperMetadata(paper.id)
        citationsUpdated += result.citations_updated || 0
        embeddingsCreated += result.embeddings_created || 0
        embeddingsEnabled = embeddingsEnabled || !!result.embeddings_enabled
        if (Array.isArray(result.logs)) logs.push(...result.logs)
      }

      openRefreshLog({
        total: papers.length,
        citations_updated: citationsUpdated,
        embeddings_created: embeddingsCreated,
        embeddings_enabled: embeddingsEnabled,
        logs,
      })

      const parts = [`${citationsUpdated} citation updates`]
      if (embeddingsEnabled) parts.push(`${embeddingsCreated} embeddings created`)
      showToast(parts.join(' · '))
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleExportCsv = () => {
    const header = ['id', 'arxiv_id', 'title', 'authors', 'published_date', 'citation_count', 'citation_source', 'url', 'tags', 'collections']
    const rows = papers.map((paper) => ([
      paper.id,
      paper.arxiv_id,
      paper.title,
      (paper.authors || []).join('; '),
      paper.published_date,
      paper.citation_count ?? 0,
      paper.citation_source || '',
      paper.url || '',
      (paper.tags || []).map((tag) => tag.name).join('; '),
      (paper.collections || []).map((col) => col.name).join('; '),
    ]))
    const content = [header, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\n')
    downloadText('papers-selection.csv', content, 'text/csv;charset=utf-8')
    showToast('Exported selection as CSV.')
  }

  const handleExportBib = () => {
    const content = papers.map(toBibTeXEntry).join('\n\n')
    downloadText('papers-selection.bib', content, 'application/x-bibtex;charset=utf-8')
    showToast('Exported selection as BibTeX.')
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
        <button onClick={handleExportBib}>Export BibTeX</button>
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
              <div className="batch-paper-meta">{paper.published_date || paper.arxiv_id}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
