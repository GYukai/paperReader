import { useState, useRef } from 'react'
import Modal from './Modal'
import useStore from '../../store'
import * as api from '../../api'

const STATUS_LABELS = {
  added:     ['badge-added', 'Added'],
  duplicate: ['badge-dup',   'Dup'],
  error:     ['badge-err',   'Error'],
  no_arxiv:  ['badge-skip',  'Skip'],
}

export default function ImportModal() {
  const { closeImport, loadPapers, showToast } = useStore()
  const [file, setFile] = useState(null)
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
      const data = await api.importBib(file)
      setResult(data)
      if (data.added > 0) await loadPapers()
    } catch (e) {
      showToast(e.message, true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal onClose={closeImport} wide>
      <div className="modal-title">Import from .bib file</div>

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

      {loading && <div style={{ color: 'var(--text3)', fontSize: 13 }}>Fetching papers from arXiv…</div>}

      {result && (
        <div id="import-results">
          <div id="import-summary">
            <div className="import-stat"><span className="import-stat-num stat-added">{result.added}</span> added</div>
            <div className="import-stat"><span className="import-stat-num stat-dup">{result.duplicate}</span> already in library</div>
            {result.error > 0 && <div className="import-stat"><span className="import-stat-num stat-err">{result.error}</span> errors</div>}
            {result.no_arxiv > 0 && <div className="import-stat"><span className="import-stat-num stat-skip">{result.no_arxiv}</span> no arXiv ID</div>}
          </div>
          <div id="import-result-list">
            {result.results.map((r, i) => {
              const [cls, label] = STATUS_LABELS[r.status] || ['badge-skip', r.status]
              return (
                <div key={i} className={`import-row ${r.status}`}>
                  <span className={`import-badge ${cls}`}>{label}</span>
                  <span className="import-row-key">{r.key}</span>
                  <span className="import-row-text">
                    {r.title || (r.status === 'no_arxiv' ? 'No arXiv ID found' : r.arxiv_id || '')}
                  </span>
                  {r.error && <span className="import-row-err" title={r.error}>{r.error}</span>}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="modal-actions">
        {file && !result && (
          <button className="btn-primary" onClick={runImport} disabled={loading}>
            {loading ? 'Importing…' : 'Import'}
          </button>
        )}
        <button className="btn-secondary" onClick={closeImport}>Close</button>
      </div>
    </Modal>
  )
}
