import Modal from './Modal'
import useStore from '../../store'

const SHORTCUTS = [
  ['j / ↓', 'Next paper'],
  ['k / ↑', 'Prev paper'],
  ['a', 'Add paper'],
  ['/', 'Search'],
  ['t', 'Edit tags'],
  ['r', 'Toggle read/unread'],
  ['p', 'Open PDF in browser'],
  ['Enter', 'Open abstract page'],
  ['s', 'Show similar papers'],
  ['g', 'Open graph view'],
  ['e', 'Edit notes'],
  ['D', 'Delete paper'],
  ['I', 'Import .bib file'],
  ['V', 'Toggle list / table view'],
  ['Esc', 'Close modal / cancel'],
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
