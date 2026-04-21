import { useEffect, useState } from 'react'
import Modal from './Modal'
import useStore from '../../store'

export default function AddModal() {
  const { closeAdd, addPaper, openJobs, showToast, collections, activeCollectionId } = useStore()
  const [url, setUrl] = useState('')
  const [doi, setDoi] = useState('')
  const [collectionId, setCollectionId] = useState(activeCollectionId ?? '')
  const [loading, setLoading] = useState(false)

  const submit = async () => {
    const trimmedUrl = url.trim()
    const trimmedDoi = doi.trim()
    if (!trimmedUrl && !trimmedDoi) return
    setLoading(true)
    showToast('Saving paper…', false, { duration: null })
    try {
      const targetCollectionId = collectionId === '' ? null : Number(collectionId)
      const { job, queued } = await addPaper({
        url: trimmedUrl,
        doi: trimmedDoi,
        collectionId: Number.isNaN(targetCollectionId) ? null : targetCollectionId,
      })
      closeAdd()
      openJobs(job?.id ?? null)
      showToast(queued ? 'Paper queued.' : 'Paper job already queued.')
    } catch (e) {
      showToast(e.message, true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (loading) return
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        submit()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [url, doi, collectionId, loading])

  return (
    <Modal onClose={closeAdd}>
      <div className="modal-title">Add Paper</div>
      <label className="modal-field">
        <span className="modal-field-label">URL or identifier</span>
        <input
          type="text"
          placeholder="arXiv URL/ID, DOI URL, or publisher URL"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          autoFocus
          autoComplete="off"
        />
      </label>
      <label className="modal-field">
        <span className="modal-field-label">DOI (optional)</span>
        <input
          type="text"
          placeholder="e.g. 10.1145/3343031.3351034"
          value={doi}
          onChange={(e) => setDoi(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          autoComplete="off"
        />
      </label>
      {collections.length > 0 && (
        <label className="modal-field">
          <span className="modal-field-label">Import into collection</span>
          <select value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
            <option value="">None</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>{collection.name}</option>
            ))}
          </select>
        </label>
      )}
      <div className="modal-actions">
        <button className="btn-primary" onClick={submit} disabled={loading} title="Cmd/Ctrl+Enter">
          Add
        </button>
        <button className="btn-secondary" onClick={closeAdd}>Cancel</button>
      </div>
    </Modal>
  )
}
