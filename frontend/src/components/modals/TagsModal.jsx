import { useState } from 'react'
import Modal from './Modal'
import useStore from '../../store'

function hexToHue(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  if (max === min) return null
  const d = max - min
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0)
         : max === g ? (b - r) / d + 2
                     : (r - g) / d + 4
  return (h / 6) * 360
}

function hslToHex(h, s, l) {
  s /= 100; l /= 100
  const a = s * Math.min(l, 1 - l)
  const f = (n) => {
    const k = (n + h / 30) % 12
    const color = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(255 * color).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

function pickDistinctColor(existingColors) {
  const hues = existingColors.map(hexToHue).filter((h) => h != null)
  if (!hues.length) return hslToHex(210, 70, 55)
  const sorted = [...hues].sort((a, b) => a - b)
  let bestHue = 0, bestGap = 0
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[(i + 1) % sorted.length]
    const gap = (next - sorted[i] + 360) % 360
    if (gap > bestGap) { bestGap = gap; bestHue = (sorted[i] + gap / 2) % 360 }
  }
  return hslToHex(bestHue, 70, 55)
}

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
  const [newColor, setNewColor] = useState(() => pickDistinctColor(tags.map((t) => t.color)))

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
    // recompute distinct color for the next new tag
    setNewColor(pickDistinctColor([...tags.map((t) => t.color), tag.color]))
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
