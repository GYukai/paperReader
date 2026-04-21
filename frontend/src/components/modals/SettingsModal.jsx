import { useState } from 'react'
import Modal from './Modal'
import useStore from '../../store'
import JobQueuePanel from '../JobQueuePanel'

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

function TagRow({ tag, onDelete }) {
  const { updateTag, showToast } = useStore()
  const [name, setName] = useState(tag.name)
  const [color, setColor] = useState(tag.color)

  const saveName = async () => {
    const trimmed = name.trim()
    if (trimmed === tag.name) return
    if (!trimmed) { setName(tag.name); return }
    try {
      await updateTag(tag.id, { name: trimmed })
    } catch (e) {
      showToast(e.message, true)
      setName(tag.name)
    }
  }

  const saveColor = async () => {
    if (color === tag.color) return
    try {
      await updateTag(tag.id, { color })
    } catch (e) {
      showToast(e.message, true)
      setColor(tag.color)
    }
  }

  return (
    <div className="settings-tag-row">
      <input
        type="color"
        value={color}
        onChange={(e) => setColor(e.target.value)}
        onBlur={saveColor}
        className="settings-tag-color-input"
        title="Change color"
      />
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={saveName}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className="settings-tag-name-input"
      />
      <button className="settings-tag-delete" onClick={onDelete} title="Delete tag">×</button>
    </div>
  )
}

function RelationRow({ rt, onDelete }) {
  const { updateRelationType, showToast } = useStore()
  const [name, setName] = useState(rt.name)
  const [color, setColor] = useState(rt.color)

  const saveName = async () => {
    const trimmed = name.trim()
    if (trimmed === rt.name) return
    if (!trimmed) { setName(rt.name); return }
    try {
      await updateRelationType(rt.id, { name: trimmed })
    } catch (e) {
      showToast(e.message, true)
      setName(rt.name)
    }
  }

  const saveColor = async () => {
    if (color === rt.color) return
    try {
      await updateRelationType(rt.id, { color })
    } catch (e) {
      showToast(e.message, true)
      setColor(rt.color)
    }
  }

  return (
    <div className="settings-tag-row">
      <input
        type="color"
        value={color}
        onChange={(e) => setColor(e.target.value)}
        onBlur={saveColor}
        className="settings-tag-color-input"
        title="Change color"
      />
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={saveName}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className="settings-tag-name-input"
      />
      <button className="settings-tag-delete" onClick={onDelete} title="Delete relation type">×</button>
    </div>
  )
}

const SLOTS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

