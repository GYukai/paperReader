async function request(method, path, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } }
  if (body !== undefined) opts.body = JSON.stringify(body)
  const res = await fetch(path, opts)
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }))
    throw new Error(err.detail || res.statusText)
  }
  return res.json()
}

export const getPapers = (q = '', collectionId = null) => {
  const params = new URLSearchParams({ q })
  if (collectionId !== null) params.set('collection_id', collectionId)
  return request('GET', `/api/papers?${params}`)
}
export const addPaper = (url) => request('POST', '/api/papers', { url })
export const updatePaper = (id, data) => request('PATCH', `/api/papers/${id}`, data)
export const deletePaper = (id) => request('DELETE', `/api/papers/${id}`)
export const getSimilar = (id) => request('GET', `/api/papers/${id}/similar`)
export const getGraph = (id) => request('GET', `/api/papers/${id}/graph`)
export const requestGraphSubset = (paper_ids, selected_id = null) =>
  request('POST', '/api/graph', { paper_ids, selected_id })
export const refreshPaperMetadata = (id = null) =>
  request('POST', id === null ? '/api/papers/refresh-metadata' : `/api/papers/refresh-metadata?paper_id=${id}`)

export const getTags = () => request('GET', '/api/tags')
export const createTag = (name, color) => request('POST', '/api/tags', { name, color })
export const deleteTag = (id) => request('DELETE', `/api/tags/${id}`)

export const getCollections = () => request('GET', '/api/collections')
export const createCollection = (name, color, parent_id = null) =>
  request('POST', '/api/collections', { name, color, parent_id })
export const updateCollection = (id, data) => request('PATCH', `/api/collections/${id}`, data)
export const deleteCollection = (id) => request('DELETE', `/api/collections/${id}`)

export const addToCollection = (paperId, colId) =>
  request('POST', `/api/papers/${paperId}/collections/${colId}`)
export const removeFromCollection = (paperId, colId) =>
  request('DELETE', `/api/papers/${paperId}/collections/${colId}`)

export async function importBib(file) {
  const formData = new FormData()
  formData.append('file', file)
  const res = await fetch('/api/papers/import', { method: 'POST', body: formData })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }))
    throw new Error(err.detail || res.statusText)
  }
  return res.json()
}

export const getImportJob = (jobId) => request('GET', `/api/papers/import/${jobId}`)
