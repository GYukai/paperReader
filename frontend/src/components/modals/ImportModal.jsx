import { useState, useRef } from 'react'
import Modal from './Modal'
import useStore from '../../store'
import * as api from '../../api'

export default function ImportModal() {
  const { closeImport, openJobs, showToast, loadJobs, collections, activeCollectionId } = useStore()
  const [file, setFile] = useState(null)
  const [collectionId, setCollectionId] = useState(activeCollectionId ?? '')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef(null)

  const onFile = (f) => {
    if (!f?.name.toLowerCase().endsWith('.bib')) { showToast('Please select a .bib file', true); return }
    setFile(f)
    setResult(null)
  }

  const runImport = async () => {
    if (!file) return
    setLoading(true)
    try {
      const targetCollectionId = collectionId === '' ? null : Number(collectionId)
      const data = await api.importBib(file, Number.isNaN(targetCollectionId) ? null : targetCollectionId)
      setResult(data)
      await loadJobs()
      showToast(`Queued ${data.queued} import jobs.`)
    } catch (e) {
      showToast(e.message, true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal onClose={closeImport} wide>
      <div className="modal-title">Import from .bib file</div>
      {collections.length > 0 && (
        <label className="modal-field">
          <span className="modal-field-label">Import into collection</span>
          <select value={collectionId} onChange={(e) => setCollectionId(e.target.value)} disabled={loading}>
            <option value="">None</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>{collection.name}</option>
            ))}
          </select>
        </label>
      )}

      {!result && (
        <div
          className={`import-dropzone${dragging ? ' dragover' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); onFile(e.dataTransfer.files[0]) }}
          onClick={() => inputRef.current?.click()}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".bib"
            style={{ display: 'none' }}
            onChange={(e) => onFile(e.target.files[0])}
          />
          <span id="import-drop-icon">{file ? '📋' : '📄'}</span>
          {file
            ? <span><strong>{file.name}</strong> ({(file.size / 1024).toFixed(1)} KB)</span>
            : <span>Drop a .bib file here, or <u>click to choose</u></span>
          }
        </div>
      )}

      {loading && <div id="import-progress-block"><div className="import-progress-head"><span>Queueing jobs…</span></div></div>}

      {result && (
        <div id="import-results">
          <div id="import-summary">
            <div className="import-stat"><span className="import-stat-num stat-added">{result.queued}</span> queued</div>
            {result.no_arxiv > 0 && <div className="import-stat"><span className="import-stat-num stat-skip">{result.no_arxiv}</span> no arXiv ID</div>}
            <div className="import-stat"><span className="import-stat-num">{result.total}</span> total entries</div>
          </div>
          {result.skipped_keys?.length > 0 && (
            <div id="import-result-list">
              {result.skipped_keys.map((key) => (
                <div key={key} className="import-row no_arxiv">
                  <span className="import-badge badge-skip">Skip</span>
                  <span className="import-row-key">{key}</span>
                  <span className="import-row-text">No arXiv ID found</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="modal-actions">
        {file && !result && (
          <button className="btn-primary" onClick={runImport} disabled={loading}>
            {loading ? 'Importing…' : 'Import'}
          </button>
        )}
        {result && (
          <button className="btn-primary" onClick={() => openJobs(result.jobs?.[0]?.id ?? null)}>
            Review Queue
          </button>
        )}
        <button className="btn-secondary" onClick={closeImport}>Close</button>
      </div>
    </Modal>
  )
}