export default function SettingsModal() {
  const {
    closeSettings, tags, tagSlots, setTagSlot, createTag, deleteTag,
    relationTypes, createRelationType, deleteRelationType, showToast,
    graphXAxis, setGraphXAxis, settingsSection, setSettingsSection,
  } = useStore()
  const [section, setSectionLocal] = useState(settingsSection || 'shortcuts')
  const [newTagName, setNewTagName] = useState('')
  const [newTagColor, setNewTagColor] = useState(() => pickDistinctColor(tags.map((t) => t.color)))
  const [newRelName, setNewRelName] = useState('')

  const setSection = (value) => {
    setSectionLocal(value)
    setSettingsSection(value)
  }

  const handleCreateTag = async () => {
    if (!newTagName.trim()) return
    try {
      const tag = await createTag(newTagName.trim(), newTagColor)
      setNewTagName('')
      setNewTagColor(pickDistinctColor([...tags.map((t) => t.color), tag.color]))
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleDeleteTag = async (tag) => {
    if (!window.confirm(`Delete tag "${tag.name}"? It will be removed from all papers.`)) return
    await deleteTag(tag.id)
    showToast(`Tag "${tag.name}" deleted.`)
  }

  const handleCreateRelation = async () => {
    if (!newRelName.trim()) return
    try {
      await createRelationType(newRelName.trim())
      setNewRelName('')
    } catch (e) {
      showToast(e.message, true)
    }
  }

  const handleDeleteRelation = async (rt) => {
    if (!window.confirm(`Delete relation type "${rt.name}"? Existing links using it will also be removed.`)) return
    await deleteRelationType(rt.id)
    showToast(`Relation type "${rt.name}" deleted.`)
  }

  return (
    <Modal onClose={closeSettings} wide>
      <div className="modal-title">Settings</div>

      <div className="settings-tabs">
        <button
          className={`settings-tab${section === 'shortcuts' ? ' active' : ''}`}
          onClick={() => setSection('shortcuts')}
        >
          Shortcuts
        </button>
        <button
          className={`settings-tab${section === 'tags' ? ' active' : ''}`}
          onClick={() => setSection('tags')}
        >
          Tags
        </button>
        <button
          className={`settings-tab${section === 'relations' ? ' active' : ''}`}
          onClick={() => setSection('relations')}
        >
          Relations
        </button>
        <button
          className={`settings-tab${section === 'graph' ? ' active' : ''}`}
          onClick={() => setSection('graph')}
        >
          Graph
        </button>
        <button
          className={`settings-tab${section === 'jobs' ? ' active' : ''}`}
          onClick={() => setSection('jobs')}
        >
          Jobs
        </button>
      </div>

      {section === 'shortcuts' && (
        <>
          <div className="settings-hint">
            Press <kbd>T</kbd> to open the tag overlay, then a digit to apply.
          </div>
          <div className="settings-slot-list">
            {SLOTS.map((digit) => {
              const assignedId = (tagSlots ?? {})[digit] ?? null
              return (
                <div key={digit} className="settings-slot-row">
                  <span className="settings-slot-digit">{digit}</span>
                  <div className="settings-slot-select-wrap">
                    <select
                      value={assignedId ?? ''}
                      onChange={(e) => setTagSlot(digit, e.target.value ? Number(e.target.value) : null)}
                    >
                      <option value="">— fallback (tag #{digit}) —</option>
                      {tags.map((tag) => (
                        <option key={tag.id} value={tag.id}>{tag.name}</option>
                      ))}
                    </select>
                    {assignedId != null && (
                      <span
                        className="settings-slot-color"
                        style={{ background: tags.find((t) => t.id === assignedId)?.color ?? '#888' }}
                      />
                    )}
                  </div>
                  {assignedId != null && (
                    <button className="settings-slot-clear" onClick={() => setTagSlot(digit, null)} title="Clear slot">×</button>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}

      {section === 'tags' && (
        <>
          <div className="settings-tag-list">
            {tags.length === 0 && <div className="settings-hint">No tags yet.</div>}
            {tags.map((tag) => (
              <TagRow key={tag.id} tag={tag} onDelete={() => handleDeleteTag(tag)} />
            ))}
          </div>
          <div className="modal-divider" />
          <div className="settings-tag-create">
            <input
              type="color"
              value={newTagColor}
              onChange={(e) => setNewTagColor(e.target.value)}
              className="settings-tag-color-input"
            />
            <input
              type="text"
              placeholder="New tag name"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateTag()}
              className="settings-tag-name-input"
            />
            <button className="btn-secondary" onClick={handleCreateTag}>Create</button>
          </div>
        </>
      )}

      {section === 'relations' && (
        <>
          <div className="settings-hint">
            Relation types are used to link papers (e.g. "Cites", "Extends", "Contradicts").
          </div>
          <div className="settings-tag-list">
            {relationTypes.length === 0 && <div className="settings-hint">No relation types yet.</div>}
            {[...relationTypes].sort((a, b) => a.name.localeCompare(b.name)).map((rt) => (
              <RelationRow key={rt.id} rt={rt} onDelete={() => handleDeleteRelation(rt)} />
            ))}
          </div>
          <div className="modal-divider" />
          <div className="settings-tag-create">
            <input
              type="text"
              placeholder="New relation type (e.g. Cites, Extends)"
              value={newRelName}
              onChange={(e) => setNewRelName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateRelation()}
              className="settings-tag-name-input"
              style={{ flex: 1 }}
            />
            <button className="btn-secondary" onClick={handleCreateRelation}>Create</button>
          </div>
        </>
      )}

      {section === 'graph' && (
        <>
          <div className="settings-slot-list">
            <div className="settings-slot-row">
              <span className="adv-filter-label" style={{ minWidth: 70 }}>X Axis</span>
              <div className="settings-slot-select-wrap">
                <select value={graphXAxis} onChange={(e) => setGraphXAxis(e.target.value)}>
                  <option value="time">Published Date</option>
                  <option value="embedding">Embedding Layout</option>
                </select>
              </div>
            </div>
          </div>
          <div className="settings-hint">
            "Published Date" places papers chronologically on the X axis.
            "Embedding Layout" uses the first PCA component of the semantic embedding.
          </div>
        </>
      )}

      {section === 'jobs' && <JobQueuePanel />}

      <div className="modal-actions">
        <button className="btn-secondary" onClick={closeSettings}>Close</button>
      </div>
    </Modal>
  )
}
