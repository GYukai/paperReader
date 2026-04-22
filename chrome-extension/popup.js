const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8765'

const elements = {
  pageStatus: document.getElementById('page-status'),
  pageUrl: document.getElementById('page-url'),
  backendUrl: document.getElementById('backend-url'),
  collectionId: document.getElementById('collection-id'),
  closeOnOutsideClick: document.getElementById('close-on-outside-click'),
  saveBackend: document.getElementById('save-backend'),
  savePaper: document.getElementById('save-paper'),
  closePopup: document.getElementById('close-popup'),
  openApp: document.getElementById('open-app'),
  result: document.getElementById('result'),
  details: document.getElementById('details'),
}

let currentTabUrl = ''
let currentArxivId = null

function normalizeCollectionId(value) {
  if (value === '' || value == null) return null
  const collectionId = Number.parseInt(value, 10)
  return Number.isNaN(collectionId) || collectionId <= 0 ? null : collectionId
}

function runtimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message))
        return
      }
      if (!response || !response.ok) {
        reject(new Error(response && response.error ? response.error : 'Request failed'))
        return
      }
      resolve(response)
    })
  })
}

function queryActiveTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs && tabs.length ? tabs[0] : null)
    })
  })
}

function normalizeBackendUrl(url) {
  const value = String(url || '').trim()
  if (!value) return DEFAULT_BACKEND_URL
  return value.replace(/\/+$/, '')
}

function extractArxivId(url) {
  const raw = String(url || '').trim()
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

function renderTabState(url) {
  currentTabUrl = url || ''
  currentArxivId = extractArxivId(currentTabUrl)

  if (!currentTabUrl) {
    elements.pageStatus.textContent = 'No active tab found.'
    elements.pageUrl.textContent = ''
    elements.savePaper.disabled = true
    return
  }

  if (!currentArxivId) {
    elements.pageStatus.textContent = 'This tab is not an arXiv abstract or PDF page.'
    elements.pageUrl.textContent = currentTabUrl
    elements.savePaper.disabled = true
    return
  }

  elements.pageStatus.textContent = `Ready to save arXiv:${currentArxivId}`
  elements.pageUrl.textContent = currentTabUrl
  elements.savePaper.disabled = false
}

function renderState(state) {
  const phase = state && state.phase ? state.phase : 'idle'
  elements.result.textContent = state && state.message ? state.message : 'Ready.'
  elements.result.className = `status is-${phase}`

  const bits = []
  if (state && state.arxivId) bits.push(`arXiv:${state.arxivId}`)
  if (state && state.jobId) bits.push(`job #${state.jobId}`)
  if (state && state.result && state.result.title) bits.push(state.result.title)
  if (state && state.updatedAt) bits.push(`updated ${new Date(state.updatedAt).toLocaleTimeString()}`)
  elements.details.textContent = bits.join(' · ')

  const isSaving = phase === 'saving'
  elements.savePaper.disabled = isSaving || !currentArxivId
  elements.savePaper.textContent = isSaving ? 'Saving...' : 'Save to Paper Reader'
}

function updateOpenAppLink(url) {
  const backendUrl = normalizeBackendUrl(url)
  elements.openApp.href = backendUrl
}

function renderCollections(collections, selectedCollectionId) {
  const currentValue = selectedCollectionId == null ? '' : String(selectedCollectionId)
  elements.collectionId.innerHTML = '<option value="">None</option>'
  for (const collection of collections || []) {
    const option = document.createElement('option')
    option.value = String(collection.id)
    option.textContent = collection.name
    elements.collectionId.appendChild(option)
  }
  elements.collectionId.value = currentValue
}

async function loadState() {
  const response = await runtimeMessage({ type: 'getState' })
  elements.backendUrl.value = response.backendUrl || DEFAULT_BACKEND_URL
  elements.closeOnOutsideClick.checked = response.closeOnOutsideClick !== false
  updateOpenAppLink(response.backendUrl || DEFAULT_BACKEND_URL)
  renderState(response.state || {})
}

async function loadCollections() {
  const response = await runtimeMessage({ type: 'getCollections' })
  renderCollections(response.collections || [], response.collectionId)
}

async function applyBackendUrl() {
  const backendUrl = normalizeBackendUrl(elements.backendUrl.value)
  const response = await runtimeMessage({ type: 'setBackendUrl', backendUrl })
  elements.backendUrl.value = response.backendUrl
  updateOpenAppLink(response.backendUrl)
  await loadCollections()
  elements.result.textContent = 'Backend URL updated.'
  elements.result.className = 'status'
}

async function applyCollectionId() {
  const collectionId = normalizeCollectionId(elements.collectionId.value)
  const response = await runtimeMessage({ type: 'setCollectionId', collectionId })
  elements.collectionId.value = response.collectionId == null ? '' : String(response.collectionId)
  return response.collectionId
}

async function applyCloseOnOutsideClick() {
  const response = await runtimeMessage({
    type: 'setCloseOnOutsideClick',
    enabled: elements.closeOnOutsideClick.checked,
  })
  elements.closeOnOutsideClick.checked = response.closeOnOutsideClick !== false
}

async function saveCurrentPage() {
  await applyBackendUrl()
  const collectionId = await applyCollectionId()
  renderState({ phase: 'saving', message: 'Submitting paper to Paper Reader...' })
  const response = await runtimeMessage({ type: 'savePage', url: currentTabUrl, collectionId })
  renderState(response.state || {})
  if ((response.state || {}).phase === 'done') {
    window.close()
  }
}

async function init() {
  const tab = await queryActiveTab()
  renderTabState(tab && tab.url ? tab.url : '')
  await Promise.all([loadState(), loadCollections()])

  elements.saveBackend.addEventListener('click', () => {
    applyBackendUrl().catch((error) => {
      elements.result.textContent = error.message
      elements.result.className = 'status is-error'
    })
  })

  elements.collectionId.addEventListener('change', () => {
    applyCollectionId().catch((error) => {
      elements.result.textContent = error.message
      elements.result.className = 'status is-error'
    })
  })

  elements.closeOnOutsideClick.addEventListener('change', () => {
    applyCloseOnOutsideClick().catch((error) => {
      elements.result.textContent = error.message
      elements.result.className = 'status is-error'
    })
  })

  elements.savePaper.addEventListener('click', () => {
    saveCurrentPage().catch((error) => {
      elements.result.textContent = error.message
      elements.result.className = 'status is-error'
    })
  })

  elements.closePopup.addEventListener('click', () => {
    window.close()
  })

  window.setInterval(() => {
    loadState().catch(() => {})
  }, 1000)
}

init().catch((error) => {
  elements.result.textContent = error.message
  elements.result.className = 'status is-error'
})
