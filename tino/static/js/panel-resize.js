import {
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH_LEFT,
  PANEL_MIN_WIDTH_RIGHT,
} from './constants.js'

const STORAGE_KEY = 'tino:panel-widths'

/**
 * Manages drag-to-resize handles for workspace panels, with mouse, pen and
 * touch. Panel widths are persisted in localStorage across sessions.
 */

export class PanelResize {

  /**
   * Attach a resize handle to a target panel and restore any saved width.
   * @param {string} handleId - DOM id of the drag handle.
   * @param {Function} getTarget - Returns the panel element.
   * @param {string} direction - 'left' for the file list, 'right' for a window.
   */

  init(handleId, getTarget, direction) {
    const handle = document.getElementById(handleId)
    const saved = PanelResize._loadWidths()[handleId]
    if (saved)
      PanelResize._setWidth(getTarget(), saved, direction)
    handle.addEventListener('pointerdown', evt => {
      if (!evt.button)
        PanelResize._drag(evt, handle, getTarget(), direction)
    })
  }

  static _drag(evt, handle, target, direction) {
    evt.preventDefault()
    const startX = evt.clientX
    const { left, width } = target.getBoundingClientRect()

    /* Swapped windows have their handle on the other side. */

    const sign = left + width / 2 < startX ? 1 : -1
    const { max, min } = PanelResize._limits(target, width, direction)
    let current = width
    const move = moveEvt => {
      current = Math.max(min, Math.min(max, width + sign * (moveEvt.clientX - startX)))
      PanelResize._setWidth(target, current, direction)
    }
    const stop = () => {
      handle.classList.remove('active')
      document.body.classList.remove('panel-resizing')
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
      PanelResize._saveWidth(handle.id, current)
    }
    handle.classList.add('active')
    document.body.classList.add('panel-resizing')
    handle.setPointerCapture(evt.pointerId)
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }

  /** Two windows share their space freely, each one keeps a minimum. */

  static _limits(target, width, direction) {
    if (direction === 'left')
      return { max: PANEL_MAX_WIDTH, min: PANEL_MIN_WIDTH_LEFT }
    const others = [...document.querySelectorAll('.panel[data-window]')]
      .filter(panel => panel !== target)
      .reduce((sum, panel) => sum + panel.getBoundingClientRect().width, 0)
    const max = Math.max(width, width + others - PANEL_MIN_WIDTH_RIGHT)
    return { max, min: Math.min(width, PANEL_MIN_WIDTH_RIGHT) }
  }

  /** Windows may shrink, for example when a tablet is turned. */

  static _setWidth(target, width, direction) {
    target.style.width = `${width}px`
    target.style.flex = direction === 'left' ? 'none' : `0 1 ${width}px`
  }

  static _loadWidths() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}
    }
    catch {
      return {}
    }
  }

  static _saveWidth(handleId, width) {
    const saved = PanelResize._loadWidths()
    saved[handleId] = Math.round(width)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
  }

}
