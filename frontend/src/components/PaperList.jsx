import { useMemo, useEffect, useRef } from 'react'
import useStore, { filterPapers } from '../store'
import { COLUMN_DEFS } from '../constants'

function TagChip({ tag }) {
  return (
    <span
      className="tag-chip"
      style={{ background: tag.color + '33', color: tag.color }}
    >
      {tag.name}
    </span>
  )
}

function SelectBox({ checked, onChange, title }) {
  return (
    <input
      type="checkbox"
      className="paper-select-box"
      checked={checked}
      title={title}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
    />
  )
}

function ListItem({ paper }) {
  const { selectedId, selectedIds, selectPaper, papers, filterMode, filterTagId, activeCollectionId } = useStore()
  const isSelected = selectedIds.includes(paper.id)
  const ref = useRef(null)
  const orderedIds = filterPapers(papers, { filterMode, filterTagId, activeCollectionId }).map((p) => p.id)

  useEffect(() => {
    if (paper.id === selectedId) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [paper.id, selectedId])

  const handleClick = (e) => {
    selectPaper(paper.id, {
      range: e.shiftKey,
      toggle: e.metaKey || e.ctrlKey,
      orderedIds,
    })
  }

  return (
    <div
      ref={ref}
      className={`paper-item${paper.read ? ' read' : ''}${isSelected ? ' selected' : ''}`}
      data-id={paper.id}
      onClick={handleClick}
    >
      <div className="paper-item-select">
        <SelectBox
          checked={isSelected}
          title={isSelected ? 'Deselect paper' : 'Select paper'}
          onChange={() => selectPaper(paper.id, { toggle: true, orderedIds })}
        />
      </div>
      <div className="paper-item-title">{paper.title}</div>
      <div className="paper-item-meta">
        {paper.read && <span className="read-dot" />}
        <span>{paper.published_date || paper.arxiv_id}</span>
        {paper.tags.map((t) => <TagChip key={t.id} tag={t} />)}
      </div>
    </div>
  )
}

function TableView({ papers }) {
  const { selectedId, selectedIds, selectPaper, selectAllPapers, setSelectedIds, visibleCols, columnWidths, sortCol, sortDir, setSort, setColumnWidth } = useStore()

  const visibleDefs = COLUMN_DEFS.filter((c) => visibleCols.includes(c.id))

  const startResize = (col, event) => {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = columnWidths[col.id] ?? col.width

    const onMove = (moveEvent) => {
      const next = Math.max(col.minWidth ?? 60, startWidth + (moveEvent.clientX - startX))
      setColumnWidth(col.id, next)
    }

    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const sorted = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1
    return [...papers].sort((a, b) => {
      let av, bv
      switch (sortCol) {
        case 'title':   av = a.title.toLowerCase();               bv = b.title.toLowerCase(); break
        case 'authors': av = (a.authors[0] || '').toLowerCase();  bv = (b.authors[0] || '').toLowerCase(); break
        case 'date':    av = a.published_date || '';              bv = b.published_date || ''; break
        case 'added':   av = a.id;                               bv = b.id; break
        case 'citations': av = a.citation_count || 0;            bv = b.citation_count || 0; break
        default: return 0
      }
      return av < bv ? -dir : av > bv ? dir : 0
    })
  }, [papers, sortCol, sortDir])

  const sortedIds = sorted.map((item) => item.id)
  const allSelected = sortedIds.length > 0 && sortedIds.every((id) => selectedIds.includes(id))

  return (
    <table className="paper-table">
      <thead>
        <tr>
          <th style={{ width: '34px' }}>
            <SelectBox
              checked={allSelected}
              title={allSelected ? 'Clear current view selection' : 'Select all in current view'}
              onChange={() => (allSelected ? setSelectedIds([]) : selectAllPapers(sortedIds))}
            />
          </th>
          {visibleDefs.map((col) => (
            <th
              key={col.id}
              style={{ width: `${columnWidths[col.id] ?? col.width}px` }}
              className={col.sortable ? `sortable${sortCol === col.id ? ` sort-${sortDir}` : ''}` : ''}
              onClick={() => col.sortable && setSort(col.id)}
            >
              {col.label}
              <span className="col-resizer" onMouseDown={(e) => startResize(col, e)} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sorted.map((paper, index) => (
          <TableRow
            key={paper.id}
            paper={paper}
            rowIndex={index + 1}
            visibleDefs={visibleDefs}
            isSelected={selectedIds.includes(paper.id)}
            isFocused={paper.id === selectedId}
            onSelect={selectPaper}
            orderedIds={sortedIds}
          />
        ))}
      </tbody>
    </table>
  )
}

function TableRow({ paper, rowIndex, visibleDefs, isSelected, isFocused, onSelect, orderedIds }) {
  const ref = useRef(null)
  useEffect(() => {
    if (isFocused) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [isFocused])

  const handleClick = (e) => {
    onSelect(paper.id, {
      range: e.shiftKey,
      toggle: e.metaKey || e.ctrlKey,
      orderedIds,
    })
  }

  return (
    <tr
      ref={ref}
      className={`paper-item${paper.read ? ' read' : ''}${isSelected ? ' selected' : ''}`}
      data-id={paper.id}
      onClick={handleClick}
    >
      <td className="cell-select">
        <SelectBox
          checked={isSelected}
          title={isSelected ? 'Deselect paper' : 'Select paper'}
          onChange={() => onSelect(paper.id, { toggle: true, orderedIds })}
        />
      </td>
      {visibleDefs.map((col) => (
        <td key={col.id} className={`cell-${col.id}`}>
          <CellContent col={col} paper={paper} rowIndex={rowIndex} />
        </td>
      ))}
    </tr>
  )
}

function CellContent({ col, paper, rowIndex }) {
  switch (col.id) {
    case 'index':
      return <span>{rowIndex}</span>
    case 'read':
      return <span className={`read-indicator${paper.read ? ' is-read' : ''}`} title={paper.read ? 'Read' : 'Unread'} />
    case 'title':
      return <span title={paper.title}>{paper.title}</span>
    case 'authors': {
      const text = paper.authors.length === 0 ? '—'
        : paper.authors.length > 2 ? paper.authors[0] + ' et al.'
        : paper.authors.join(', ')
      return <span title={paper.authors.join(', ')}>{text}</span>
    }
    case 'date':
      return <span>{paper.published_date || '—'}</span>
    case 'added':
      return <span>{paper.added_date?.slice(0, 10) || '—'}</span>
    case 'citations':
      return <span>{paper.citation_count ?? 0}</span>
    case 'tags':
      return paper.tags.length
        ? paper.tags.map((t) => <span key={t.id} className="tag-chip" style={{ background: t.color + '33', color: t.color }}>{t.name}</span>)
        : <span>—</span>
    case 'arxiv_id':
      return <span>{paper.arxiv_id}</span>
    case 'notes': {
      const preview = paper.notes ? paper.notes.slice(0, 60) + (paper.notes.length > 60 ? '…' : '') : '—'
      return <span title={paper.notes || ''}>{preview}</span>
    }
    default: return null
  }
}

export default function PaperList() {
  const { papers, filterMode, filterTagId, activeCollectionId, viewMode } = useStore()

  const filtered = useMemo(
    () => filterPapers(papers, { filterMode, filterTagId, activeCollectionId }),
    [papers, filterMode, filterTagId, activeCollectionId]
  )

  if (!filtered.length) {
    return <div className="empty-list">No papers found.</div>
  }

  if (viewMode === 'table') {
    return <TableView papers={filtered} />
  }

  return filtered.map((p) => <ListItem key={p.id} paper={p} />)
}
