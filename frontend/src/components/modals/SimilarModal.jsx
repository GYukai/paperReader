import { useState, useEffect } from 'react'
import Modal from './Modal'
import useStore from '../../store'
import * as api from '../../api'

function formatSimilarity(value) {
  return value != null ? value.toFixed(4) : '—'
}

export default function SimilarModal({ paper }) {
  const { closeSimilar, selectPaper } = useStore()
  const [similars, setSimilars] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    api.getSimilar(paper.id)
      .then(setSimilars)
      .catch((e) => setError(e.message))
  }, [paper.id])

  return (
    <Modal onClose={closeSimilar} wide>
      <div className="modal-title">Similar to: <span className="modal-subtitle">{paper.title.slice(0, 50)}</span></div>

      {!similars && !error && <div style={{ color: 'var(--text3)', fontSize: 13 }}>Loading…</div>}
      {error && <div style={{ color: 'var(--red)', fontSize: 13 }}>{error}</div>}
      {similars && (
        <div id="similar-list">
          {similars.length === 0 && (
            <div style={{ color: 'var(--text3)', fontSize: 13 }}>No semantically similar papers found yet.</div>
          )}
          {similars.map((p) => (
            <div key={p.id} className="similar-item" onClick={() => { closeSimilar(); selectPaper(p.id) }}>
              <div className="similar-item-title">{p.title}</div>
              <div className="similar-item-meta">
                {p.authors.length ? (p.authors.length > 2 ? p.authors[0] + ' et al.' : p.authors.join(', ')) : '—'} · {p.published_date} · raw {formatSimilarity(p.raw_similarity)} · norm {formatSimilarity(p.normalized_similarity)}
                {p.tags.map((t) => (
                  <span key={t.id} className="tag-chip" style={{ background: t.color + '33', color: t.color, marginLeft: 6 }}>{t.name}</span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="modal-actions">
        <button className="btn-secondary" onClick={closeSimilar}>Close</button>
      </div>
    </Modal>
  )
}
