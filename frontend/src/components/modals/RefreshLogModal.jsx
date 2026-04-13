import Modal from './Modal'
import useStore from '../../store'

export default function RefreshLogModal({ refreshLog }) {
  const { closeRefreshLog } = useStore()

  return (
    <Modal onClose={closeRefreshLog} wide>
      <div className="modal-title">Refresh Log</div>
      <div className="refresh-log-summary">
        <span>{refreshLog.citations_updated} citation updates</span>
        <span>{refreshLog.embeddings_enabled ? `${refreshLog.embeddings_created} embeddings created` : 'embeddings disabled'}</span>
      </div>
      <div id="refresh-log-list">
        {refreshLog.logs.map((item) => (
          <div key={item.paper_id} className={`refresh-log-row ${item.status}`}>
            <div className="refresh-log-title">{item.title}</div>
            <div className="refresh-log-meta">
              {item.arxiv_id} · {item.previous_citations} → {item.citation_count} · {item.status}
            </div>
            {item.error && <div className="refresh-log-error">{item.error}</div>}
          </div>
        ))}
      </div>
      <div className="modal-actions">
        <button className="btn-secondary" onClick={closeRefreshLog}>Close</button>
      </div>
    </Modal>
  )
}
