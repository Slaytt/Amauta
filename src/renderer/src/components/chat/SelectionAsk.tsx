import { useEffect, useState } from 'react'
import { chatSelection } from '../../lib/selection'

/**
 * Petit bouton « Demander en aparté » qui apparaît sous un passage
 * sélectionné dans un message du chat.
 */
export function SelectionAsk({ onAsk }: { onAsk: (quote: string) => void }) {
  const [anchor, setAnchor] = useState<{ quote: string; x: number; y: number } | null>(null)

  useEffect(() => {
    const update = () => {
      const quote = chatSelection()
      const sel = window.getSelection()
      if (!quote || !sel?.rangeCount) return setAnchor(null)
      const rects = sel.getRangeAt(0).getClientRects()
      const last = rects[rects.length - 1] ?? sel.getRangeAt(0).getBoundingClientRect()
      setAnchor({
        quote,
        x: Math.min(Math.max(8, last.right - 80), window.innerWidth - 190),
        y: Math.min(last.bottom + 6, window.innerHeight - 40)
      })
    }
    // Après le relâchement (souris ou clavier), pas pendant le glissé.
    const onUp = () => setTimeout(update, 0)
    const onChange = () => {
      if (window.getSelection()?.isCollapsed) setAnchor(null)
    }
    const hide = () => setAnchor(null)
    document.addEventListener('mouseup', onUp)
    document.addEventListener('keyup', onUp)
    document.addEventListener('selectionchange', onChange)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('keyup', onUp)
      document.removeEventListener('selectionchange', onChange)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [])

  if (!anchor) return null
  return (
    <button
      className="selection-ask"
      style={{ left: anchor.x, top: anchor.y }}
      // Garde la sélection active au clic.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onAsk(anchor.quote)
        window.getSelection()?.removeAllRanges()
        setAnchor(null)
      }}
    >
      Demander en aparté <kbd>⌘K</kbd>
    </button>
  )
}
