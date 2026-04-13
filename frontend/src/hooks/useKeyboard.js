import { useEffect } from 'react'
import useStore from '../store'

export function useKeyboard() {
  useEffect(() => {
    const handler = async (e) => {
      // Always read fresh state — no stale closure issues
      const s = useStore.getState()
      const inInput = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)
      const anyModal = s.addOpen || !!s.tagsModalPaper || s.importOpen || !!s.similarPaper || !!s.graphView || !!s.refreshLog || s.helpOpen

      if (e.key === 'Escape') {
        if (anyModal) { s.closeAllModals(); return }
        if (inInput) { document.activeElement.blur(); return }
        return
      }

      if (anyModal) return

      if (inInput) {
        if (e.key === 'Enter') document.activeElement.blur()
        return
      }

      const paper = s.papers.find((p) => p.id === s.selectedId)
      const hasMultiSelection = (s.selectedIds?.length ?? 0) > 1
      const selectedPapers = s.papers.filter((p) => s.selectedIds?.includes(p.id))

      switch (e.key) {
        case 'j': case 'ArrowDown': e.preventDefault(); s.navigate(1); break
        case 'k': case 'ArrowUp':   e.preventDefault(); s.navigate(-1); break
        case 'a': s.openAdd(); break
        case '/':
          e.preventDefault()
          document.getElementById('search-input')?.focus()
          break
        case 't':
          if (hasMultiSelection) s.openTags({ mode: 'batch', paperIds: s.selectedIds })
          else if (paper) s.openTags({ mode: 'single', paperId: paper.id })
          break
        case 'r':
          if (hasMultiSelection) {
            const allRead = selectedPapers.length > 0 && selectedPapers.every((p) => p.read)
            await s.batchUpdateRead(s.selectedIds, !allRead)
          } else if (paper) {
            await s.updatePaper(paper.id, { read: !paper.read })
          }
          break
        case 'p': if (paper?.pdf_url) window.open(paper.pdf_url, '_blank'); break
        case 'Enter': if (paper?.url) window.open(paper.url, '_blank'); break
        case 's': if (paper) s.openSimilar(paper); break
        case 'g': if (paper) s.openGraph({ mode: 'paper', paper, title: paper.title }); break
        case 'e':
          e.preventDefault()
          if (paper) s.startEditNotes()
          break
        case 'D':
          if (hasMultiSelection && window.confirm(`Delete ${s.selectedIds.length} selected papers?`)) {
            await s.batchDeletePapers(s.selectedIds)
            s.showToast('Deleted selected papers.')
          } else if (paper && window.confirm(`Delete "${paper.title}"?`)) {
            await s.deletePaper(paper.id)
            s.showToast('Paper deleted.')
          }
          break
        case 'I': s.openImport(); break
        case 'V': s.setViewMode(s.viewMode === 'list' ? 'table' : 'list'); break
        case '?': s.openHelp(); break
      }
    }

    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, []) // register once — handler always reads fresh state via getState()
}
