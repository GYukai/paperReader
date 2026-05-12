async function request(method, path, body) {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 45000)
  const opts = { method, headers: { 'Content-Type': 'application/json' }, signal: controller.signal }
  if (body !== undefined) opts.body = JSON.stringify(body)
  try {
    const res = await fetch(path, opts)
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }))
      throw new Error(err.detail || res.statusText)
    }
    return res.json()
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Request timed out: ${path}`)
    }
    throw error
  } finally {
    window.clearTimeout(timeout)
  }
}

export const getPapers = (q = '', collectionId = null, topicId = null) => {
  const params = new URLSearchParams({ q })
  if (collectionId !== null) params.set('collection_id', collectionId)
  if (topicId !== null) params.set('topic_id', topicId)
  return request('GET', `/api/papers?${params}`)
}
export const addPaper = ({ url = '', doi = '', collectionId = null } = {}) =>
  request('POST', '/api/papers', { url, doi, collection_id: collectionId })
export const getPaper = (id) => request('GET', `/api/papers/${id}`)
export const updatePaper = (id, data) => request('PATCH', `/api/papers/${id}`, data)
export const batchPapers = ({ paperIds = [], action, tagIds = [], collectionId = null, read = null }) =>
  request('PATCH', '/api/papers/batch', {
    paper_ids: paperIds,
    action,
    tag_ids: tagIds,
    collection_id: collectionId,
    read,
  })
export const deletePaper = (id) => request('DELETE', `/api/papers/${id}`)
export const getSimilar = (id) => request('GET', `/api/papers/${id}/similar`)
export const getGraph = (id, collectionId = null) => {
  const params = new URLSearchParams()
  if (collectionId != null) params.set('collection_id', collectionId)
  const suffix = params.toString() ? `?${params}` : ''
  return request('GET', `/api/papers/${id}/graph${suffix}`)
}
export const requestGraphSubset = (paper_ids, collectionId = null) =>
  request('POST', '/api/graph', { paper_ids, collection_id: collectionId })
export const updateGraphManualY = (paperId, manualY, collectionId = null) =>
  request('PATCH', '/api/graph/manual-y', { paper_id: paperId, manual_y: manualY, collection_id: collectionId })
export const getCluster = (paper_ids = [], k = null) =>
  request('POST', '/api/cluster', { paper_ids, k })
export const getPaperRelations = (id) => request('GET', `/api/papers/${id}/relations`)
export const createPaperRelation = (id, data) => request('POST', `/api/papers/${id}/relations`, data)
export const updatePaperRelation = (paperId, relationId, data) => request('PATCH', `/api/papers/${paperId}/relations/${relationId}`, data)
export const deletePaperRelation = (paperId, relationId) => request('DELETE', `/api/papers/${paperId}/relations/${relationId}`)
export const refreshPaperMetadata = (paperIds = null) =>
  request('POST', '/api/papers/refresh-metadata', paperIds ? { paper_ids: Array.isArray(paperIds) ? paperIds : [paperIds] } : undefined)

export const exportBiblatex = ({ paperIds = null, collectionId = null } = {}) => {
  const body = {}
  if (paperIds !== null) body.paper_ids = Array.isArray(paperIds) ? paperIds : [paperIds]
  if (collectionId !== null) body.collection_id = collectionId
  return request('POST', '/api/exports/biblatex', body)
}

export const getTags = () => request('GET', '/api/tags')
export const createTag = (name, color) => request('POST', '/api/tags', { name, color })
export const updateTag = (id, data) => request('PATCH', `/api/tags/${id}`, data)
export const deleteTag = (id) => request('DELETE', `/api/tags/${id}`)

export const getCollections = () => request('GET', '/api/collections')
export const createCollection = (name, color, parent_id = null) =>
  request('POST', '/api/collections', { name, color, parent_id })
export const updateCollection = (id, data) => request('PATCH', `/api/collections/${id}`, data)
export const deleteCollection = (id) => request('DELETE', `/api/collections/${id}`)
export const getCollectionTopics = (collectionId) => request('GET', `/api/collections/${collectionId}/topics`)
export const createCollectionTopic = (collectionId, data) => request('POST', `/api/collections/${collectionId}/topics`, data)
export const updateCollectionTopic = (collectionId, topicId, data) => request('PATCH', `/api/collections/${collectionId}/topics/${topicId}`, data)
export const deleteCollectionTopic = (collectionId, topicId) => request('DELETE', `/api/collections/${collectionId}/topics/${topicId}`)
export const getRelationTypes = () => request('GET', '/api/relation-types')
export const createRelationType = (name, color = null) => request('POST', '/api/relation-types', { name, color })
export const updateRelationType = (id, data) => request('PATCH', `/api/relation-types/${id}`, data)
export const deleteRelationType = (id) => request('DELETE', `/api/relation-types/${id}`)

export const addToCollection = (paperId, colId) =>
  request('POST', `/api/papers/${paperId}/collections/${colId}`)
export const removeFromCollection = (paperId, colId) =>
  request('DELETE', `/api/papers/${paperId}/collections/${colId}`)

export const getNoteTopicAnnotations = (paperId, collectionId) =>
  request('GET', `/api/papers/${paperId}/note-topic-annotations?collection_id=${collectionId}`)
export const replaceNoteTopicAnnotations = (paperId, collectionId, annotations) =>
  request('PUT', `/api/papers/${paperId}/note-topic-annotations`, { collection_id: collectionId, annotations })

export async function importBib(file, collectionId = null) {
  const formData = new FormData()
  formData.append('file', file)
  if (collectionId != null) formData.append('collection_id', String(collectionId))
  const res = await fetch('/api/papers/import', { method: 'POST', body: formData })
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }))
    throw new Error(err.detail || res.statusText)
  }
  return res.json()
}
export const getJobs = (limit = 120) => request('GET', `/api/jobs?limit=${limit}`)
export const getJob = (id) => request('GET', `/api/jobs/${id}`)
export const retryJob = (id, force = false) => request('POST', `/api/jobs/${id}/retry${force ? '?force=true' : ''}`)
