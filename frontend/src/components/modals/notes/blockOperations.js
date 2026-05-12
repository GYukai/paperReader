import { excerptForBlock } from '../../../utils/noteBlocks'

const LIST_BLOCK_TYPES = new Set(['list', 'numbered_list'])
const MERGEABLE_BLOCK_TYPES = new Set(['paragraph', 'quote'])

export function docSignature(blocks) {
  return JSON.stringify({ version: 1, blocks })
}

export function topicMapFromAnnotations(annotations) {
  const map = {}
  for (const annotation of annotations || []) {
    if (!annotation.block_id || !annotation.topic_id) continue
    map[annotation.block_id] = Array.from(new Set([...(map[annotation.block_id] ?? []), annotation.topic_id]))
  }
  return map
}

export function buildAnnotationPayload(topicIdsByBlock, blocks) {
  const blockById = Object.fromEntries(blocks.map((block) => [block.id, block]))
  return Object.entries(topicIdsByBlock)
    .map(([blockId, topicIds]) => ({
      block_id: blockId,
      topic_ids: Array.from(new Set(topicIds)).filter(Boolean),
      excerpt: excerptForBlock(blockById[blockId]),
    }))
    .filter((item) => item.block_id && item.topic_ids.length > 0)
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

export function rectsOverlap(a, b) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}

export function blockIndentLevel(block) {
  const numeric = Number(block?.indent)
  if (!Number.isFinite(numeric)) return 0
  return Math.max(0, Math.floor(numeric))
}

export function computeListPresentation(blocks) {
  const presentation = {}
  let typeByIndent = []
  let numberedCounts = []

  for (const block of blocks) {
    if (!LIST_BLOCK_TYPES.has(block.type)) {
      typeByIndent = []
      numberedCounts = []
      continue
    }

    const indent = blockIndentLevel(block)
    typeByIndent = typeByIndent.slice(0, indent + 1)
    numberedCounts = numberedCounts.slice(0, indent + 1)

    if (typeByIndent[indent] !== block.type) numberedCounts[indent] = 0
    typeByIndent[indent] = block.type

    let number = null
    if (block.type === 'numbered_list') {
      numberedCounts[indent] = (numberedCounts[indent] ?? 0) + 1
      number = numberedCounts[indent]
    } else {
      numberedCounts[indent] = 0
    }

    presentation[block.id] = { indent, number }
  }

  return presentation
}

export function canMergeBlocks(previousBlock, currentBlock) {
  if (!previousBlock || !currentBlock) return false
  if (!MERGEABLE_BLOCK_TYPES.has(previousBlock.type) || !MERGEABLE_BLOCK_TYPES.has(currentBlock.type)) return false
  return previousBlock.type === currentBlock.type
}

export function getListSubtreeEndIndex(sourceBlocks, startIndex) {
  const startBlock = sourceBlocks[startIndex]
  if (!startBlock || !LIST_BLOCK_TYPES.has(startBlock.type)) return startIndex
  const startIndent = blockIndentLevel(startBlock)
  let endIndex = startIndex
  for (let index = startIndex + 1; index < sourceBlocks.length; index += 1) {
    const candidate = sourceBlocks[index]
    if (!LIST_BLOCK_TYPES.has(candidate?.type)) break
    if (blockIndentLevel(candidate) <= startIndent) break
    endIndex = index
  }
  return endIndex
}

export function getStructuralRanges(sourceBlocks, blockIds) {
  const seen = new Set()
  const sortedIndexes = (Array.isArray(blockIds) ? blockIds : [blockIds])
    .map((id) => sourceBlocks.findIndex((block) => block.id === id))
    .filter((index) => index >= 0 && !seen.has(index) && seen.add(index))
    .sort((left, right) => left - right)

  const ranges = []
  for (const startIndex of sortedIndexes) {
    const endIndex = getListSubtreeEndIndex(sourceBlocks, startIndex)
    const previous = ranges[ranges.length - 1]
    if (previous && startIndex <= previous.end + 1) {
      previous.end = Math.max(previous.end, endIndex)
    } else {
      ranges.push({ start: startIndex, end: endIndex })
    }
  }
  return ranges
}

