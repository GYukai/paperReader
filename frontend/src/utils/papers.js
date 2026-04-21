export function getPaperIdentifier(paper) {
  const arxivId = (paper?.arxiv_id || '').trim()
  const doi = (paper?.doi || '').trim()
  const sourceType = (paper?.source_type || '').toLowerCase()
  const arxivLooksSyntheticDoi = arxivId.toLowerCase().startsWith('doi:')

  if (doi && (sourceType === 'doi' || arxivLooksSyntheticDoi || !arxivId)) {
    return { label: 'DOI', value: doi }
  }
  if (arxivId && !arxivLooksSyntheticDoi) {
    return { label: 'arXiv', value: arxivId }
  }
  if (doi) {
    return { label: 'DOI', value: doi }
  }
  return { label: '', value: '' }
}

export function getPaperIdentifierText(paper) {
  const identifier = getPaperIdentifier(paper)
  return identifier.value ? `${identifier.label}:${identifier.value}` : ''
}

export function getPaperMetaLine(paper) {
  return paper?.published_date || getPaperIdentifierText(paper) || '—'
}

export function hasRealArxivId(paper) {
  const arxivId = (paper?.arxiv_id || '').trim()
  return Boolean(arxivId && !arxivId.toLowerCase().startsWith('doi:'))
}
