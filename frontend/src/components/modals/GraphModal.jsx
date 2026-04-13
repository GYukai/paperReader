import { useEffect, useMemo, useState } from 'react'
import Modal from './Modal'
import useStore from '../../store'
import * as api from '../../api'

const WIDTH = 980
const HEIGHT = 560
const MARGIN = { top: 28, right: 28, bottom: 48, left: 62 }

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function scale(value, domainMin, domainMax, rangeMin, rangeMax) {
  if (domainMin === domainMax) return (rangeMin + rangeMax) / 2
  const t = (value - domainMin) / (domainMax - domainMin)
  return rangeMin + t * (rangeMax - rangeMin)
}

function formatDateLabel(node) {
  return node.published_date || node.added_date?.slice(0, 10) || 'Unknown date'
}

function nodeColor(node, similarityMin, similarityMax) {
  if (node.is_selected) return '#f59e0b'
  const raw = node.similarity ?? 0
  const t = similarityMax === similarityMin
    ? 0.5
    : clamp((raw - similarityMin) / (similarityMax - similarityMin), 0, 1)
  const emphasized = Math.pow(t, 0.62)
  const lightness = 93 - emphasized * 62
  const saturation = 22 + emphasized * 58
  return `hsl(198 ${saturation}% ${lightness}%)`
}

function nodeRadius(node, minCitation, maxCitation) {
  const citation = Math.max(0, node.citation_count ?? 0)
  if (maxCitation === minCitation) return 11
  const normalized = clamp((citation - minCitation) / (maxCitation - minCitation), 0, 1)
  return 6 + Math.sqrt(normalized) * 18
}

