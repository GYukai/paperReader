import { hasRealArxivId } from './papers'

export function toBibTeXKey(paper) {
  const author = (paper.authors?.[0] || 'paper').split(/\s+/).pop()?.toLowerCase() || 'paper'
  const year = (paper.published_date || '').slice(0, 4) || 'nodate'
  const suffixSource = hasRealArxivId(paper) ? paper.arxiv_id : (paper.doi || paper.id)
  const suffix = suffixSource.toString().replace(/[^a-zA-Z0-9]+/g, '')
  return `${author}${year}${suffix}`
}

export function toBibTeXEntry(paper) {
  const authors = (paper.authors || []).join(' and ')
  const year = (paper.published_date || '').slice(0, 4)
  const citationNote = paper.citation_source ? `  note = {Citations: ${paper.citation_count ?? 0} (${paper.citation_source})},\n` : ''
  const doiLine = paper.doi ? `  doi = {${paper.doi}},\n` : ''
  const arxivLines = hasRealArxivId(paper)
    ? `  eprint = {${paper.arxiv_id || ''}},
  archivePrefix = {arXiv},
`
    : ''
  return `@misc{${toBibTeXKey(paper)},
  title = {${paper.title || ''}},
  author = {${authors}},
  year = {${year}},
${doiLine}${arxivLines}  url = {${paper.url || ''}},
${citationNote}}`
}