export function getStructuralBlockIds(sourceBlocks, blockIds) {
  return getStructuralRanges(sourceBlocks, blockIds)
    .flatMap(({ start, end }) => sourceBlocks.slice(start, end + 1).map((block) => block.id))
}

export function getContainingStructuralRange(sourceBlocks, index) {
  const block = sourceBlocks[index]
  if (!block) return null
  if (!LIST_BLOCK_TYPES.has(block.type)) return { start: index, end: index }
  let startIndex = index
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const candidate = sourceBlocks[cursor]
    if (!LIST_BLOCK_TYPES.has(candidate?.type)) break
    if (getListSubtreeEndIndex(sourceBlocks, cursor) >= index) {
      startIndex = cursor
      continue
    }
    break
  }
  return { start: startIndex, end: getListSubtreeEndIndex(sourceBlocks, startIndex) }
}

export function findPreviousMoveRange(sourceBlocks, range) {
  const currentBlock = sourceBlocks[range?.start]
  if (!currentBlock || range.start <= 0) return null

  if (!LIST_BLOCK_TYPES.has(currentBlock.type)) {
    return getContainingStructuralRange(sourceBlocks, range.start - 1)
  }

  const currentIndent = blockIndentLevel(currentBlock)
  for (let index = range.start - 1; index >= 0; index -= 1) {
    const candidate = sourceBlocks[index]
    if (!LIST_BLOCK_TYPES.has(candidate?.type)) {
      return currentIndent === 0 ? { start: index, end: index } : null
    }
    const candidateIndent = blockIndentLevel(candidate)
    if (candidateIndent < currentIndent) return null
    if (candidateIndent === currentIndent) {
      return { start: index, end: getListSubtreeEndIndex(sourceBlocks, index) }
    }
  }
  return null
}

export function findNextMoveRange(sourceBlocks, range) {
  const currentBlock = sourceBlocks[range?.start]
  if (!currentBlock || range.end >= sourceBlocks.length - 1) return null

  if (!LIST_BLOCK_TYPES.has(currentBlock.type)) {
    return getContainingStructuralRange(sourceBlocks, range.end + 1)
  }

  const currentIndent = blockIndentLevel(currentBlock)
  for (let index = range.end + 1; index < sourceBlocks.length;) {
    const candidate = sourceBlocks[index]
    if (!LIST_BLOCK_TYPES.has(candidate?.type)) {
      return currentIndent === 0 ? { start: index, end: index } : null
    }
    const candidateIndent = blockIndentLevel(candidate)
    if (candidateIndent < currentIndent) return null
    if (candidateIndent === currentIndent) {
      return { start: index, end: getListSubtreeEndIndex(sourceBlocks, index) }
    }
    index = getListSubtreeEndIndex(sourceBlocks, index) + 1
  }
  return null
}

export function getInsertionIndex(sourceBlocks, blockIds, placement = 'after') {
  const ranges = getStructuralRanges(sourceBlocks, blockIds)
  if (!ranges.length) return sourceBlocks.length
  return placement === 'before'
    ? ranges[0].start
    : ranges[ranges.length - 1].end + 1
}

export function moveStructuralRange(sourceBlocks, range, direction) {
  if (!range) return sourceBlocks
  if (direction < 0) {
    const previousRange = findPreviousMoveRange(sourceBlocks, range)
    if (!previousRange) return sourceBlocks
    return [
      ...sourceBlocks.slice(0, previousRange.start),
      ...sourceBlocks.slice(range.start, range.end + 1),
      ...sourceBlocks.slice(previousRange.start, range.start),
      ...sourceBlocks.slice(range.end + 1),
    ]
  }

  const nextRange = findNextMoveRange(sourceBlocks, range)
  if (!nextRange) return sourceBlocks
  return [
    ...sourceBlocks.slice(0, range.start),
    ...sourceBlocks.slice(nextRange.start, nextRange.end + 1),
    ...sourceBlocks.slice(range.start, range.end + 1),
    ...sourceBlocks.slice(nextRange.end + 1),
  ]
}
