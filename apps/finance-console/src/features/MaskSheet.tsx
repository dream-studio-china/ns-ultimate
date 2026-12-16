import { useEffect, useRef, useState } from 'react'
import { Button, Sheet } from '../ui'
import { useI18n } from '../i18n'

interface Rect { x: number; y: number; width: number; height: number }
interface Point { x: number; y: number }

export function MaskSheet({ open, onClose, imageUrl, onApply }: { open: boolean; onClose: () => void; imageUrl: string; onApply: (dataUrl: string) => void }) {
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [masks, setMasks] = useState<Rect[]>([])
  const [drag, setDrag] = useState<{ start: Point; current: Point } | null>(null)
  const dragRef = useRef<{ start: Point; current: Point } | null>(null)
  dragRef.current = drag
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!open) return
    setMasks([])
    setDrag(null)
    setReady(false)
    let cancelled = false
    const image = new Image()
    image.onload = () => {
      if (cancelled) return
      imageRef.current = image
      const canvas = canvasRef.current
      if (canvas) {
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        redraw(image, [], null)
      }
      setReady(true)
    }
    image.onerror = () => { if (!cancelled) setReady(false) }
    image.src = imageUrl
    return () => { cancelled = true }
  }, [open, imageUrl])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !imageRef.current) return
    redraw(imageRef.current, masks, drag)
  }, [masks, drag])

  function redraw(image: HTMLImageElement, nextMasks: Rect[], currentDrag: { start: Point; current: Point } | null) {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    context.fillStyle = '#000000'
    for (const rect of nextMasks) context.fillRect(rect.x, rect.y, rect.width, rect.height)
    if (currentDrag) {
      const rect = dragRect(currentDrag.start, currentDrag.current)
      context.fillRect(rect.x, rect.y, rect.width, rect.height)
    }
  }

  function dragRect(start: Point, current: Point): Rect {
    return { x: Math.min(start.x, current.x), y: Math.min(start.y, current.y), width: Math.abs(current.x - start.x), height: Math.abs(current.y - start.y) }
  }

  function pointFromEvent(event: React.PointerEvent<HTMLCanvasElement>): Point | null {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    return {
      x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * canvas.width / rect.width)),
      y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * canvas.height / rect.height)),
    }
  }

  function apply() {
    const canvas = canvasRef.current
    if (!canvas) return
    onApply(canvas.toDataURL('image/jpeg', 0.86))
    onClose()
  }

  return <Sheet open={open} onClose={onClose} title={t('aiMaskEdit')} className="mask-sheet" footer={<>
    <Button variant="secondary" disabled={masks.length === 0} onClick={() => setMasks((current) => current.slice(0, -1))}>{t('aiMaskUndo')}</Button>
    <Button variant="secondary" disabled={masks.length === 0} onClick={() => setMasks([])}>{t('aiMaskClear')}</Button>
    <Button disabled={!ready} onClick={apply}>{t('aiMaskApply')}</Button>
  </>}>
    <div className="stack">
      <p className="lead">{t('aiMaskHint')}</p>
      <div className="mask-stage">
        <canvas ref={canvasRef} className="mask-canvas" onPointerDown={(event) => {
          if (!ready) return
          const point = pointFromEvent(event)
          if (!point) return
          event.currentTarget.setPointerCapture(event.pointerId)
          setDrag({ start: point, current: point })
        }} onPointerMove={(event) => {
          if (!drag) return
          const point = pointFromEvent(event)
          if (!point) return
          setDrag((current) => current ? { ...current, current: point } : current)
        }} onPointerUp={(event) => {
          if (!drag) return
          const point = pointFromEvent(event) ?? drag.current
          const rect = dragRect(drag.start, point)
          if (rect.width >= 4 && rect.height >= 4) setMasks((current) => [...current, rect])
          setDrag(null)
        }} onPointerCancel={() => setDrag(null)} />
      </div>
    </div>
  </Sheet>
}
