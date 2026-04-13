import { useState } from 'react'
import Modal from './Modal'
import useStore from '../../store'

export default function TagsModal({ selection }) {
  const { closeTags, tags, papers, updatePaper, batchAddTags, createTag } = useStore()
  const selectedPapers = selection.mode === 'single'
    ? papers.filter((paper) => paper.id === selection.paperId)
    : papers.filter((paper) => selection.paperIds.includes(paper.id))
  const commonTagIds = selectedPapers.length
    ? selectedPapers
      .map((paper) => new Set(paper.tags.map((tag) => tag.id)))
      .reduce((acc, set) => new Set([...acc].filter((id) => set.has(id))))
    : new Set()
  const [selected, setSelected] = useState(selection.mode === 'single' ? commonTagIds : new Set())
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState('#6366f1')

  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  const save = async () => {
    if (selection.mode === 'single') {
      await updatePaper(selection.paperId, { tag_ids: [...selected] })
    } else {
      await batchAddTags(selection.paperIds, [...selected])
    }
    closeTags()
  }

  const handleNewTag = async () => {
    if (!newName.trim()) return
    const tag = await createTag(newName.trim(), newColor)
    setSelected((prev) => new Set([...prev, tag.id]))
    setNewName('')
  }

  return (
    <Modal onClose={save}>
      <div className="modal-title">
        Tags — <span className="modal-subtitle">
          {selection.mode === 'single'
            ? `${selectedPapers[0]?.title.slice(0, 50) ?? ''}${(selectedPapers[0]?.title.length ?? 0) > 50 ? '…' : ''}`
            : `${selection.paperIds.length} selected papers`}
        </span>
      </div>
      {selection.mode === 'batch' && (
        <div className="batch-tag-hint">Selected tags will be added to all chosen papers.</div>
      )}

      <div id="tag-checklist">
        {tags.map((t) => {
          const checked = selected.has(t.id)
          return (
            <div
              key={t.id}
              className={`tag-check-item${checked ? ' checked' : ''}`}
              style={checked ? { borderColor: t.color, background: t.color + '22', color: t.color } : {}}
              onClick={() => toggle(t.id)}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: t.color, flexShrink: 0, display: 'inline-block' }} />
              {t.name}
            </div>
          )
        })}
        {tags.length === 0 && <div style={{ color: 'var(--text3)', fontSize: 13 }}>No tags yet.</div>}
      </div>

      <div className="modal-divider" />
      <div className="modal-title" style={{ fontSize: '0.85rem', marginBottom: 6 }}>New tag</div>
      <div className="tag-new-row">
        <input
          type="text"
          placeholder="Tag name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleNewTag()}
          autoComplete="off"
        />
        <input type="color" value={newColor} onChange={(e) => setNewColor(e.target.value)} />
        <button className="btn-secondary" onClick={handleNewTag}>Create</button>
      </div>

      <div className="modal-actions">
        <button className="btn-primary" onClick={save}>{selection.mode === 'single' ? 'Done' : 'Add Tags'}</button>
      </div>
    </Modal>
  )
}