function separateNodes(nodes, zoom) {
  const adjusted = nodes.map((node) => ({ ...node, sx: node.cx, sy: node.cy }))
  const padding = 10 + zoom * 3

  for (let iteration = 0; iteration < 28; iteration += 1) {
    for (let i = 0; i < adjusted.length; i += 1) {
      for (let j = i + 1; j < adjusted.length; j += 1) {
        const a = adjusted[i]
        const b = adjusted[j]
        const dx = b.sx - a.sx
        const dy = b.sy - a.sy
        const dist = Math.hypot(dx, dy) || 0.0001
        const minDist = (a.radius + b.radius + padding) * (1 + (zoom - 1) * 0.4)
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

export default function GraphModal({ graphView }) {
  const { closeGraph, selectPaper } = useStore()
  const [graph, setGraph] = useState(null)
  const [error, setError] = useState(null)
  const [currentSelectedId, setCurrentSelectedId] = useState(
    graphView.mode === 'subset' ? (graphView.selectedId ?? null) : graphView.paper.id
  )
  const [hoveredId, setHoveredId] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragState, setDragState] = useState(null)

  useEffect(() => {
    setCurrentSelectedId(graphView.mode === 'subset' ? (graphView.selectedId ?? null) : graphView.paper.id)
    setHoveredId(graphView.mode === 'subset' ? (graphView.selectedId ?? null) : graphView.paper.id)
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [graphView])

  useEffect(() => {
    let active = true
    setGraph(null)
    setError(null)

    const request = graphView.mode === 'subset'
      ? api.requestGraphSubset(graphView.paperIds, currentSelectedId)
      : api.getGraph(currentSelectedId ?? graphView.paper.id)

    request
      .then((data) => { if (active) setGraph(data) })
      .catch((e) => { if (active) setError(e.message) })

    return () => { active = false }
  }, [graphView, currentSelectedId])

  const plotted = useMemo(() => {
    if (!graph?.nodes?.length) return null
    const nodes = graph.nodes
    const times = nodes.map((node) => node.time_value)
    const ys = nodes.map((node) => node.semantic_y)
    const citations = nodes.map((node) => Math.max(0, node.citation_count ?? 0))
    const similarities = nodes.map((node) => node.similarity ?? 0)
    const maxCitation = Math.max(...citations, 1)
    const minCitation = Math.min(...citations, 0)
    const maxSimilarity = Math.max(...similarities, 1)
    const minSimilarity = Math.min(...similarities, 0)
    const xMin = Math.min(...times)
    const xMax = Math.max(...times)
    const yMin = Math.min(...ys)
    const yMax = Math.max(...ys)
    const plotWidth = WIDTH - MARGIN.left - MARGIN.right
    const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom

    return {
      maxCitation,
      minCitation,
      minSimilarity,
      maxSimilarity,
      nodes: nodes.map((node) => ({
        ...node,
        radius: nodeRadius(node, minCitation, maxCitation),
        cx: scale(node.time_value, xMin, xMax, MARGIN.left, MARGIN.left + plotWidth),
        cy: scale(node.semantic_y, yMin, yMax, MARGIN.top + plotHeight, MARGIN.top),
      })),
      yMin,
      yMax,
      yMid: (yMin + yMax) / 2,
      plotWidth,
      plotHeight,
    }
  }, [graph])

  const displayNodes = useMemo(
    () => (plotted ? separateNodes(plotted.nodes, zoom) : []),
    [plotted, zoom]
  )

  useEffect(() => {
    setHoveredId(graph?.selected_id ?? null)
  }, [graph])

  const hovered = displayNodes.find((node) => node.id === hoveredId)
    ?? displayNodes.find((node) => node.is_selected)
    ?? null

  const labeledIds = new Set(
    displayNodes
      .slice()
      .sort((a, b) => (Number(b.is_selected) - Number(a.is_selected)) || ((b.similarity ?? 0) - (a.similarity ?? 0)))
      .slice(0, 10)
      .map((node) => node.id)
  )
  if (hovered) labeledIds.add(hovered.id)

  const handleNodeClick = (node) => {
    selectPaper(node.id)
    setCurrentSelectedId(node.id)
    setHoveredId(node.id)
  }

  const clampPan = (nextPan, nextZoom) => {
    const maxX = ((nextZoom - 1) * WIDTH) / 2
    const maxY = ((nextZoom - 1) * HEIGHT) / 2
    return {
      x: clamp(nextPan.x, -maxX, maxX),
      y: clamp(nextPan.y, -maxY, maxY),
    }
  }

  const updateZoom = (nextZoom) => {
    const clampedZoom = clamp(nextZoom, 1, 4)
    setZoom(clampedZoom)
    setPan((currentPan) => clampPan(currentPan, clampedZoom))
  }

  const zoomAroundPoint = (nextZoom, point) => {
    const clampedZoom = clamp(nextZoom, 1, 4)
    setPan((currentPan) => {
      if (zoom === clampedZoom) return clampPan(currentPan, clampedZoom)
      const center = { x: WIDTH / 2, y: HEIGHT / 2 }
      const nextPan = {
        x: point.x - center.x - (clampedZoom / zoom) * (point.x - currentPan.x - center.x),
        y: point.y - center.y - (clampedZoom / zoom) * (point.y - currentPan.y - center.y),
      }
      return clampPan(nextPan, clampedZoom)
    })
    setZoom(clampedZoom)
  }

  const startPan = (event) => {
    if (zoom <= 1) return
    event.preventDefault()
    setDragState({
      startX: event.clientX,
      startY: event.clientY,
      originPan: pan,
    })
  }

  const movePan = (event) => {
    if (!dragState) return
    const deltaX = event.clientX - dragState.startX
    const deltaY = event.clientY - dragState.startY
    setPan(clampPan({
      x: dragState.originPan.x + deltaX,
      y: dragState.originPan.y + deltaY,
    }, zoom))
  }

  const endPan = () => {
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
    <Modal onClose={closeGraph} className="xwide graph-modal">
      <div className="modal-title">Graph View <span className="modal-subtitle">{graphView.title}</span></div>

      {!graph && !error && <div style={{ color: 'var(--text3)', fontSize: 13 }}>Building semantic graph…</div>}
      {error && <div style={{ color: 'var(--red)', fontSize: 13 }}>{error}</div>}

      {plotted && (
        <div className="graph-shell">
          <div className="graph-legend">
            <span><strong>X:</strong> older to newer</span>
            <span><strong>Y:</strong> {graph.y_axis}</span>
            <span><strong>Size:</strong> citation count</span>
            <span><strong>Color:</strong> darker means more similar</span>
          </div>
          <div className="graph-controls">
            <button className="btn-secondary" onClick={() => updateZoom(zoom / 1.25)}>-</button>
            <span className="graph-zoom-label">Zoom {zoom.toFixed(1)}x</span>
            <button className="btn-secondary" onClick={() => updateZoom(zoom * 1.25)}>+</button>
            <button className="btn-secondary" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }) }}>Reset</button>
          </div>
          <div className="graph-similarity-legend">
            <span className="graph-similarity-label">Similarity</span>
            <div className="graph-similarity-gradient" />
            <span className="graph-similarity-value">{(plotted.minSimilarity ?? 0).toFixed(2)}</span>
            <span className="graph-similarity-value">{(plotted.maxSimilarity ?? 1).toFixed(2)}</span>
          </div>

          <div className="graph-canvas-wrap">
            <svg
              className={`paper-graph${zoom > 1 ? ' is-pannable' : ''}${dragState ? ' is-dragging' : ''}`}
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              role="img"
              aria-label="Paper graph view"
              onMouseDown={startPan}
              onMouseMove={movePan}
              onMouseUp={endPan}
              onMouseLeave={endPan}
              onWheel={handleWheel}
            >
              <rect x="0" y="0" width={WIDTH} height={HEIGHT} rx="12" fill="var(--bg3)" />
              <line x1={MARGIN.left} y1={MARGIN.top + plotted.plotHeight} x2={MARGIN.left + plotted.plotWidth} y2={MARGIN.top + plotted.plotHeight} className="graph-axis" />
              <line x1={MARGIN.left} y1={MARGIN.top} x2={MARGIN.left} y2={MARGIN.top + plotted.plotHeight} className="graph-axis" />
              <line
                x1={MARGIN.left}
                y1={scale(plotted.yMid, plotted.yMin, plotted.yMax, MARGIN.top + plotted.plotHeight, MARGIN.top)}
                x2={MARGIN.left + plotted.plotWidth}
                y2={scale(plotted.yMid, plotted.yMin, plotted.yMax, MARGIN.top + plotted.plotHeight, MARGIN.top)}
                className="graph-midline"
              />
              <text x={MARGIN.left} y={HEIGHT - 16} className="graph-axis-label">Older</text>
              <text x={MARGIN.left + plotted.plotWidth - 40} y={HEIGHT - 16} className="graph-axis-label">Newer</text>
              <text x="16" y={MARGIN.top + 6} className="graph-axis-label">Semantic</text>
              <text x="16" y={MARGIN.top + 22} className="graph-axis-label">spread</text>

              <g transform={`translate(${pan.x} ${pan.y}) translate(${WIDTH / 2} ${HEIGHT / 2}) scale(${zoom}) translate(${-WIDTH / 2} ${-HEIGHT / 2})`}>
                {displayNodes.map((node) => {
                  const radius = node.radius
                  return (
                    <g
                      key={node.id}
                      className="graph-node"
                      onMouseEnter={() => setHoveredId(node.id)}
                      onClick={() => handleNodeClick(node)}
                    >
                      <circle
                        cx={node.sx}
                        cy={node.sy}
                        r={radius}
                        fill={nodeColor(node, plotted.minSimilarity, plotted.maxSimilarity)}
                        className={`graph-node-fill${node.is_selected ? ' graph-node-selected' : ''}`}
                      />
                      {node.is_selected && (
                        <circle
                          cx={node.sx}
                          cy={node.sy}
                          r={radius + 5}
                          className="graph-node-ring"
                        />
                      )}
                      {labeledIds.has(node.id) && (
                        <text
                          x={node.sx}
                          y={node.sy - radius - 9}
                          textAnchor="middle"
                          className={`graph-node-label${node.is_selected ? ' selected' : ''}`}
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

          {hovered && (
            <div className="graph-inspector">
              <div className="graph-inspector-title">
                {hovered.title}
                {hovered.is_selected ? ' (selected)' : ''}
              </div>
              <div className="graph-inspector-meta">
                {formatDateLabel(hovered)} · {hovered.citation_count ?? 0} citations · similarity {((hovered.similarity ?? 0) * 100).toFixed(1)}%
              </div>
              <div className="graph-inspector-note">Y axis: {graph.y_axis}. Higher/lower position means a different secondary topic direction, not more or less similarity.</div>
            </div>
          )}
        </div>
      )}

      <div className="modal-actions">
        <button className="btn-secondary" onClick={closeGraph}>Close</button>
      </div>
    </Modal>
  )
}
