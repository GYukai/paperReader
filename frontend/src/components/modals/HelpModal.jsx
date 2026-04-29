import Modal from './Modal'
import useStore from '../../store'

const SHORTCUTS = [
  ['j / ↓', 'Next paper'],
  ['k / ↑', 'Prev paper'],
  ['a', 'Add paper'],
  ['Cmd/Ctrl+Enter', 'Submit Add Paper'],
  ['/', 'Search'],
  ['t', 'Open tag overlay'],
  ['t → 1..9', 'Apply tag slot 1–9 instantly'],
  ['r', 'Toggle read/unread'],
  ['p', 'Open PDF in browser'],
  ['Enter', 'Edit notes in detail pane'],
  ['s', 'Show similar papers'],
  ['g', 'Open graph view'],
  ['e', 'Open notes overlay'],
  ['⌥/Alt+1..9', 'Toggle topic 1–9 on selected note blocks'],
  ['Cmd/Ctrl+C', 'Copy selected paper as markdown link'],
  ['D', 'Delete paper'],
  ['I', 'Import .bib file'],
  ['V', 'Toggle list / table view'],
  ['Esc', 'Close overlay / modal'],
  ['?', 'Show this help'],
]

export default function HelpModal() {
  const { closeHelp } = useStore()
  return (
    <Modal onClose={closeHelp} wide>
      <div className="modal-title">Keyboard Shortcuts</div>
      <table className="help-table">
        <tbody>
          {SHORTCUTS.map(([key, desc]) => (
            <tr key={key}>
              <td><kbd>{key}</kbd></td>
              <td>{desc}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="modal-actions">
        <button className="btn-secondary" onClick={closeHelp}>Close</button>
      </div>
    </Modal>
  )
}
