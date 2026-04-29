import { useEffect } from 'react'
import useStore from '../store'
import { openInDefaultApp } from '../utils/native'
import { getPaperIdentifierText } from '../utils/papers'

export function useKeyboard() {
  useEffect(() => {
    const escapeMarkdownLabel = (text) => (
      String(text ?? '')
        .replaceAll('\\', '\\\\')
        .replaceAll('[', '\\[')
        .replaceAll(']', '\\]')
    )

    const toMarkdownLink = (paper) => {
      const identifier = getPaperIdentifierText(paper)
      const label = identifier
        ? `[${identifier}] ${paper.title || 'Untitled'}`
        : (paper.title || 'Untitled')
      const title = escapeMarkdownLabel(label)
      const url = paper.url || paper.pdf_url || ''
      return `[${title}](${url})`
    }

    const copyText = async (text) => {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
        return
      }

      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
    }

    const hasActiveTextSelection = () => {
      const selection = window.getSelection?.()
      return Boolean(selection && !selection.isCollapsed && selection.toString())
    }

    const openTagEditor = (state, paper, hasMultiSelection) => {
      if (hasMultiSelection) state.openTags({ mode: 'batch', paperIds: state.selectedIds })
      else if (paper) state.openTags({ mode: 'single', paperId: paper.id })
    }

    const applyTagShortcut = async (state, digit, paper, hasMultiSelection) => {
      const tagIndex = Number.parseInt(digit, 10) - 1
      if (Number.isNaN(tagIndex) || tagIndex < 0) return false

      const slots = state.tagSlots ?? {}
      const slotTagId = slots[String(digit)]
      const tag = slotTagId != null
        ? state.tags.find((t) => t.id === slotTagId)
        : state.tags[tagIndex]

      if (!tag) {
        state.showToast(`No tag in slot ${digit}.`, true)
        return true
      }

      if (hasMultiSelection) {
        const selected = state.papers.filter((p) => state.selectedIds.includes(p.id))
        const allHave = selected.every((p) => p.tags?.some((t) => t.id === tag.id))
        if (allHave) {
          await state.batchRemoveTag(state.selectedIds, tag.id)
          state.showToast(`Removed tag "${tag.name}" from ${state.selectedIds.length} papers.`)
        } else {
          await state.batchAddTags(state.selectedIds, [tag.id])
          state.showToast(`Added tag "${tag.name}" to ${state.selectedIds.length} papers.`)
        }
        return true
      }

      if (!paper) {
        state.showToast('No paper selected.', true)
        return true
      }

      const currentTagIds = paper.tags?.map((item) => item.id) ?? []
      const hasTag = currentTagIds.includes(tag.id)
      const newTagIds = hasTag
        ? currentTagIds.filter((id) => id !== tag.id)
        : [...currentTagIds, tag.id]
      await state.updatePaper(paper.id, { tag_ids: newTagIds })
      state.showToast(hasTag ? `Removed tag "${tag.name}".` : `Added tag "${tag.name}".`)
      return true
    }

    const handler = async (e) => {
      const s = useStore.getState()
      const inInput = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)
      const anyModal = s.addOpen || !!s.tagsModalPaper || s.importOpen || !!s.relatedTypePicker || !!s.clusterView || s.jobsOpen || s.helpOpen || s.settingsOpen || s.notesModalPaperId != null || !!document.querySelector('.modal')

      if (e.key === 'Escape') {
        if (s.tagOverlayOpen) { s.closeTagOverlay(); return }
        if (anyModal) { s.closeAllModals(); return }
        if (s.workspaceMode === 'graph') { s.closeGraph(); return }
        if (s.similarView) { s.closeSimilarView(); return }
        if (inInput) { document.activeElement.blur(); return }
        return
      }

      // Handle overlay-mode key presses
      if (s.tagOverlayOpen) {
        if (/^[1-9]$/.test(e.key)) {
          e.preventDefault()
          const latest = useStore.getState()
          const paper = latest.papers.find((p) => p.id === latest.selectedId)
          const hasMultiSelection = (latest.selectedIds?.length ?? 0) > 1
          s.closeTagOverlay()
          await applyTagShortcut(latest, e.key, paper, hasMultiSelection)
        }
        return
      }

      if (anyModal) return

      const selectedPapers = (s.selectedIds ?? [])
        .map((id) => s.papers.find((p) => p.id === id))
        .filter(Boolean)
      const paper = selectedPapers.find((p) => p.id === s.selectedId) ?? selectedPapers[0] ?? null
      const hasMultiSelection = selectedPapers.length > 1

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        if (inInput) return
        if (hasActiveTextSelection()) return
        if (selectedPapers.length === 0) return

        const papersWithLink = selectedPapers.filter((item) => item.url || item.pdf_url)
        if (papersWithLink.length === 0) {
          e.preventDefault()
          s.showToast('Selected paper has no link to copy.', true)
          return
        }

        e.preventDefault()
        try {
          await copyText(papersWithLink.map(toMarkdownLink).join('\n'))
          s.showToast(
            papersWithLink.length === 1
              ? 'Copied markdown paper link.'
              : `Copied ${papersWithLink.length} markdown paper links.`
          )
        } catch (error) {
          s.showToast(error?.message || 'Failed to copy markdown paper link.', true)
        }
        return
      }

      if (e.metaKey || e.ctrlKey) return

      if (inInput) {
        if (e.key === 'Enter' && document.activeElement?.tagName !== 'TEXTAREA') document.activeElement.blur()
        return
      }

      switch (e.key) {
        case 'j': case 'ArrowDown': e.preventDefault(); s.navigate(1); break
        case 'k': case 'ArrowUp':   e.preventDefault(); s.navigate(-1); break
        case 'a': e.preventDefault(); s.openAdd(); break
        case '/':
          e.preventDefault()
          document.getElementById('search-input')?.focus()
          break
        case 't':
          e.preventDefault()
          if (paper || hasMultiSelection) s.openTagOverlay()
          else openTagEditor(s, paper, hasMultiSelection)
          break
        case 'r':
          if (hasMultiSelection) {
            const allRead = selectedPapers.length > 0 && selectedPapers.every((p) => p.read)
            await s.batchUpdateRead(s.selectedIds, !allRead)
          } else if (paper) {
            await s.updatePaper(paper.id, { read: !paper.read })
          }
          break
        case 'p':
          if (paper?.pdf_url) {
            await openInDefaultApp(paper.pdf_url)
            s.recordOpen(paper, 'pdf')
          }
          break
        case 'Enter':
          if (paper && !hasMultiSelection) {
            e.preventDefault()
            s.openNotesModal(paper.id)
          }
          break
        case 's': if (paper) s.openSimilarView(paper); break
        case 'g': if (paper) s.openGraph({ mode: 'paper', paperId: paper.id, title: paper.title, selectedPaperId: paper.id }); break
        case 'e':
          e.preventDefault()
          if (paper) s.openNotesModal(paper.id)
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
        case 'V':
          if (s.workspaceMode === 'graph') s.closeGraph()
          else s.setViewMode(s.viewMode === 'list' ? 'table' : 'list')
          break
        case '?': s.openHelp(); break
      }
    }

    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, []) // register once — handler always reads fresh state via getState()
}
