export function draftStorageKey(paperId) {
  return `paper_reader:note_blocks_draft:${paperId}`
}

export function loadDraft(paperId) {
  try {
    const raw = window.localStorage.getItem(draftStorageKey(paperId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed?.value && Array.isArray(parsed.value.blocks) ? parsed.value : null
  } catch {
    return null
  }
}

export function storeDraft(paperId, value) {
  try {
    window.localStorage.setItem(draftStorageKey(paperId), JSON.stringify({
      value,
      updatedAt: Date.now(),
    }))
  } catch {
    // Ignore draft persistence failures.
  }
}

export function clearDraft(paperId) {
  try {
    window.localStorage.removeItem(draftStorageKey(paperId))
  } catch {
    // Ignore draft persistence failures.
  }
}
