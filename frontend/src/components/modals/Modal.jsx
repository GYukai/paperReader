export default function Modal({ onClose, children, wide = false, className = '' }) {
  return (
    <div className="modal" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`modal-box${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`}>
        {children}
      </div>
    </div>
  )
}
