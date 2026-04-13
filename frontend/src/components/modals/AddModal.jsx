import { useState } from 'react'
import Modal from './Modal'
import useStore from '../../store'

export default function AddModal() {
  const { closeAdd, addPaper, selectPaper, showToast } = useStore()
  const [url, setUrl] = useState('')
  const [status, setStatus] = useState(null) // { text, type: 'loading'|'error' }
  const [loading, setLoading] = useState(false)

  const submit = async () => {
    if (!url.trim()) return
    setLoading(true)
    setStatus({ text: 'Fetching…', type: 'loading' })
    try {
      const { paper, created } = await addPaper(url.trim())
      selectPaper(paper.id)
      closeAdd()
      if (!created) showToast('Paper already in library — selected it.')
    } catch (e) {
      setStatus({ text: e.message, type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal onClose={closeAdd}>
      <div className="modal-title">Add Paper</div>
      <input
        type="text"
        placeholder="arXiv URL or ID (e.g. 2301.00001)"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
        autoFocus
        autoComplete="off"
      />
      {status && (
        <div className={`add-status ${status.type}`}>{status.text}</div>
      )}
      <div className="modal-actions">
        <button className="btn-primary" onClick={submit} disabled={loading}>Add</button>
        <button className="btn-secondary" onClick={closeAdd}>Cancel</button>
      </div>
    </Modal>
  )
}
