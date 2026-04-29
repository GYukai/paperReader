import { useEffect, useMemo, useRef, useState } from 'react'
import * as api from '../api'
import useStore, { filterPapers } from '../store'
import Modal from './modals/Modal'
import { openInDefaultApp } from '../utils/native'

const WIDTH = 980
const HEIGHT = 560
const MARGIN = { top: 10, right: 10, bottom: 10, left: 10 }

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function scale(value, domainMin, domainMax, rangeMin, rangeMax) {
  if (domainMin === domainMax) return (rangeMin + rangeMax) / 2
  const t = (value - domainMin) / (domainMax - domainMin)
  return rangeMin + t * (rangeMax - rangeMin)
}

function inverseScale(value, rangeMin, rangeMax, domainMin, domainMax) {
  if (rangeMin === rangeMax) return domainMin
  const t = (value - rangeMin) / (rangeMax - rangeMin)
  return domainMin + t * (domainMax - domainMin)
}

function formatDateLabel(node) {
  return node.published_date || node.added_date?.slice(0, 10) || 'Unknown date'
}

function formatSimilarity(value) {
  return value != null ? value.toFixed(4) : '—'
}

function neutralColor() {
  return 'hsl(198 30% 72%)'
}

function similarityColor(normalizedSimilarity) {
  const t = clamp(normalizedSimilarity ?? 0, 0, 1)
  const emphasized = Math.pow(t, 0.62)
  const lightness = 93 - emphasized * 62
  const saturation = 22 + emphasized * 58
  return `hsl(198 ${saturation}% ${lightness}%)`
}

function linkColor(normalizedSimilarity) {
  const t = clamp(normalizedSimilarity, 0, 1)
  const emphasized = Math.pow(t, 0.62)
  const lightness = 93 - emphasized * 62
  const saturation = 22 + emphasized * 58
  return `hsl(198 ${saturation}% ${lightness}%)`
}

function linkOpacity(normalizedSimilarity) {
  return 0.15 + clamp(normalizedSimilarity, 0, 1) * 0.45
}

function nodeRadius(node, minCitation, maxCitation) {
  const citation = Math.max(0, node.citation_count ?? 0)
  if (maxCitation === minCitation) return 11
  const normalized = clamp((citation - minCitation) / (maxCitation - minCitation), 0, 1)
  return 6 + Math.sqrt(normalized) * 18
}

function separateNodes(nodes) {
  const adjusted = nodes.map((node) => ({ ...node, sx: node.cx, sy: node.cy }))
  const padding = 12

  for (let iteration = 0; iteration < 28; iteration += 1) {
    for (let i = 0; i < adjusted.length; i += 1) {
      for (let j = i + 1; j < adjusted.length; j += 1) {
        const a = adjusted[i]
        const b = adjusted[j]
        const dx = b.sx - a.sx
        const dy = b.sy - a.sy
        const dist = Math.hypot(dx, dy) || 0.0001
        const minDist = a.radius + b.radius + padding
        if (dist >= minDist) continue
        const push = (minDist - dist) / 2
        const ux = dx / dist
        const uy = dy / dist
        a.sx -= ux * push
        a.sy -= uy * push
        b.sx += ux * push
        b.sy += uy * push
      }
    }

    for (const node of adjusted) {
      node.sx += (node.cx - node.sx) * 0.1
      node.sy += (node.cy - node.sy) * 0.1
      node.sx = clamp(node.sx, MARGIN.left + node.radius, WIDTH - MARGIN.right - node.radius)
      node.sy = clamp(node.sy, MARGIN.top + node.radius, HEIGHT - MARGIN.bottom - node.radius)
    }
  }

  return adjusted
}

function lookupSimilarity(matrix, idA, idB) {
  const a = String(idA)
  const b = String(idB)
  return matrix[a]?.[b] ?? matrix[b]?.[a] ?? null
}

function normalizeScores(scores) {
  if (!scores.length) return []
  const low = Math.min(...scores)
  const high = Math.max(...scores)
  if (high === low) return scores.map(() => 1.0)
  return scores.map((s) => (s - low) / (high - low))
}

function truncateRelationLabel(label, maxLength = 26) {
  if (!label) return ''
  return label.length > maxLength ? `${label.slice(0, maxLength)}…` : label
}

function graphStateKey(graphView, collectionId) {
  const scopeId = collectionId ?? 0
  if (graphView.mode === 'paper') return `paper:${scopeId}:${graphView.paperId ?? 'none'}`
  return `scope:${scopeId}`
}

function polarToCartesian(cx, cy, radius, angleDeg) {
  const radians = (angleDeg - 90) * Math.PI / 180.0
  return {
    x: cx + radius * Math.cos(radians),
    y: cy + radius * Math.sin(radians),
  }
}

