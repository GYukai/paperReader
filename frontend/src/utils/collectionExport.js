import { hasRealArxivId } from './papers'

const EXPORT_FORMATS = {
  plain: {
    extension: 'txt',
    mimeType: 'text/plain;charset=utf-8',
    label: 'plain text',
  },
  biblatex: {
    extension: 'bib',
    mimeType: 'application/x-bibtex;charset=utf-8',
    label: 'BibLaTeX',
  },
}

export function getPaperExportUrl(paper) {
  if (hasRealArxivId(paper)) {
    return `https://arxiv.org/abs/${String(paper.arxiv_id).trim()}`
  }

  const url = String(paper?.url || '').trim()
  if (url) return url

  return String(paper?.pdf_url || '').trim()
}

export function formatCollectionPlainExport(papers) {
  return papers
    .map((paper) => {
      const title = String(paper?.title || 'Untitled').trim()
      const url = getPaperExportUrl(paper)
      return [title, url].filter(Boolean).join(' ')
    })
    .join('\n')
}

export function formatCollectionExport(papers, format) {
  if (format === 'plain') return formatCollectionPlainExport(papers)
  if (format === 'biblatex') throw new Error('BibLaTeX export is handled by the API.')
  throw new Error(`Unsupported export format: ${format}`)
}

export function getCollectionExportMeta(format) {
  const meta = EXPORT_FORMATS[format]
  if (!meta) throw new Error(`Unsupported export format: ${format}`)
  return meta
}

export function getCollectionExportFilename(collection, format) {
  const { extension } = getCollectionExportMeta(format)
  const baseName = String(collection?.name || 'collection')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
  return `${baseName || 'collection'}.${extension}`
}
