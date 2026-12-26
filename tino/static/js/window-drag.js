/** The pointer has to move this far (px) before a click becomes a drag. */

const THRESHOLD = 6

/**
 * Swaps two windows by dragging one onto the other, either by its header or by
 * its button in the toolbar. Works with mouse, pen and touch.
 */

export class WindowDrag {

  /** @param {Function} onSwap - Called with the names of both windows after a drop. */

  constructor(onSwap) {
    this._onSwap = onSwap
    this._drag = null
  }

  bind() {
    document.querySelectorAll('[data-window] > .panel-header, .toolbar-btn[data-window]')
      .forEach(handle => handle.addEventListener('pointerdown', evt => this._start(evt, handle)))
    window.addEventListener('pointermove', evt => this._move(evt))
    window.addEventListener('pointerup', evt => this._end(evt))
    window.addEventListener('pointercancel', () => this._stop())
    window.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this._stop()
    })
  }

  /** Buttons and tabs inside a header keep their own clicks. */

  _start(evt, handle) {
    const inner = evt.target.closest('button, .tab')
    if (evt.button || (inner && inner !== handle))
      return
    const source = handle.closest('[data-window]')
    this._drag = { handle, isMoving: false, source, target: null, x: evt.clientX, y: evt.clientY }
  }

  _move(evt) {
    const drag = this._drag
    if (!drag)
      return
    const distance = Math.hypot(evt.clientX - drag.x, evt.clientY - drag.y)
    if (!drag.isMoving && distance < THRESHOLD)
      return
    if (!drag.isMoving) {
      drag.isMoving = true
      document.body.classList.add('window-dragging')
      drag.source.classList.add('drag-source')
    }
    const target = WindowDrag._targetAt(evt, drag.source)
    if (target === drag.target)
      return
    if (drag.target)
      drag.target.classList.remove('drag-target')
    drag.target = target
    if (target)
      target.classList.add('drag-target')
  }

  /** The other window (or its button) under the pointer, or null. */

  static _targetAt(evt, source) {
    const el = document.elementFromPoint(evt.clientX, evt.clientY)
    const target = el && el.closest('[data-window]')
    return target && target.dataset.window !== source.dataset.window ? target : null
  }

  _end() {
    const drag = this._drag
    this._stop()
    if (!drag || !drag.isMoving)
      return
    WindowDrag._swallowClick(drag.handle)
    if (drag.target)
      this._onSwap([drag.source.dataset.window, drag.target.dataset.window])
  }

  /** Releasing the pointer over the button it started on would also click it. */

  static _swallowClick(handle) {
    const swallow = evt => {
      evt.stopImmediatePropagation()
      evt.preventDefault()
    }
    handle.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => handle.removeEventListener('click', swallow, { capture: true }), 0)
  }

  _stop() {
    if (!this._drag)
      return
    document.body.classList.remove('window-dragging')
    this._drag.source.classList.remove('drag-source')
    if (this._drag.target)
      this._drag.target.classList.remove('drag-target')
    this._drag = null
  }

}
