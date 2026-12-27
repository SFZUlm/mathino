const KEY = 'mathino:place'
const SAVE_MS = 800

/** Set as long as this browser tab lives, so reloading it goes on right here. */

const VISITED = 'mathino:visited'

const read = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY))
  }
  catch {
    return null
  }
}

/**
 * Remembers where the user stopped: the files in the windows and whether the
 * overview was open. The server keeps it, so it is the same on every device;
 * without an answer of the server this browser still knows its own place.
 */

export class Place {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._isReady = false
    this._last = null
  }

  /** Get the place and put its files into the windows. */

  async load() {
    this._isReload = Boolean(sessionStorage.getItem(VISITED))
    sessionStorage.setItem(VISITED, 'yes')
    const saved = this._isReload ? null : await this.app.api.place().catch(() => null)
    this._place = saved || read()
    if (saved) {
      this.app.preview.useFiles(saved.files)
      this.app.viewPanes.useActive(saved.active)
    }
  }

  /**
   * Open the overview again if it was open. Somebody who followed a link to a
   * file wants to see that file instead.
   */

  async restore(isLink) {
    const { bucket, is_beside: isBeside, is_overview: isOverview } = this._place || {}
    if (isOverview && (this._isReload || !isLink) && this.app.fileTree.roleOf(bucket)
      && await this.app.activateBucket(bucket)) {
      await this.app.overview.open(bucket)
      if (!isBeside)
        this.app.viewPanes.hideBeside()
    }
    this._isReady = true
    this.note()
    window.addEventListener('pagehide', () => this._send(true))
  }

  /** Something else is shown now: save it, but not every single step. */

  note() {
    if (!this._isReady)
      return
    const place = JSON.stringify(this._current())
    if (place === this._last)
      return
    this._last = place
    this._isSaved = false
    localStorage.setItem(KEY, place)
    clearTimeout(this._timer)
    this._timer = setTimeout(() => this._send(), SAVE_MS)
  }

  _current() {
    const { overview, preview, viewPanes } = this.app
    return {
      active: viewPanes.active, bucket: this.app.bucket, files: preview.files,
      is_beside: overview.isOpen && viewPanes.isShown(viewPanes.active), is_overview: overview.isOpen,
    }
  }

  /** Without connection it stays in this browser. */

  _send(isLeaving = false) {
    if (this._isSaved || !this._last)
      return
    this._isSaved = true
    clearTimeout(this._timer)
    this.app.api.savePlace(JSON.parse(this._last), isLeaving).catch(() => {
      this._isSaved = false
    })
  }

}
