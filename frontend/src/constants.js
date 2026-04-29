export const COLUMN_DEFS = [
  { id: 'index',      label: '#',           width: 44,  minWidth: 38,  sortable: false, alwaysOn: true  },
  { id: 'raw_similarity', label: 'Raw Sim', width: 96,  minWidth: 76,  sortable: true,  alwaysOn: false },
  { id: 'normalized_similarity', label: 'Norm Sim', width: 96,  minWidth: 76,  sortable: true,  alwaysOn: false },
  { id: 'read',       label: '',            width: 34,  minWidth: 30,  sortable: false, alwaysOn: false },
  { id: 'title',      label: 'Title',       width: 320, minWidth: 180, sortable: true,  alwaysOn: true  },
  { id: 'authors',    label: 'Authors',     width: 160, minWidth: 100, sortable: true,  alwaysOn: false },
  { id: 'date',       label: 'Published',   width: 102, minWidth: 86,  sortable: true,  alwaysOn: false },
  { id: 'added',      label: 'Added',       width: 80,  minWidth: 70,  sortable: true,  alwaysOn: false },
  { id: 'citations',  label: 'Citations',   width: 88,  minWidth: 76,  sortable: true,  alwaysOn: false },
  { id: 'tags',       label: 'Tags',        width: 170, minWidth: 110, sortable: false, alwaysOn: false },
  { id: 'survey_topics', label: 'Survey',   width: 190, minWidth: 120, sortable: false, alwaysOn: false },
  { id: 'arxiv_id',   label: 'Identifier',  width: 132, minWidth: 110, sortable: false, alwaysOn: false },
  { id: 'notes',      label: 'Notes',       width: 140, minWidth: 100, sortable: false, alwaysOn: false },
]

export const DEFAULT_VISIBLE_COLS = ['index', 'read', 'title', 'authors', 'date', 'citations', 'tags']
export const DEFAULT_COLUMN_WIDTHS = Object.fromEntries(COLUMN_DEFS.map((col) => [col.id, col.width]))
