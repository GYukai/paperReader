export function createBatchSlice(set, get, api, {
  applyBatchResultToItems,
  batchIds,
}) {
  const applyResult = (result) => {
    set((s) => ({
      papers: applyBatchResultToItems(s.papers, result),
      similarView: s.similarView
        ? { ...s.similarView, originalPapers: applyBatchResultToItems(s.similarView.originalPapers, result) }
        : null,
    }))
  }

  return {
    batchUpdateRead: async (paperIds, read) => {
      const result = await api.batchPapers({ paperIds: batchIds(paperIds), action: 'set_read', read })
      applyResult(result)
      return result
    },

    batchAddTags: async (paperIds, tagIds) => {
      const result = await api.batchPapers({ paperIds: batchIds(paperIds), action: 'add_tags', tagIds })
      applyResult(result)
      return result
    },

    batchRemoveTag: async (paperIds, tagId) => {
      const result = await api.batchPapers({ paperIds: batchIds(paperIds), action: 'remove_tag', tagIds: [tagId] })
      applyResult(result)
      return result
    },

    batchDeletePapers: async (paperIds) => {
      const result = await api.batchPapers({ paperIds: batchIds(paperIds), action: 'delete' })
      const deleted = new Set(result.deleted_ids ?? paperIds)
      set((s) => ({
        papers: applyBatchResultToItems(s.papers, result),
        similarView: s.similarView
          ? { ...s.similarView, originalPapers: applyBatchResultToItems(s.similarView.originalPapers, result) }
          : null,
        selectedId: deleted.has(s.selectedId) ? null : s.selectedId,
        selectedIds: s.selectedIds.filter((id) => !deleted.has(id)),
        selectionAnchorId: deleted.has(s.selectionAnchorId) ? null : s.selectionAnchorId,
      }))
      return result
    },

    batchSetCollection: async (paperIds, colId, shouldAdd) => {
      const result = await api.batchPapers({
        paperIds: batchIds(paperIds),
        action: shouldAdd ? 'add_collection' : 'remove_collection',
        collectionId: colId,
      })
      applyResult(result)
      return result
    },

    batchMoveToCollection: async (paperIds, targetColId) => {
      const result = await api.batchPapers({ paperIds: batchIds(paperIds), action: 'move_to_collection', collectionId: targetColId })
      applyResult(result)
      return result
    },
  }
}