function describeArcPath(cx, cy, radius, startAngle, endAngle) {
  const start = polarToCartesian(cx, cy, radius, endAngle)
  const end = polarToCartesian(cx, cy, radius, startAngle)
  const largeArcFlag = endAngle - startAngle <= 180 ? 0 : 1
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArcFlag} 0 ${end.x} ${end.y}`
}

function linkKey(link) {
  return `${link.kind}-${link.id ?? `${link.source.id}-${link.target.id}`}`
}

function LinkNoteModal({ link, relationTypes, onClose, onSave, onDelete }) {
  const [value, setValue] = useState(link.description || '')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const relationType = relationTypes.find((item) => item.id === link.relation_type?.id) ?? link.relation_type

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave(value)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await onDelete()
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="modal-title">Link Note <span className="modal-subtitle">{relationType?.name || 'Relation'}</span></div>
      <div className="detail-section-label">
        {link.source.title} → {link.target.title}
      </div>
      <div className="citation-edit-form">
        <input
          type="text"
          value={value}
          placeholder="Short note shown on the graph link"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSave()
          }}
          autoFocus
        />
      </div>
      <div className="modal-actions">
        <button className="btn-danger" onClick={handleDelete} disabled={saving || deleting}>
          {deleting ? 'Deleting…' : 'Delete Link'}
        </button>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" onClick={handleSave} disabled={saving || deleting}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Modal>
  )
}

export default function GraphPanel({ graphView }) {
  const {
    papers, relationTypes, collections, activeCollectionId,
    closeGraph, selectPaper,
    filterMode, filterTagId, filterSurveyTopicId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax, filterSimilarityMin,
    setFilterSimilarityMin,
    graphXAxis: defaultGraphXAxis, setGraphXAxis: setDefaultGraphXAxis,
    graphYAxis: defaultGraphYAxis, setGraphYAxis: setDefaultGraphYAxis,
    graphViewStates, graphLinkFilters, setGraphLinkFilter, rememberGraphViewState,
    lastRelationTypeId, addPaperRelation, updatePaperRelation, removePaperRelation, openNotesModal, showToast,
  } = useStore()

  const collectionId = graphView.mode === 'scope' ? activeCollectionId : graphView.collectionId
  const graphKey = graphStateKey(graphView, collectionId)
  const rememberedState = graphViewStates[graphKey] ?? null
  const lastDragAtRef = useRef(0)

  const scopePapers = useMemo(
    () => filterPapers(papers, {
      filterMode,
      filterTagId,
      filterSurveyTopicId,
      activeCollectionId: collectionId,
      filterYearMin,
      filterYearMax,
      filterCitationMin,
      filterCitationMax,
    }),
    [papers, filterMode, filterTagId, filterSurveyTopicId, collectionId, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax]
  )

  const currentCollection = collections.find((item) => item.id === collectionId) ?? null
  const title = graphView.mode === 'paper'
    ? graphView.title
    : currentCollection?.name
      ? `${currentCollection.name} Graph`
      : 'All Papers Graph'

  const [graph, setGraph] = useState(null)
  const [error, setError] = useState(null)
  const [selectedId, setSelectedId] = useState(rememberedState?.selectedId ?? graphView.selectedPaperId ?? null)
  const [hoveredId, setHoveredId] = useState(null)
  const [zoom, setZoom] = useState(rememberedState?.zoom ?? 1)
  const [pan, setPan] = useState(rememberedState?.pan ?? { x: 0, y: 0 })
  const [dragState, setDragState] = useState(null)
  const [nodeDragState, setNodeDragState] = useState(null)
  const [graphXAxis, setGraphXAxis] = useState(rememberedState?.graphXAxis ?? defaultGraphXAxis)
  const [graphYAxis, setGraphYAxis] = useState(rememberedState?.graphYAxis ?? defaultGraphYAxis)
  const [manualYById, setManualYById] = useState({})
  const [editingLink, setEditingLink] = useState(null)
  const [activeLinkKey, setActiveLinkKey] = useState(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [addLinkMode, setAddLinkMode] = useState(false)
  const [pendingRelationTypeId, setPendingRelationTypeId] = useState(lastRelationTypeId ?? relationTypes[0]?.id ?? null)

  useEffect(() => {
    setSelectedId(rememberedState?.selectedId ?? graphView.selectedPaperId ?? null)
    setHoveredId(null)
    setZoom(rememberedState?.zoom ?? 1)
    setPan(rememberedState?.pan ?? { x: 0, y: 0 })
    setGraphXAxis(rememberedState?.graphXAxis ?? defaultGraphXAxis)
    setGraphYAxis(rememberedState?.graphYAxis ?? defaultGraphYAxis)
    setActiveLinkKey(null)
  }, [graphKey, graphView.selectedPaperId, rememberedState, defaultGraphXAxis, defaultGraphYAxis])

  useEffect(() => {
    rememberGraphViewState(graphKey, {
      selectedId,
      zoom,
      pan,
      graphXAxis,
      graphYAxis,
    })
  }, [graphKey, selectedId, zoom, pan, graphXAxis, graphYAxis, rememberGraphViewState])

  useEffect(() => {
    if (relationTypes.length === 0) {
      setPendingRelationTypeId(null)
      return
    }
    if (relationTypes.some((item) => item.id === pendingRelationTypeId)) return
    setPendingRelationTypeId(lastRelationTypeId ?? relationTypes[0].id)
  }, [relationTypes, pendingRelationTypeId, lastRelationTypeId])

  useEffect(() => {
    if (!editingLink) return undefined
    const handler = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setEditingLink(null)
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [editingLink])

  useEffect(() => {
    if (graphView.mode === 'scope' && scopePapers.length === 0) {
      setGraph({ nodes: [], similarity_matrix: {}, relation_links: [], collection_id: collectionId })
      setError(null)
      return
    }

    let active = true
    setGraph(null)
    setError(null)

    const request = graphView.mode === 'paper'
      ? api.getGraph(graphView.paperId, collectionId)
      : api.requestGraphSubset(scopePapers.map((paper) => paper.id), collectionId)

    request
      .then((data) => {
        if (!active) return
        setGraph(data)
        setManualYById(Object.fromEntries((data.nodes || [])
          .filter((node) => node.manual_y != null)
          .map((node) => [node.id, node.manual_y])))
      })
      .catch((e) => {
        if (!active) return
        setError(e.message)
      })

    return () => { active = false }
  }, [graphView.mode, graphView.paperId, scopePapers, collectionId, reloadNonce])

  // Keyboard shortcuts while graph workspace is open
  useEffect(() => {
    const handler = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return
      const node = selectedId != null ? graph?.nodes?.find((item) => item.id === selectedId) : null
      if (!node) return
      const { recordOpen } = useStore.getState()
      if (e.key === 'p' && node.pdf_url) {
        e.preventDefault()
        openInDefaultApp(node.pdf_url).then(() => recordOpen(node, 'pdf'))
      }
      if (e.key === 'Enter' && node.url) { e.preventDefault(); window.open(node.url, '_blank'); recordOpen(node, 'abstract') }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [selectedId, graph])

  const plotted = useMemo(() => {
    if (!graph?.nodes?.length) return null
    const nodes = graph.nodes
    const useTime = graphXAxis === 'time'
    const xs = nodes.map((node) => (useTime ? node.time_ordinal : node.embedding_x))
    const ys = nodes.map((node) => {
      if (graphYAxis === 'manual') return manualYById[node.id] ?? node.manual_y ?? node.embedding_y
      return node.embedding_y
    })
    const citations = nodes.map((node) => Math.max(0, node.citation_count ?? 0))
    const maxCitation = Math.max(...citations, 1)
    const minCitation = Math.min(...citations, 0)
    const xMin = Math.min(...xs)
    const xMax = Math.max(...xs)
    const yMin = Math.min(...ys)
    const yMax = Math.max(...ys)
    const plotWidth = WIDTH - MARGIN.left - MARGIN.right
    const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom

    return {
      maxCitation,
      minCitation,
      useTime,
      xMin,
      xMax,
      yMin,
      yMax,
      nodes: nodes.map((node) => {
        const graphY = graphYAxis === 'manual' ? manualYById[node.id] ?? node.manual_y ?? node.embedding_y : node.embedding_y
        return {
          ...node,
          graphY,
          radius: nodeRadius(node, minCitation, maxCitation),
          cx: scale(useTime ? node.time_ordinal : node.embedding_x, xMin, xMax, MARGIN.left, MARGIN.left + plotWidth),
          cy: scale(graphY, yMin, yMax, MARGIN.top + plotHeight, MARGIN.top),
        }
      }),
      plotWidth,
      plotHeight,
    }
  }, [graph, graphXAxis, graphYAxis, manualYById])

  const displayNodes = useMemo(
    () => (plotted ? separateNodes(plotted.nodes) : []),
    [plotted]
  )

  const filteredNodeIds = useMemo(() => {
    if (!plotted) return null
    const hasFilter = filterYearMin != null || filterYearMax != null || filterCitationMin != null || filterCitationMax != null
    if (!hasFilter && filterSimilarityMin == null) return null
    const ids = new Set()
    plotted.nodes.forEach((node) => {
      if (filterYearMin != null || filterYearMax != null) {
        const year = node.published_date ? parseInt(node.published_date.slice(0, 4), 10) : null
        if (year == null) return
        if (filterYearMin != null && year < filterYearMin) return
        if (filterYearMax != null && year > filterYearMax) return
      }
      if (filterCitationMin != null && (node.citation_count ?? 0) < filterCitationMin) return
      if (filterCitationMax != null && (node.citation_count ?? 0) > filterCitationMax) return
      ids.add(node.id)
    })
    return ids
  }, [plotted, filterYearMin, filterYearMax, filterCitationMin, filterCitationMax])

  const selectionData = useMemo(() => {
    if (!graph?.similarity_matrix || !displayNodes.length) {
      return { nodeAttrs: new Map(), similarityLinks: [] }
    }
    const matrix = graph.similarity_matrix
    const nodeAttrs = new Map()

    if (selectedId == null) {
      displayNodes.forEach((node) => {
        nodeAttrs.set(node.id, { raw_similarity: null, normalized_similarity: null, is_selected: false })
      })
      return { nodeAttrs, similarityLinks: [] }
    }

    const otherNodes = []
    displayNodes.forEach((node) => {
      if (node.id === selectedId) return
      const sim = lookupSimilarity(matrix, selectedId, node.id)
      otherNodes.push({ id: node.id, raw: sim })
    })

    const normalized = normalizeScores(otherNodes.filter((item) => item.raw != null).map((item) => item.raw))
    let normIdx = 0
    const normMap = new Map()
    otherNodes.forEach((item) => {
      if (item.raw != null) normMap.set(item.id, normalized[normIdx++])
    })

    nodeAttrs.set(selectedId, { raw_similarity: 1.0, normalized_similarity: 1.0, is_selected: true })
    otherNodes.forEach((item) => {
      nodeAttrs.set(item.id, {
        raw_similarity: item.raw,
        normalized_similarity: normMap.get(item.id) ?? null,
        is_selected: false,
      })
    })

    const withSim = otherNodes.filter((item) => item.raw != null).sort((a, b) => b.raw - a.raw)
    const topCount = Math.max(2, Math.floor(withSim.length / 4))
    const topEntries = withSim.slice(0, topCount)
    const linkNorms = normalizeScores(topEntries.map((item) => item.raw))

    const similarityLinks = topEntries.map((item, index) => ({
      source: selectedId,
      target: item.id,
      kind: 'similarity',
      label: 'Similarity',
      raw_similarity: item.raw,
      normalized_similarity: linkNorms[index],
    }))

    return { nodeAttrs, similarityLinks }
  }, [graph, displayNodes, selectedId])

  const relationLinks = useMemo(() => {
    if (!graph?.relation_links?.length || !displayNodes.length) return []
    const nodeById = new Map(displayNodes.map((node) => [node.id, node]))
    return graph.relation_links
      .map((link) => {
        const source = nodeById.get(link.source)
        const target = nodeById.get(link.target)
        if (!source || !target) return null
        return {
          ...link,
          source,
          target,
        }
      })
      .filter(Boolean)
  }, [graph, displayNodes])

  const allLinks = useMemo(() => {
    const nodeById = new Map(displayNodes.map((node) => [node.id, node]))
    const similarityLinks = selectionData.similarityLinks
      .map((link) => ({
        ...link,
        source: nodeById.get(link.source),
        target: nodeById.get(link.target),
      }))
      .filter((link) => link.source && link.target)
    return [...similarityLinks, ...relationLinks]
  }, [selectionData, relationLinks, displayNodes])

  const linkGroups = useMemo(() => {
    const groups = []
    if (allLinks.some((link) => link.kind === 'similarity')) {
      groups.push({ id: 'similarity', label: 'Similarity', color: '#10688e' })
    }
    const seenRelationTypes = new Set()
    allLinks.forEach((link) => {
      if (link.kind !== 'relation' || !link.relation_type || seenRelationTypes.has(link.relation_type.id)) return
      seenRelationTypes.add(link.relation_type.id)
      groups.push({
        id: `relation:${link.relation_type.id}`,
        label: link.relation_type.name,
        color: link.relation_type.color,
      })
    })
    return groups
  }, [allLinks])

  useEffect(() => {
    linkGroups.forEach((group) => {
      if (graphLinkFilters[group.id] == null) setGraphLinkFilter(group.id, true)
    })
  }, [linkGroups, graphLinkFilters, setGraphLinkFilter])

  const visibleLinks = useMemo(
    () => allLinks.filter((link) => {
      if (link.kind === 'similarity') return graphLinkFilters.similarity ?? true
      return graphLinkFilters[`relation:${link.relation_type?.id}`] ?? true
    }),
    [allLinks, graphLinkFilters]
  )

  const hovered = displayNodes.find((node) => node.id === hoveredId) ?? null
  const hoveredAttrs = hovered ? selectionData.nodeAttrs.get(hovered.id) : null
  const activeLink = activeLinkKey
    ? visibleLinks.find((link) => linkKey(link) === activeLinkKey) ?? null
    : null

  const labeledIds = new Set(
    displayNodes
      .slice()
      .sort((a, b) => {
        const aSelected = selectionData.nodeAttrs.get(a.id)?.is_selected ? 1 : 0
        const bSelected = selectionData.nodeAttrs.get(b.id)?.is_selected ? 1 : 0
        if (bSelected !== aSelected) return bSelected - aSelected
        const aSim = selectionData.nodeAttrs.get(a.id)?.raw_similarity ?? 0
        const bSim = selectionData.nodeAttrs.get(b.id)?.raw_similarity ?? 0
        return bSim - aSim
      })
      .slice(0, Math.min(displayNodes.length, Math.round(8 + (zoom - 1) * 8)))
      .map((node) => node.id)
  )
  if (hovered) labeledIds.add(hovered.id)

  const updateZoom = (nextZoom) => {
    setZoom(clamp(nextZoom, 0.25, 8))
  }

  const zoomAroundPoint = (nextZoom, point) => {
    const clampedZoom = clamp(nextZoom, 0.25, 8)
    setPan((currentPan) => {
      if (zoom === clampedZoom) return currentPan
      const center = { x: WIDTH / 2, y: HEIGHT / 2 }
      return {
        x: point.x - center.x - (clampedZoom / zoom) * (point.x - currentPan.x - center.x),
        y: point.y - center.y - (clampedZoom / zoom) * (point.y - currentPan.y - center.y),
      }
    })
    setZoom(clampedZoom)
  }

  const projectX = (x) => WIDTH / 2 + (x - WIDTH / 2) * zoom + pan.x
  const projectY = (y) => HEIGHT / 2 + (y - HEIGHT / 2) * zoom + pan.y
  const unprojectY = (y) => HEIGHT / 2 + (y - pan.y - HEIGHT / 2) / zoom
  const scaledRadius = (radius) => radius * (1 + (zoom - 1) * 0.32)

  const relationLabelGeometry = (link) => {
    const x1 = projectX(link.source.sx)
    const y1 = projectY(link.source.sy)
    const x2 = projectX(link.target.sx)
    const y2 = projectY(link.target.sy)
    const dx = x2 - x1
    const dy = y2 - y1
    const length = Math.hypot(dx, dy) || 1
    const normalX = -dy / length
    const normalY = dx / length
    const angle = Math.atan2(dy, dx) * 180 / Math.PI
    const adjustedAngle = angle > 90 || angle < -90 ? angle + 180 : angle
    const label = truncateRelationLabel(link.label || '')
    const width = Math.max(54, label.length * 6.6 + 16)
    return {
      label,
      angle: adjustedAngle,
      x: (x1 + x2) / 2 + normalX * 10,
      y: (y1 + y2) / 2 + normalY * 10,
      width,
    }
  }

  const getNodeColor = (node) => {
    const attrs = selectionData.nodeAttrs.get(node.id)
    if (!attrs || attrs.is_selected) return attrs?.is_selected ? '#f59e0b' : neutralColor()
    if (attrs.normalized_similarity != null) return similarityColor(attrs.normalized_similarity)
    return neutralColor()
  }

  const getNodeTagRing = (node, radius, x, y) => {
    if (!node.tags?.length) return null
    if (node.tags.length === 1) {
      return (
        <circle
          cx={x}
          cy={y}
          r={radius + 4}
          className="graph-node-tag-ring"
          stroke={node.tags[0].color}
        />
      )
    }

    const segmentRadius = radius + 4
    const segmentAngle = 360 / node.tags.length
    return node.tags.map((tag, index) => {
      const startAngle = -90 + index * segmentAngle + 2
      const endAngle = startAngle + segmentAngle - 4
      return (
        <path
          key={tag.id}
          d={describeArcPath(x, y, segmentRadius, startAngle, endAngle)}
          className="graph-node-tag-segment"
          stroke={tag.color}
        />
      )
    })
  }

  const reloadGraph = () => setReloadNonce((value) => value + 1)

  const handleNodeClick = async (node) => {
    if (Date.now() - lastDragAtRef.current < 180) return
    setActiveLinkKey(null)

    if (addLinkMode && selectedId != null && pendingRelationTypeId != null && selectedId !== node.id) {
      try {
        await addPaperRelation(selectedId, pendingRelationTypeId, node.id)
        setAddLinkMode(false)
        showToast('Graph link added.')
        reloadGraph()
      } catch (error) {
        showToast(error.message, true)
      }
      return
    }

    if (node.id === selectedId) {
      setSelectedId(null)
      return
    }
    selectPaper(node.id)
    setSelectedId(node.id)
    setHoveredId(node.id)
  }

  const handleNodeDoubleClick = (node) => {
    selectPaper(node.id)
    setSelectedId(node.id)
    setHoveredId(node.id)
    openNotesModal(node.id)
  }

  const startPan = (event) => {
    if (nodeDragState) return
    if (event.button !== 0) return
    if (event.target.closest('.graph-node') || event.target.closest('.graph-link-interactive')) return
    event.preventDefault()
    setDragState({
      startX: event.clientX,
      startY: event.clientY,
      originPan: pan,
    })
  }

  const startNodeDrag = (event, node) => {
    if (graphYAxis !== 'manual' || !plotted) return
    event.preventDefault()
    event.stopPropagation()
    setNodeDragState({
      nodeId: node.id,
      moved: false,
    })
  }

  const movePan = (event) => {
    if (nodeDragState && plotted) {
      const svgRect = event.currentTarget.getBoundingClientRect()
      const localY = ((event.clientY - svgRect.top) / svgRect.height) * HEIGHT
      const graphY = unprojectY(localY)
      const nextManualY = inverseScale(
        graphY,
        MARGIN.top + plotted.plotHeight,
        MARGIN.top,
        plotted.yMin,
        plotted.yMax
      )
      setManualYById((current) => ({ ...current, [nodeDragState.nodeId]: nextManualY }))
      setNodeDragState((current) => current ? { ...current, moved: true } : current)
      return
    }

    if (!dragState) return
    const deltaX = event.clientX - dragState.startX
    const deltaY = event.clientY - dragState.startY
    setPan({
      x: dragState.originPan.x + deltaX,
      y: dragState.originPan.y + deltaY,
    })
  }

  const endPan = async () => {
    if (nodeDragState) {
      const draggedId = nodeDragState.nodeId
      const didMove = nodeDragState.moved
      setNodeDragState(null)
      if (!didMove) return
      lastDragAtRef.current = Date.now()
      try {
        await api.updateGraphManualY(draggedId, manualYById[draggedId], collectionId)
      } catch (error) {
        showToast(error.message, true)
      }
      return
    }
    setDragState(null)
  }

  const handleWheel = (event) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const point = {
      x: ((event.clientX - rect.left) / rect.width) * WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
    }
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
    zoomAroundPoint(zoom * factor, point)
  }

  return (
    <div id="graph-panel">
      <div className="graph-workspace-header">
        <div className="graph-workspace-title">
          Relation Graph <span className="modal-subtitle">{title}</span>
        </div>
        <button className="btn-secondary" onClick={closeGraph}>Back To Papers</button>
      </div>

      {!graph && !error && <div className="graph-empty-hint">Building semantic graph…</div>}
      {error && <div className="graph-empty-hint is-error">{error}</div>}
      {graph?.nodes?.length === 0 && !error && (
        <div className="graph-empty-hint">No visible papers to graph in this scope.</div>
      )}

      {plotted && (
        <div className="graph-shell graph-shell-embedded">
          <div className="graph-canvas-wrap">
            <div className="graph-overlay graph-overlay-top">
              <div className="graph-controls">
                <button className="btn-secondary" onClick={() => updateZoom(zoom / 1.25)}>-</button>
                <span className="graph-zoom-label">Zoom {zoom.toFixed(1)}x</span>
                <button className="btn-secondary" onClick={() => updateZoom(zoom * 1.25)}>+</button>
                <button className="btn-secondary" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }}>Reset</button>
                {selectedId != null && (
                  <>
                    <span className="graph-zoom-label" style={{ marginLeft: 8 }}>Sim ≥</span>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      className="graph-sim-slider"
                      value={filterSimilarityMin ?? 0}
                      onChange={(e) => setFilterSimilarityMin(parseFloat(e.target.value) || null)}
                    />
                    <span className="graph-zoom-label">{filterSimilarityMin != null ? filterSimilarityMin.toFixed(2) : '—'}</span>
                  </>
                )}
              </div>
              <div className="graph-controls graph-relation-controls">
                <button
                  className={`btn-secondary${addLinkMode ? ' active' : ''}`}
                  onClick={() => setAddLinkMode((value) => !value)}
                >
                  {addLinkMode ? 'Link Mode On' : 'Add Link'}
                </button>
                <select
                  className="graph-axis-select"
                  value={pendingRelationTypeId ?? ''}
                  onChange={(e) => setPendingRelationTypeId(parseInt(e.target.value, 10) || null)}
                  disabled={relationTypes.length === 0}
                >
                  {relationTypes.length === 0 && <option value="">No relation types</option>}
                  {relationTypes.map((relationType) => (
                    <option key={relationType.id} value={relationType.id}>{relationType.name}</option>
                  ))}
                </select>
                {addLinkMode && (
                  <span className="graph-zoom-label">
                    {selectedId != null ? 'Click another node to connect it.' : 'Select a source node first.'}
                  </span>
                )}
              </div>
              <div className="graph-legend">
                <span>
                  <strong>X:</strong>{' '}
                  <select
                    className="graph-axis-select"
                    value={graphXAxis}
                    onChange={(e) => {
                      setGraphXAxis(e.target.value)
                      setDefaultGraphXAxis(e.target.value)
                    }}
                  >
                    <option value="time">Published Date</option>
                    <option value="embedding">Embedding</option>
                  </select>
                </span>
                <span>
                  <strong>Y:</strong>{' '}
                  <select
                    className="graph-axis-select"
                    value={graphYAxis}
                    onChange={(e) => {
                      setGraphYAxis(e.target.value)
                      setDefaultGraphYAxis(e.target.value)
                    }}
                  >
                    <option value="embedding">Embedding</option>
                    <option value="manual">Manual</option>
                  </select>
                </span>
                <span><strong>Size:</strong> citation count</span>
                <span><strong>Tag Ring:</strong> paper tags</span>
                <span><strong>Node Color:</strong> {selectedId != null ? 'normalized similarity' : 'neutral (click a node)'}</span>
              </div>
            </div>
            <div className="graph-overlay graph-overlay-bottom">
              <div className="graph-link-filters">
                {linkGroups.map((group) => (
                  <button
                    key={group.id}
                    className={`graph-link-filter${graphLinkFilters[group.id] ? ' active' : ''}`}
                    onClick={() => setGraphLinkFilter(group.id, !(graphLinkFilters[group.id] ?? true))}
                  >
                    <span className="graph-link-filter-dot" style={{ background: group.color }} />
                    <span>{group.label}</span>
                  </button>
                ))}
              </div>
              <div className="graph-similarity-legend">
                <span className="graph-similarity-label">Normalized similarity</span>
                <div className="graph-similarity-gradient" />
                <span className="graph-similarity-value">0.0000</span>
                <span className="graph-similarity-value">1.0000</span>
              </div>
            </div>
            {hovered && (
              <div className="graph-overlay graph-overlay-inspector">
                <div className="graph-inspector">
                  <div className="graph-inspector-title">
                    {hovered.title}
                    {hoveredAttrs?.is_selected ? ' (selected)' : ''}
                  </div>
                  <div className="graph-inspector-meta">
                    {formatDateLabel(hovered)} · {hovered.citation_count ?? 0} citations
                    {hoveredAttrs?.raw_similarity != null && <> · raw {formatSimilarity(hoveredAttrs.raw_similarity)} · norm {formatSimilarity(hoveredAttrs.normalized_similarity)}</>}
                  </div>
                  {hovered.tags?.length > 0 && (
                    <div className="graph-inspector-note">
                      Tags: {hovered.tags.map((tag) => tag.name).join(' · ')}
                    </div>
                  )}
                  {visibleLinks.some((link) => link.source.id === hovered.id || link.target.id === hovered.id) && (
                    <div className="graph-inspector-note">
                      Visible links:
                      {' '}
                      {visibleLinks
                        .filter((link) => link.source.id === hovered.id || link.target.id === hovered.id)
                        .map((link) => {
                          if (link.kind === 'similarity') return 'Similarity'
                          if (link.description) return `${link.relation_type?.name}: ${link.description}`
                          return link.relation_type?.name
                        })
                        .join(' · ')}
                    </div>
                  )}
                  <div className="graph-inspector-note">
                    {graphYAxis === 'manual'
                      ? 'Drag a node vertically to store its Y position for this collection graph.'
                      : 'Switch Y to Manual if you want to place nodes and keep those positions.'}
                  </div>
                  {activeLink?.kind === 'relation' && (
                    <div className="graph-inspector-note">
                      Active link: {activeLink.relation_type?.name}
                      {activeLink.description ? ` · ${activeLink.description}` : ' · double-click to edit or delete it'}
                    </div>
                  )}
                </div>
              </div>
            )}
            <svg
              className={`paper-graph is-pannable${dragState || nodeDragState ? ' is-dragging' : ''}`}
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              role="img"
              aria-label="Paper graph view"
              onMouseDown={startPan}
              onMouseMove={movePan}
              onMouseUp={endPan}
              onMouseLeave={endPan}
              onWheel={handleWheel}
            >
              <defs>
                <clipPath id="graph-clip">
                  <rect x="0" y="0" width={WIDTH} height={HEIGHT} rx="12" />
                </clipPath>
              </defs>
              <rect x="0" y="0" width={WIDTH} height={HEIGHT} rx="12" fill="var(--bg3)" />
              <rect
                x={MARGIN.left}
                y={MARGIN.top}
                width={WIDTH - MARGIN.left - MARGIN.right}
                height={HEIGHT - MARGIN.top - MARGIN.bottom}
                className="graph-range-box"
              />
              <g clipPath="url(#graph-clip)">
                {visibleLinks.map((link) => {
                  const key = linkKey(link)
                  const isRelation = link.kind === 'relation'
                  const isActive = activeLinkKey === key
                  const labelBox = isRelation ? relationLabelGeometry(link) : null
                  const x1 = projectX(link.source.sx)
                  const y1 = projectY(link.source.sy)
                  const x2 = projectX(link.target.sx)
                  const y2 = projectY(link.target.sy)
                  return (
                    <g
                      key={key}
                      className={`graph-link-interactive${isActive ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveLinkKey(key)}
                      onClick={(event) => {
                        event.stopPropagation()
                        setActiveLinkKey(key)
                      }}
                      onDoubleClick={() => {
                        if (link.kind === 'relation') setEditingLink(link)
                      }}
                    >
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        className="graph-link-hitbox"
                      />
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        className={`graph-link${isActive ? ' is-active' : ''}`}
                        stroke={link.kind === 'similarity' ? linkColor(link.normalized_similarity) : link.relation_type?.color ?? 'var(--accent)'}
                        strokeOpacity={link.kind === 'similarity' ? linkOpacity(link.normalized_similarity) : 0.9}
                        strokeWidth={link.kind === 'similarity' ? 1 + (link.normalized_similarity ?? 0) * 1.5 : 3}
                      />
                      {labelBox?.label && (
                        <g
                          className={`graph-link-label-group${isActive ? ' is-active' : ''}`}
                          transform={`translate(${labelBox.x} ${labelBox.y}) rotate(${labelBox.angle})`}
                        >
                          <rect
                            className="graph-link-label-bg"
                            x={-labelBox.width / 2}
                            y={-9}
                            width={labelBox.width}
                            height={18}
                            rx="9"
                          />
                          <text className="graph-link-label" textAnchor="middle" dy="0.35em">
                            {labelBox.label}
                          </text>
                        </g>
                      )}
                    </g>
                  )
                })}

                {displayNodes.map((node) => {
                  const radius = scaledRadius(node.radius)
                  const x = projectX(node.sx)
                  const y = projectY(node.sy)
                  const attrs = selectionData.nodeAttrs.get(node.id)
                  const isSelected = attrs?.is_selected ?? false
                  const yearCitOk = filteredNodeIds == null || filteredNodeIds.has(node.id)
                  const simOk = filterSimilarityMin == null || attrs?.normalized_similarity == null || attrs.normalized_similarity >= filterSimilarityMin || isSelected
                  const dimmed = !yearCitOk || !simOk
                  return (
                    <g
                      key={node.id}
                      className="graph-node"
                      style={dimmed ? { opacity: 0.15, pointerEvents: 'none' } : undefined}
                      onMouseEnter={() => setHoveredId(node.id)}
                      onClick={() => handleNodeClick(node)}
                      onDoubleClick={() => handleNodeDoubleClick(node)}
                    >
                      <circle
                        cx={x}
                        cy={y}
                        r={radius}
                        fill={getNodeColor(node)}
                        className={`graph-node-fill${isSelected ? ' graph-node-selected' : ''}`}
                        onMouseDown={(event) => startNodeDrag(event, node)}
                      />
                      {getNodeTagRing(node, radius, x, y)}
                      {isSelected && (
                        <circle
                          cx={x}
                          cy={y}
                          r={radius + 8}
                          className="graph-node-ring"
                        />
                      )}
                      {labeledIds.has(node.id) && (
                        <text
                          x={x}
                          y={y - radius - 9}
                          textAnchor="middle"
                          className={`graph-node-label${isSelected ? ' selected' : ''}`}
                        >
                          {node.title.length > 28 ? `${node.title.slice(0, 28)}…` : node.title}
                        </text>
                      )}
                    </g>
                  )
                })}
              </g>
            </svg>
          </div>
        </div>
      )}

      {editingLink && (
        <LinkNoteModal
          link={editingLink}
          relationTypes={relationTypes}
          onClose={() => setEditingLink(null)}
          onSave={async (description) => {
            try {
              await updatePaperRelation(editingLink.source.id, editingLink.id, { description })
              setEditingLink(null)
              showToast(description.trim() ? 'Link note updated.' : 'Link note cleared.')
              reloadGraph()
            } catch (error) {
              showToast(error.message, true)
              throw error
            }
          }}
          onDelete={async () => {
            try {
              await removePaperRelation(editingLink.source.id, editingLink.id)
              setEditingLink(null)
              setActiveLinkKey(null)
              showToast('Link deleted.')
              reloadGraph()
            } catch (error) {
              showToast(error.message, true)
              throw error
            }
          }}
        />
      )}
    </div>
  )
}
