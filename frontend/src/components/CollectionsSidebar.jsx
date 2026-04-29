import { useEffect, useRef, useState } from 'react'
import * as api from '../api'
import useStore from '../store'
import { formatCollectionExport, getCollectionExportFilename, getCollectionExportMeta } from '../utils/collectionExport'
import { downloadText } from '../utils/download'

function CollectionNode({ col, depth }) {
  const { collections, activeCollectionId, setActiveCollection, updateCollection, deleteCollection, showToast } =
    useStore()
  const children = collections.filter((c) => c.parent_id === col.id)
  const isActive = activeCollectionId === col.id
  const itemRef = useRef(null)
  const [expanded, setExpanded] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPosition, setMenuPosition] = useState(null)
  const [renaming, setRenaming] = useState(false)
  const [renameVal, setRenameVal] = useState(col.name)

  useEffect(() => {
    if (!menuOpen) return undefined

    const closeMenu = (event) => {
      if (event.target instanceof Node && itemRef.current?.contains(event.target)) return
      setMenuOpen(false)
    }
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }

    document.addEventListener('pointerdown', closeMenu, true)
    document.addEventListener('contextmenu', closeMenu, true)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    window.addEventListener('keydown', closeOnEscape)

    return () => {
      document.removeEventListener('pointerdown', closeMenu, true)
      document.removeEventListener('contextmenu', closeMenu, true)
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  const clampMenuPosition = (x, y) => ({
    x: Math.max(8, Math.min(x, window.innerWidth - 172)),
    y: Math.max(8, Math.min(y, window.innerHeight - 188)),
  })

  const openMenuAt = (x, y) => {
    setMenuPosition(clampMenuPosition(x, y))
    setMenuOpen(true)
  }

  const handleContextMenu = (event) => {
    event.preventDefault()
    event.stopPropagation()
    openMenuAt(event.clientX, event.clientY)
  }

  const handleMenuButtonClick = (event) => {
    event.stopPropagation()
    if (menuOpen) {
      setMenuOpen(false)
      return
    }

    const rect = event.currentTarget.getBoundingClientRect()
    openMenuAt(rect.right - 140, rect.bottom + 4)
  }

  const saveRename = async () => {
    setRenaming(false)
    if (renameVal.trim() && renameVal !== col.name) {
      await updateCollection(col.id, { name: renameVal.trim() })
    }
  }

  const handleExport = async (format) => {
    setMenuOpen(false)
    try {
      const meta = getCollectionExportMeta(format)
      if (format === 'biblatex') {
        const result = await api.exportBiblatex({ collectionId: col.id })
        if (!result.count) {
          showToast(`Collection "${col.name}" has no papers to export.`, true)
          return
        }
        downloadText(result.filename || getCollectionExportFilename(col, format), result.content || '', result.mime_type || meta.mimeType)
        showToast(`Exported ${result.count} papers as ${meta.label}.`)
        return
      }

      const response = await api.getPapers('', col.id)
      const papers = response.papers ?? []
      if (papers.length === 0) {
        showToast(`Collection "${col.name}" has no papers to export.`, true)
        return
      }

      const text = formatCollectionExport(papers, format)
      downloadText(getCollectionExportFilename(col, format), text, meta.mimeType)
      showToast(`Exported ${papers.length} papers as ${meta.label}.`)
    } catch (error) {
      showToast(error?.message || 'Failed to export collection.', true)
    }
  }

  return (
    <div>
      <div
        ref={itemRef}
        className={`collection-item${isActive ? ' active' : ''}`}
        style={{ paddingLeft: depth * 12 + 10 }}
        onClick={() => setActiveCollection(isActive ? null : col.id)}
        onContextMenu={handleContextMenu}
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
          onClick={handleMenuButtonClick}
          title="Options"
        >⋯</button>
        {menuOpen && (
          <div
            className="col-menu"
            style={menuPosition ? { position: 'fixed', left: menuPosition.x, top: menuPosition.y, right: 'auto' } : undefined}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="col-menu-item" onClick={() => handleExport('plain')}>Export plain</div>
            <div className="col-menu-item" onClick={() => handleExport('biblatex')}>Export BibLaTeX</div>
            <div className="col-menu-separator" />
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

function timeAgo(iso) {
  const secs = Math.floor((Date.now() - new Date(iso)) / 1000)
  if (secs < 60) return 'just now'
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`
  return `${Math.floor(secs / 86400)}d ago`
}

export default function CollectionsSidebar({ width }) {
  const { collections, activeCollectionId, setActiveCollection, createCollection, openSettings, recentOpens } = useStore()
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState('#6366f1')
  const [recentOpen, setRecentOpen] = useState(true)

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

      <div className="sidebar-scroll">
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

        {recentOpens.length > 0 && (
          <div className="recent-section">
            <div className="recent-header" onClick={() => setRecentOpen((v) => !v)}>
              <span className="recent-toggle">{recentOpen ? '▾' : '▸'}</span>
              Recent
            </div>
            {recentOpen && recentOpens.map((entry, i) => (
              <a
                key={i}
                className="recent-item"
                href={entry.url}
                target="_blank"
                rel="noreferrer"
                title={entry.title}
              >
                <span className={`recent-badge ${entry.type}`}>{entry.type === 'pdf' ? 'PDF' : 'Web'}</span>
                <span className="recent-title">{entry.title}</span>
                <span className="recent-time">{timeAgo(entry.openedAt)}</span>
              </a>
            ))}
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        <button className="sidebar-settings-btn" onClick={openSettings} title="Settings">
          ⚙ Settings
        </button>
      </div>
    </div>
  )
}
