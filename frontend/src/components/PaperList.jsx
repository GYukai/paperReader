import { useMemo, useEffect, useRef, useState } from 'react'
import useStore, { filterPapers } from '../store'
import { COLUMN_DEFS } from '../constants'
import { noteDocFromPaper, noteDocPreviewText } from '../utils/noteBlocks'
import { getPaperIdentifierText, getPaperMetaLine } from '../utils/papers'

function formatSimilarity(value) {
  return value != null ? value.toFixed(4) : '—'
}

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
  const { selectedId, selectedIds, selectPaper, papers, filterMode, filterTagId, filterSurveyTopicId, activeCollectionId, openNotesModal } = useStore()
  const isSelected = selectedIds.includes(paper.id)
  const ref = useRef(null)
  const orderedIds = filterPapers(papers, { filterMode, filterTagId, filterSurveyTopicId, activeCollectionId }).map((p) => p.id)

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

  const handleDoubleClick = () => {
    selectPaper(paper.id, { orderedIds })
    openNotesModal(paper.id)
  }

  return (
    <div
      ref={ref}
      className={`paper-item${paper.read ? ' read' : ''}${isSelected ? ' selected' : ''}`}
      data-id={paper.id}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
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
        <span>{getPaperMetaLine(paper)}</span>
        {paper.tags.map((t) => <TagChip key={t.id} tag={t} />)}
        {paper.relation_types?.map((rt) => (
          <span key={rt.id} className="tag-chip relation-chip" style={{ background: rt.color + '22', color: rt.color, borderColor: rt.color + '55' }}>
            {rt.name}
          </span>
        ))}
        {paper.survey_topics?.map((topic) => (
          <span key={topic.id} className="tag-chip survey-topic-chip" style={{ background: topic.color + '22', color: topic.color, borderColor: topic.color + '66' }}>
            {topic.name}
          </span>
        ))}
      </div>
      {paper.topic_matches?.length > 0 && (
        <div className="paper-topic-matches">
          {paper.topic_matches.slice(0, 2).map((match) => (
            <div key={match.id} className="paper-topic-match">
              <span className="topic-match-dot" style={{ background: match.topic?.color || 'var(--accent)' }} />
              <span>{match.excerpt || 'Tagged note block'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function TableView({ papers }) {
  const {
    selectedId, selectedIds, selectPaper, selectAllPapers, setSelectedIds,
    visibleCols, columnWidths, sortCol, sortDir, setSort, setColumnWidth,
    toggleCol, reorderVisibleCols, similarView, addPaperRelation, showToast, openNotesModal,
  } = useStore()
  const [draggedColId, setDraggedColId] = useState(null)
  const [columnMenu, setColumnMenu] = useState(null)
  const suppressHeaderClickRef = useRef(false)

  const columnById = useMemo(() => new Map(COLUMN_DEFS.map((col) => [col.id, col])), [])
  const visibleDefs = useMemo(() => (
    visibleCols
      .map((id) => columnById.get(id))
      .filter(Boolean)
  ), [columnById, visibleCols])

  useEffect(() => {
    if (!columnMenu) return undefined
    const close = () => setColumnMenu(null)
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [columnMenu])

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

  const handleHeaderDragStart = (col, event) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', col.id)
    setDraggedColId(col.id)
  }

  const handleHeaderDrop = (targetCol, event) => {
    event.preventDefault()
    const sourceColId = event.dataTransfer.getData('text/plain') || draggedColId
    setDraggedColId(null)
    if (!sourceColId || sourceColId === targetCol.id) return
    suppressHeaderClickRef.current = true
    reorderVisibleCols(sourceColId, targetCol.id)
  }

  const openColumnMenu = (event) => {
    event.preventDefault()
    event.stopPropagation()
    setColumnMenu({ x: event.clientX, y: event.clientY })
  }

  const sorted = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1
    return [...papers].sort((a, b) => {
      let av, bv
      switch (sortCol) {
        case 'title':      av = a.title.toLowerCase();               bv = b.title.toLowerCase(); break
        case 'authors':    av = (a.authors[0] || '').toLowerCase();  bv = (b.authors[0] || '').toLowerCase(); break
        case 'date':       av = a.published_date || '';              bv = b.published_date || ''; break
        case 'added':      av = a.id;                               bv = b.id; break
        case 'citations':  av = a.citation_count || 0;              bv = b.citation_count || 0; break
        case 'raw_similarity': av = a.raw_similarity ?? -1;         bv = b.raw_similarity ?? -1; break
        case 'normalized_similarity': av = a.normalized_similarity ?? -1; bv = b.normalized_similarity ?? -1; break
        default: return 0
      }
      return av < bv ? -dir : av > bv ? dir : 0
    })
  }, [papers, sortCol, sortDir])

  const sortedIds = sorted.map((item) => item.id)
  const allSelected = sortedIds.length > 0 && sortedIds.every((id) => selectedIds.includes(id))
  const isRelatedPicker = similarView?.mode === 'add_related'

  const handleAddRelated = async (paper) => {
    if (!isRelatedPicker || paper.relation_exists) return
    try {
      const result = await addPaperRelation(similarView.referencePaper.id, similarView.relationType.id, paper.id)
      showToast(result.created ? `Added to ${similarView.relationType.name}.` : `Already in ${similarView.relationType.name}.`)
    } catch (error) {
      showToast(error.message, true)
    }
  }

  return (
    <>
      <table className="paper-table">
        <thead>
          <tr>
            <th style={{ width: '34px' }}>
              {!isRelatedPicker ? (
                <SelectBox
                  checked={allSelected}
                  title={allSelected ? 'Clear current view selection' : 'Select all in current view'}
                  onChange={() => (allSelected ? setSelectedIds([]) : selectAllPapers(sortedIds))}
                />
              ) : null}
            </th>
            {visibleDefs.map((col) => (
              <th
                key={col.id}
                style={{ width: `${columnWidths[col.id] ?? col.width}px` }}
                className={[
                  col.sortable ? `sortable${sortCol === col.id ? ` sort-${sortDir}` : ''}` : '',
                  'draggable-col',
                  draggedColId === col.id ? 'is-dragging' : '',
                ].filter(Boolean).join(' ')}
                draggable
                title="Drag to reorder columns"
                onDragStart={(e) => handleHeaderDragStart(col, e)}
                onDragOver={(e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                }}
                onDrop={(e) => handleHeaderDrop(col, e)}
                onDragEnd={() => setDraggedColId(null)}
                onContextMenu={openColumnMenu}
                onClick={() => {
                  if (suppressHeaderClickRef.current) {
                    suppressHeaderClickRef.current = false
                    return
                  }
                  if (col.sortable) setSort(col.id)
                }}
              >
                {col.label}
                <span className="col-resizer" draggable={false} onMouseDown={(e) => startResize(col, e)} />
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
              onAddRelated={handleAddRelated}
              isRelatedPicker={isRelatedPicker}
              onOpenNotes={openNotesModal}
            />
          ))}
        </tbody>
      </table>
      {columnMenu && (
        <div
          className="app-context-menu column-context-menu"
          style={{ left: columnMenu.x, top: columnMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="context-menu-title">Visible columns</div>
          {COLUMN_DEFS.map((col) => {
            const checked = visibleCols.includes(col.id)
            return (
              <button
                key={col.id}
                disabled={col.alwaysOn}
                onClick={() => {
                  if (!col.alwaysOn) toggleCol(col.id)
                }}
              >
                <span className="context-menu-check">{checked ? '✓' : ''}</span>
                <span>{col.id === 'read' ? 'Read status' : col.label}</span>
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}

function TableRow({ paper, rowIndex, visibleDefs, isSelected, isFocused, onSelect, orderedIds, onAddRelated, isRelatedPicker, onOpenNotes }) {
  const ref = useRef(null)
  useEffect(() => {
    if (isFocused) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [isFocused])

  const handleClick = (e) => {
    if (isRelatedPicker) {
      e.preventDefault()
      onAddRelated(paper)
      return
    }
    onSelect(paper.id, {
      range: e.shiftKey,
      toggle: e.metaKey || e.ctrlKey,
      orderedIds,
    })
  }

  const handleDoubleClick = () => {
    if (isRelatedPicker) return
    onSelect(paper.id, { orderedIds })
    onOpenNotes(paper.id)
  }

  return (
    <tr
      ref={ref}
      className={`paper-item${paper.read ? ' read' : ''}${isSelected ? ' selected' : ''}${paper.relation_exists ? ' relation-exists' : ''}`}
      data-id={paper.id}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
    >
      <td className="cell-select">
        {isRelatedPicker ? (
          <span className="cell-add-indicator">{paper.relation_exists ? '✓' : '+'}</span>
        ) : (
          <SelectBox
            checked={isSelected}
            title={isSelected ? 'Deselect paper' : 'Select paper'}
            onChange={() => onSelect(paper.id, { toggle: true, orderedIds })}
          />
        )}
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
    case 'raw_similarity':
      return <span>{formatSimilarity(paper.raw_similarity)}</span>
    case 'normalized_similarity':
      return <span>{formatSimilarity(paper.normalized_similarity)}</span>
    case 'read':
      return <span className={`read-indicator${paper.read ? ' is-read' : ''}`} title={paper.read ? 'Read' : 'Unread'} />
    case 'title':
      return (
        <span title={paper.title}>
          {paper.title}
          {paper.relation_exists ? <span className="cell-related-badge">Added</span> : null}
        </span>
      )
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
    case 'survey_topics':
      return paper.survey_topics?.length
        ? paper.survey_topics.map((topic) => <span key={topic.id} className="tag-chip survey-topic-chip" style={{ background: topic.color + '22', color: topic.color, borderColor: topic.color + '66' }}>{topic.name}</span>)
        : <span>—</span>
    case 'arxiv_id':
      return <span>{getPaperIdentifierText(paper) || '—'}</span>
    case 'notes': {
      const preview = noteDocPreviewText(noteDocFromPaper(paper), 60)
      return <span title={paper.notes || ''}>{preview || '—'}</span>
    }
    default: return null
  }
}

export default function PaperList() {
  const {
    papers, filterMode, filterTagId, filterSurveyTopicId, activeCollectionId, viewMode, similarView, closeSimilarView,
    filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin,
  } = useStore()

  const filtered = useMemo(
    () => filterPapers(papers, { filterMode, filterTagId, filterSurveyTopicId, activeCollectionId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin }),
    [papers, filterMode, filterTagId, filterSurveyTopicId, activeCollectionId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin]
  )

  if (similarView) {
    return (
      <>
        <div className="similar-view-banner">
          {similarView.mode === 'add_related' ? (
            <span>
              Add to <strong style={{ color: similarView.relationType.color }}>{similarView.relationType.name}</strong>:
              {' '}
              <strong>{similarView.referencePaper.title.length > 60 ? similarView.referencePaper.title.slice(0, 60) + '...' : similarView.referencePaper.title}</strong>
              {' '}· click a row to add related
            </span>
          ) : (
            <span>Similar to: <strong>{similarView.referencePaper.title.length > 60 ? similarView.referencePaper.title.slice(0, 60) + '...' : similarView.referencePaper.title}</strong></span>
          )}
          <button className="btn-secondary" onClick={closeSimilarView}>Back</button>
        </div>
        {similarView.isLoading ? (
          <div className="empty-list">Loading similar papers…</div>
        ) : similarView.error ? (
          <div className="empty-list">{similarView.error}</div>
        ) : filtered.length === 0 ? (
          <div className="empty-list">No similar papers found.</div>
        ) : (
          <TableView papers={filtered} />
        )}
      </>
    )
  }

  if (!filtered.length) {
    return <div className="empty-list">No papers found.</div>
  }

  if (viewMode === 'table') {
    return <TableView papers={filtered} />
  }

  return filtered.map((p) => <ListItem key={p.id} paper={p} />)
}
