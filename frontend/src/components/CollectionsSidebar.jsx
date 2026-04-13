import { useState } from 'react'
import useStore from '../store'

function CollectionNode({ col, depth }) {
  const { collections, activeCollectionId, setActiveCollection, updateCollection, deleteCollection, showToast } =
    useStore()
  const children = collections.filter((c) => c.parent_id === col.id)
  const isActive = activeCollectionId === col.id
  const [expanded, setExpanded] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [renameVal, setRenameVal] = useState(col.name)

  const saveRename = async () => {
    setRenaming(false)
    if (renameVal.trim() && renameVal !== col.name) {
      await updateCollection(col.id, { name: renameVal.trim() })
    }
  }

  return (
    <div>
      <div
        className={`collection-item${isActive ? ' active' : ''}`}
        style={{ paddingLeft: depth * 12 + 10 }}
        onClick={() => setActiveCollection(isActive ? null : col.id)}
      >
        {children.length > 0 && (
          <span
            className="col-expand"
            onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v) }}
          >
            {expanded ? '▾' : '▸'}
          </span>
        )}
        <span className="col-dot" style={{ background: col.color }} />
        {renaming ? (
          <input
            className="col-rename-input"
            value={renameVal}
            onChange={(e) => setRenameVal(e.target.value)}
            onBlur={saveRename}
            onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRenaming(false) }}
            onClick={(e) => e.stopPropagation()}
            autoFocus
          />
        ) : (
          <span className="col-name">{col.name}</span>
        )}
        <button
          className="col-menu-btn"
          onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v) }}
          title="Options"
        >⋯</button>
        {menuOpen && (
          <div className="col-menu" onClick={(e) => e.stopPropagation()}>
            <div className="col-menu-item" onClick={() => { setRenaming(true); setMenuOpen(false) }}>Rename</div>
            <div
              className="col-menu-item danger"
              onClick={async () => {
                setMenuOpen(false)
                if (window.confirm(`Delete collection "${col.name}"? Papers will not be deleted.`)) {
                  await deleteCollection(col.id)
                  showToast('Collection deleted.')
                }
              }}
            >Delete</div>
          </div>
        )}
      </div>
      {expanded && children.map((child) => (
        <CollectionNode key={child.id} col={child} depth={depth + 1} />
      ))}
    </div>
  )
}

export default function CollectionsSidebar({ width }) {
  const { collections, activeCollectionId, setActiveCollection, createCollection } = useStore()
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState('#6366f1')

  const roots = collections.filter((c) => !c.parent_id)

  const submitCreate = async () => {
    if (!newName.trim()) return
    await createCollection(newName.trim(), newColor)
    setNewName('')
    setNewColor('#6366f1')
    setCreating(false)
  }

  return (
    <div id="collections-sidebar" style={{ width }}>
      <div className="sidebar-header">Collections</div>

      <div
        className={`collection-item all-papers${activeCollectionId === null ? ' active' : ''}`}
        onClick={() => setActiveCollection(null)}
      >
        <span className="col-all-icon">⊟</span>
        <span className="col-name">All Papers</span>
      </div>

      {roots.map((col) => (
        <CollectionNode key={col.id} col={col} depth={0} />
      ))}

      {creating ? (
        <div className="col-create-row">
          <input
            className="col-create-input"
            placeholder="Collection name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submitCreate(); if (e.key === 'Escape') setCreating(false) }}
            autoFocus
          />
          <input
            type="color"
            value={newColor}
            onChange={(e) => setNewColor(e.target.value)}
            className="col-create-color"
          />
          <button className="col-create-ok" onClick={submitCreate}>✓</button>
          <button className="col-create-cancel" onClick={() => setCreating(false)}>✕</button>
        </div>
      ) : (
        <button className="col-add-btn" onClick={() => setCreating(true)}>+ New Collection</button>
      )}
    </div>
  )
}
