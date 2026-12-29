import { useRef, useState, type ImgHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { X, ZoomIn, ZoomOut } from 'lucide-react'

export function ImageLightbox({ src, alt, className = '', ...rest }: ImgHTMLAttributes<HTMLImageElement>) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [zoom, setZoom] = useState(false)
  const [open, setOpen] = useState(false)
  const show = () => {
    setOpen(true)
    dialog.current?.showModal()
  }
  return <>
    <img {...rest} src={src} alt={alt} tabIndex={0} role="button" aria-label={alt || '查看大图'}
      className={'cursor-zoom-in ' + className}
      onClick={e => { e.preventDefault(); show() }}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show() }
      }} />
    {createPortal(
      <dialog ref={dialog} aria-label="图片预览" className="m-auto h-dvh max-h-none w-screen max-w-none bg-transparent text-white backdrop:bg-black/85 backdrop:backdrop-blur-sm"
        onClose={() => { setZoom(false); setOpen(false) }}>
        <div className="fixed top-5 right-5 z-10 flex gap-4 rounded-full bg-black/55 p-3">
          <button type="button" aria-label={zoom ? '缩小' : '放大'} onClick={() => setZoom(!zoom)}>{zoom ? <ZoomOut /> : <ZoomIn />}</button>
          <button type="button" aria-label="关闭" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        <div className="flex h-full overflow-auto" onClick={e => { if (e.target === e.currentTarget) dialog.current?.close() }}>
          {open && <img src={src} alt={alt} onClick={() => setZoom(!zoom)}
            className={zoom ? 'm-auto w-[180vw] max-w-none shrink-0 cursor-zoom-out' : 'm-auto max-h-[88dvh] max-w-[94vw] cursor-zoom-in rounded-lg'} />}
        </div>
      </dialog>, document.body)}
  </>
}
