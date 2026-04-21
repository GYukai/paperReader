import { useEffect, useMemo, useState } from 'react'
import Modal from './Modal'
import useStore from '../../store'
import * as api from '../../api'

const WIDTH = 980
const HEIGHT = 560
const PAD = 40

const CLUSTER_COLORS = [
  '#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6',
  '#ec4899', '#06b6d4', '#84cc16', '#f97316', '#6366f1',
]

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v))
}

function scale(value, dMin, dMax, rMin, rMax) {
  if (dMin === dMax) return (rMin + rMax) / 2
  return rMin + ((value - dMin) / (dMax - dMin)) * (rMax - rMin)
}

export default function ClusterModal({ paperIds, k: initialK }) {
  const { closeCluster, selectPaper, openSimilarView } = useStore()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [k, setK] = useState(initialK ?? 0)
  const [hoveredId, setHoveredId] = useState(null)
  const [selectedCluster, setSelectedCluster] = useState(null)

  useEffect(() => {
    let active = true
    setError(null)
    api.getCluster(paperIds, k || null)
      .then((d) => { if (active) setData(d) })
      .catch((e) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [paperIds, k])

  const plotted = useMemo(() => {
    if (!data?.nodes?.length) return null
    const nodes = data.nodes
    const xs = nodes.map((n) => n.x)
    const ys = nodes.map((n) => n.y)
    const xMin = Math.min(...xs)
    const xMax = Math.max(...xs)
    const yMin = Math.min(...ys)
    const yMax = Math.max(...ys)
    const plotW = WIDTH - PAD * 2
    const plotH = HEIGHT - PAD * 2
    return {
      nodes: nodes.map((n) => ({
        ...n,
        cx: scale(n.x, xMin, xMax, PAD, PAD + plotW),
        cy: scale(n.y, yMin, yMax, PAD + plotH, PAD),
        radius: 7,
      })),
    }
  }, [data])

  const filteredNodes = useMemo(() => {
    if (!plotted) return []
    if (selectedCluster === null) return plotted.nodes
    return plotted.nodes.filter((n) => n.cluster === selectedCluster)
  }, [plotted, selectedCluster])

  const hovered = plotted?.nodes.find((n) => n.id === hoveredId) ?? null

  return (
    <Modal onClose={closeCluster} className="xwide graph-modal">
      <div className="modal-title">Cluster View <span className="modal-subtitle">{data ? `${data.k} clusters · ${data.nodes.length} papers` : 'Loading…'}</span></div>

      {!data && !error && <div style={{ color: 'var(--text3)', fontSize: 13 }}>Computing clusters…</div>}
      {error && <div style={{ color: 'var(--red)', fontSize: 13 }}>{error}</div>}

      {data && (
        <div className="cluster-shell">
          <div className="cluster-controls">
            <label>
              Clusters (k):
              <input
                type="number"
                min={2}
                max={20}
                value={k || data.k}
                onChange={(e) => setK(Math.max(2, parseInt(e.target.value) || 2))}
                className="cluster-k-input"
              />
            </label>
            <button className="btn-secondary" onClick={() => setSelectedCluster(null)}>
              {selectedCluster === null ? 'All clusters' : `Cluster ${selectedCluster} · Show all`}
            </button>
          </div>

          <div className="cluster-body">
            <div className="cluster-canvas-wrap">
              <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="paper-graph">
                <rect x="0" y="0" width={WIDTH} height={HEIGHT} rx="12" fill="var(--bg3)" />
                {plotted.nodes.map((node) => {
                  const isFiltered = selectedCluster !== null && node.cluster !== selectedCluster
                  const color = CLUSTER_COLORS[node.cluster % CLUSTER_COLORS.length]
                  return (
                    <g
                      key={node.id}
                      className="graph-node"
                      onMouseEnter={() => setHoveredId(node.id)}
                      onClick={() => { closeCluster(); selectPaper(node.id) }}
                    >
                      <circle
                        cx={node.cx}
                        cy={node.cy}
                        r={node.radius}
                        fill={color}
                        opacity={isFiltered ? 0.12 : 0.8}
                        className="graph-node-fill"
                      />
                      {hoveredId === node.id && (
                        <circle cx={node.cx} cy={node.cy} r={node.radius + 4} fill="none" stroke={color} strokeWidth="2" />
                      )}
                    </g>
                  )
                })}
                {hovered && (
                  <text
                    x={hovered.cx}
                    y={hovered.cy - 14}
                    textAnchor="middle"
                    className="graph-node-label"
                  >
                    {hovered.title.length > 30 ? `${hovered.title.slice(0, 30)}…` : hovered.title}
                  </text>
                )}
              </svg>
            </div>

            <div className="cluster-sidebar">
              {data.clusters.map((cluster) => (
                <div
                  key={cluster.id}
                  className={`cluster-card${selectedCluster === cluster.id ? ' selected' : ''}`}
                  onClick={() => setSelectedCluster(selectedCluster === cluster.id ? null : cluster.id)}
                >
                  <div className="cluster-card-header">
                    <span className="cluster-color-dot" style={{ background: CLUSTER_COLORS[cluster.id % CLUSTER_COLORS.length] }} />
                    <span className="cluster-card-title">Cluster {cluster.id + 1}</span>
                    <span className="cluster-card-count">{cluster.count} papers</span>
                  </div>
                  {cluster.keywords.length > 0 && (
                    <div className="cluster-card-keywords">
                      {cluster.keywords.map((kw) => (
                        <span key={kw} className="cluster-keyword-chip">{kw}</span>
                      ))}
                    </div>
                  )}
                  <div className="cluster-card-actions">
                    <button
                      className="btn-secondary btn-sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        const ids = data.nodes.filter((n) => n.cluster === cluster.id).map((n) => n.id)
                        closeCluster()
                        useStore.getState().setSelectedIds(ids)
                      }}
                    >Select</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="modal-actions">
        <button className="btn-secondary" onClick={closeCluster}>Close</button>
      </div>
    </Modal>
  )
}
