const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8765'
const STATE_KEY = 'paperReaderConnectorState'
const BACKEND_KEY = 'paperReaderBackendUrl'
const COLLECTION_KEY = 'paperReaderCollectionId'

let memoryState = {
  phase: 'idle',
  message: 'Ready to save an arXiv paper.',
  updatedAt: new Date().toISOString(),
}

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve))
}

function storageSet(values) {
  return new Promise((resolve) => chrome.storage.local.set(values, resolve))
}

function setBadge(text, color) {
  chrome.action.setBadgeText({ text })
  if (color) {
    chrome.action.setBadgeBackgroundColor({ color })
  }
}

function normalizeBackendUrl(url) {
  const value = String(url || '').trim()
  if (!value) return DEFAULT_BACKEND_URL
  return value.replace(/\/+$/, '')
}

function normalizeCollectionId(value) {
  if (value === '' || value == null) return null
  const collectionId = Number.parseInt(value, 10)
  return Number.isNaN(collectionId) || collectionId <= 0 ? null : collectionId
}

function extractArxivId(url) {
  const raw = String(url || '').trim()
  if (!raw) return null
  const patterns = [
    /arxiv\.org\/abs\/([^\s/?#]+)/i,
    /arxiv\.org\/pdf\/([^\s/?#]+?)(?:\.pdf)?(?:[?#]|$)/i,
    /arxiv\.org\/html\/([^\s/?#]+)/i,
    /arxiv\.org\/format\/([^\s/?#]+)/i,
  ]
  for (const pattern of patterns) {
    const match = raw.match(pattern)
    if (match) return match[1].replace(/v\d+$/i, '')
  }
  return null
}

function isSupportedArxivUrl(url) {
  return Boolean(extractArxivId(url))
}

async function getBackendUrl() {
  const stored = await storageGet([BACKEND_KEY])
  return normalizeBackendUrl(stored[BACKEND_KEY])
}

async function setBackendUrl(url) {
  const backendUrl = normalizeBackendUrl(url)
  await storageSet({ [BACKEND_KEY]: backendUrl })
  return backendUrl
}

async function getSelectedCollectionId() {
  const stored = await storageGet([COLLECTION_KEY])
  return normalizeCollectionId(stored[COLLECTION_KEY])
}

async function setSelectedCollectionId(value) {
  const collectionId = normalizeCollectionId(value)
  await storageSet({ [COLLECTION_KEY]: collectionId })
  return collectionId
}

async function getState() {
  const stored = await storageGet([STATE_KEY])
  if (stored[STATE_KEY]) {
    memoryState = stored[STATE_KEY]
  }
  return memoryState
}

async function updateState(nextState) {
  memoryState = {
    ...memoryState,
    ...nextState,
    updatedAt: new Date().toISOString(),
  }
  await storageSet({ [STATE_KEY]: memoryState })

  if (memoryState.phase === 'saving') {
    setBadge('...', '#2563eb')
  } else if (memoryState.phase === 'done') {
    setBadge('OK', '#15803d')
  } else if (memoryState.phase === 'error') {
    setBadge('ERR', '#b91c1c')
  } else {
    setBadge('')
  }
  return memoryState
}

async function apiRequest(backendUrl, path, options = {}) {
  const response = await fetch(`${backendUrl}${path}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => ({ detail: response.statusText }))
    throw new Error(payload.detail || response.statusText || 'Request failed')
  }

  return response.json()
}

async function fetchCollections(backendUrl) {
  return apiRequest(backendUrl, '/api/collections')
}

function buildQueuedMessage(queued) {
  return queued ? 'Paper queued.' : 'Paper job already queued.'
}

async function saveArxivPage(url, collectionId = null) {
  if (!isSupportedArxivUrl(url)) {
    return updateState({
      phase: 'error',
      message: 'This page is not a supported arXiv abstract or PDF page.',
      url,
      arxivId: null,
    })
  }

  const backendUrl = await getBackendUrl()
  const arxivId = extractArxivId(url)
  const selectedCollectionId = normalizeCollectionId(collectionId)

  try {
    await updateState({
      phase: 'saving',
      message: 'Submitting paper to Paper Reader...',
      backendUrl,
      url,
      arxivId,
      collectionId: selectedCollectionId,
      error: '',
    })

    const queuedResponse = await apiRequest(backendUrl, '/api/papers', {
      method: 'POST',
      body: { url, collection_id: selectedCollectionId },
    })
    const job = queuedResponse?.job || {}

    return updateState({
      phase: 'done',
      message: buildQueuedMessage(Boolean(queuedResponse?.queued)),
      backendUrl,
      url,
      arxivId,
      collectionId: selectedCollectionId,
      jobId: job.id ?? null,
      jobStatus: job.status ?? 'queued',
      result: job.result || {},
      error: '',
    })
  } catch (error) {
    return updateState({
      phase: 'error',
      message: error && error.message ? error.message : 'Unknown error',
      backendUrl,
      url,
      arxivId,
      collectionId: selectedCollectionId,
      error: error && error.message ? error.message : 'Unknown error',
    })
  }
}

function queryActiveTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs && tabs.length ? tabs[0] : null)
    })
  })
}

chrome.runtime.onInstalled.addListener(async () => {
  const backendUrl = await getBackendUrl()
  await storageSet({ [BACKEND_KEY]: backendUrl })
  await getState()
  setBadge('')
})

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'quick-save-page') return
  const tab = await queryActiveTab()
  const url = tab?.url || ''
  if (!isSupportedArxivUrl(url)) {
    await updateState({
      phase: 'error',
      message: 'This tab is not a supported arXiv abstract or PDF page.',
      url,
      arxivId: extractArxivId(url),
      error: 'Unsupported tab for quick save.',
    })
    return
  }
  const collectionId = await getSelectedCollectionId()
  await saveArxivPage(url, collectionId)
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  ;(async () => {
    if (message.type === 'getState') {
      const [state, backendUrl, collectionId] = await Promise.all([getState(), getBackendUrl(), getSelectedCollectionId()])
      sendResponse({ ok: true, state, backendUrl, collectionId })
      return
    }

    if (message.type === 'setBackendUrl') {
      const backendUrl = await setBackendUrl(message.backendUrl)
      sendResponse({ ok: true, backendUrl })
      return
    }

    if (message.type === 'getCollections') {
      const backendUrl = await getBackendUrl()
      const [collections, collectionId] = await Promise.all([fetchCollections(backendUrl), getSelectedCollectionId()])
      sendResponse({ ok: true, collections, collectionId, backendUrl })
      return
    }

    if (message.type === 'setCollectionId') {
      const collectionId = await setSelectedCollectionId(message.collectionId)
      sendResponse({ ok: true, collectionId })
      return
    }

    if (message.type === 'savePage') {
      const selectedCollectionId = await setSelectedCollectionId(message.collectionId)
      const state = await saveArxivPage(message.url, selectedCollectionId)
      sendResponse({ ok: true, state })
      return
    }

    if (message.type === 'openApp') {
      const backendUrl = await getBackendUrl()
      await chrome.tabs.create({ url: backendUrl })
      sendResponse({ ok: true })
      return
    }

    sendResponse({ ok: false, error: 'Unsupported message type.' })
  })().catch((error) => {
    sendResponse({
      ok: false,
      error: error && error.message ? error.message : 'Unknown error',
    })
  })

  return true
})
