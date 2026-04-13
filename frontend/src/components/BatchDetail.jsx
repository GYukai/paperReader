import useStore from '../store'

export default function BatchDetail({ papers }) {
  const { openTags, collections, batchSetCollection, batchUpdateRead, batchDeletePapers, showToast } = useStore()

  const handleCollectionToggle = async (collectionId, shouldAdd) => {
    try {
      await batchSetCollection(papers.map((paper) => paper.id), collectionId, shouldAdd)
      showToast(`${shouldAdd ? 'Added to' : 'Removed from'} collection.`)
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

  return (
    <div id="detail-view">
      <div id="detail-header">
        <div id="detail-meta">{papers.length} papers selected</div>
      </div>

      <div id="detail-title">Batch Actions</div>
      <div id="detail-authors">Use Shift for a range and Cmd/Ctrl for additive selection.</div>

      <div id="detail-actions">
        <button onClick={() => handleReadUpdate(true)}>Mark Read</button>
        <button onClick={() => handleReadUpdate(false)}>Mark Unread</button>
        <button className="btn-delete" onClick={handleDelete}>Delete Selected</button>
      </div>

      <div id="detail-tags">
        <button className="add-tag-btn" onClick={() => openTags({ mode: 'batch', paperIds: papers.map((paper) => paper.id) })}>
          + add tags to selected
        </button>
      </div>

      {collections.length > 0 && (
        <div id="detail-collections">
          <div className="detail-section-label">Collections</div>
          <div className="detail-collections-row">
            {collections.map((col) => {
              const count = papers.filter((paper) => paper.collections?.some((c) => c.id === col.id)).length
              const allIn = count === papers.length
              return (
                <button
                  key={col.id}
                  className={`col-assign-btn${allIn ? ' in-col' : ''}`}
                  style={allIn ? { background: col.color + '22', borderColor: col.color, color: col.color } : {}}
                  onClick={() => handleCollectionToggle(col.id, !allIn)}
                  title={allIn ? `Remove all from ${col.name}` : `Add all to ${col.name}`}
                >
                  <span className="col-dot-sm" style={{ background: col.color }} />
                  {col.name} ({count}/{papers.length})
                </button>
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
