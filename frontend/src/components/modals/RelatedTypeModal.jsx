import { useMemo, useState } from 'react'
import Modal from './Modal'
import useStore from '../../store'

export default function RelatedTypeModal({ paper }) {
  const { relationTypes, closeRelatedTypePicker, createRelationType, openRelatedPicker, showToast, lastRelationTypeId } = useStore()
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const sortedTypes = useMemo(
    () => [...relationTypes].sort((a, b) => {
      if (a.id === lastRelationTypeId && b.id !== lastRelationTypeId) return -1
      if (b.id === lastRelationTypeId && a.id !== lastRelationTypeId) return 1
      return a.name.localeCompare(b.name)
    }),
    [relationTypes, lastRelationTypeId]
  )

  const handleUseType = (relationType) => {
    openRelatedPicker(paper, relationType)
  }

  const handleCreate = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setSubmitting(true)
    try {
      const relationType = await createRelationType(trimmed)
      setName('')
      openRelatedPicker(paper, relationType)
    } catch (error) {
      showToast(error.message, true)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal onClose={closeRelatedTypePicker} wide>
      <div className="modal-title">Add Related <span className="modal-subtitle">{paper.title.slice(0, 50)}</span></div>

      <div className="detail-section-label">Choose relation type</div>
      <div className="related-type-list">
        {sortedTypes.map((relationType) => (
          <button
            key={relationType.id}
            className={`related-type-item${relationType.id === lastRelationTypeId ? ' is-last-used' : ''}`}
            onClick={() => handleUseType(relationType)}
          >
            <span className="related-type-dot" style={{ background: relationType.color }} />
            <span>{relationType.name}</span>
            {relationType.id === lastRelationTypeId && <span className="related-type-badge">Last used</span>}
          </button>
        ))}
        {sortedTypes.length === 0 && (
          <div className="hint-small">No relation types yet. Create one below.</div>
        )}
      </div>

      <div className="modal-divider" />

      <div className="detail-section-label">Create new relation type</div>
      <div className="citation-edit-form">
        <input
          type="text"
          value={name}
          placeholder="e.g. Citation, Same Author, Key Idea"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleCreate()
          }}
          autoFocus
        />
        <button className="btn-primary" onClick={handleCreate} disabled={submitting || !name.trim()}>
          {submitting ? 'Creating…' : 'Create'}
        </button>
      </div>

      <div className="modal-actions">
        <button className="btn-secondary" onClick={closeRelatedTypePicker}>Cancel</button>
      </div>
    </Modal>
  )
}
