import { PreviewPane } from './preview-pane.js'
import { isSimulation } from './simulation.js'
import { t } from './i18n.js'

const STORAGE_KEY = 'mathino:previews'

/**
 * Knows which file belongs to which preview window.
 *
 * With the editor there is one preview, showing the edited (or pinned) file.
 * Without it there are two, each with a file of any bucket.
 */

export class PreviewManager {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._panes = ['preview-panel', 'preview-panel-2']
      .map(id => new PreviewPane(app, document.getElementById(id)))

    /** Files of the two windows: `{ slug, path }` or null. */

    this._files = PreviewManager._load()

    /* Nothing is compiled before the buckets are known. */

    this._isReady = false
    this._isPaused = false
  }

  /** @param {number} number - 1 or 2. */

  pane(number) {
    return this._panes[number - 1]
  }

  /** Files of both windows. */

  get files() {
    return [...this._files]
  }

  /** Use the files from another device, before anything is shown. */

  useFiles(files) {
    files.forEach((file, index) => this.assign(index + 1, file))
  }

  _file(number) {
    return this._files[number - 1]
  }

  /** Put a file into a window; it is shown with the next `sync`. */

  assign(number, file) {
    this._files[number - 1] = file
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this._files))
    this.app.place.note()
  }

  /** The edited file: the pinned one, else the active one. */

  get _edited() {
    const path = this.app.pinnedPreview || this.app.currentFile
    return this.app.bucket && path ? { path, slug: this.app.bucket } : null
  }

  _wanted(number) {
    return this.app.viewPanes.isEditorMode ? this._edited : this._file(number)
  }

  /** The buckets are loaded: forget files the user can't open (any more). */

  start() {
    this._files.forEach((file, index) => {
      if (file && !this.app.fileTree.roleOf(file.slug) && !this.app.simulations.has(file))
        this.assign(index + 1, null)
    })

    /* The file of the address goes to the active window: it must not replace a simulation. */

    const own = this._files.findIndex(file => file && !this.app.simulations.has(file))
    if (this.app.simulations.has(this.activeFile) && own >= 0)
      this.app.viewPanes.useActive(own + 1)
    this._isReady = true
    this.sync()
  }

  /** File of the active window, to go on where the user stopped. */

  get activeFile() {
    return this._file(this.app.viewPanes.active)
  }

  /** File of the active window, or of the other one beside a simulation for all buckets. */

  get activeOwnFile() {
    return [this.activeFile, ...this._files].find(file => file && !this.app.simulations.has(file)) || null
  }

  /** The opened file goes to the active window. */

  async showCurrent(isNew = true) {
    const { active } = this.app.viewPanes
    const file = { path: this.app.currentFile, slug: this.app.bucket }

    /* A simulation keeps its values when its window only becomes the active one. */

    if (isNew || !this.isIn(active, file))
      this.assign(active, file)
    this._isPaused = true
    this.app.viewPanes.revealActive()
    this.app.viewPanes.render()
    this._isPaused = false
    const update = isNew ? this.update() : null
    this.sync()
    await update
  }

  /** Compile the edited or the active file again. */

  async update() {
    const number = this.app.viewPanes.isEditorMode ? 1 : this.app.viewPanes.active
    this._renderPinControls()
    if (this._isReady && this.app.viewPanes.isShown(number))
      await this.pane(number).show(this._wanted(number), true)
  }

  /** Fill the visible windows and empty the hidden ones. */

  sync() {
    if (!this._isReady || this._isPaused)
      return
    this._renderPinControls()
    this._panes.forEach((pane, index) => {
      if (this.app.viewPanes.isShown(index + 1))
        pane.show(this._wanted(index + 1))
      else
        pane.clear()
    })
  }

  /** Another window became active: its file is the current one now. */

  focusActive() {
    const file = this.activeFile

    /* A simulation for all buckets does not take anybody to its bucket. */

    if (file && !this.app.simulations.has(file))
      this.app.fileTree.openIn(file.slug, file.path, false)
  }

  /** Simulations of a bucket were uploaded again: start the shown ones anew. */

  reloadSimulations(slug) {
    this._panes.forEach((pane, index) => {
      const file = this._wanted(index + 1)
      if (this.app.viewPanes.isShown(index + 1) && file && file.slug === slug && isSimulation(file.path))
        pane.show(file, true)
    })
  }

  /** Files of a bucket may be gone. */

  prune(slug, paths) {
    this._files.forEach((file, index) => {
      if (file && file.slug === slug && !paths.has(file.path))
        this.assign(index + 1, null)
    })
    this.sync()
  }

  /** Whether a window has this file. */

  isIn(number, { path, slug }) {
    const file = this._file(number)
    return Boolean(file) && file.slug === slug && file.path === path
  }

  /** `active` for the file of the active window, `other` for that of the other one. */

  markOf(slug, path) {
    if (this.app.viewPanes.isEditorMode)
      return slug === this.app.bucket && path === this.app.currentFile ? 'active' : null
    const { active } = this.app.viewPanes
    if (this.isIn(active, { path, slug }))
      return 'active'
    const other = [1, 2].find(number => number !== active)
    return this.app.viewPanes.isShown(other) && this.isIn(other, { path, slug }) ? 'other' : null
  }

  /** Pin the preview to the current .typ file, or unpin if already pinned. */

  togglePin() {
    if (this.app.pinnedPreview)
      this.app.pinnedPreview = null
    else if (this.app.currentFile && this.app.currentFile.endsWith('.typ'))
      this.app.pinnedPreview = this.app.currentFile
    this.update()
  }

  /** Sync the pin button and pinned-file label with the current pin state. */

  _renderPinControls() {
    const pinned = this.app.pinnedPreview
    const cur = this.app.currentFile
    const canPin = this.app.viewPanes.isEditorMode
      && (Boolean(pinned) || Boolean(cur && cur.endsWith('.typ')))
    const btn = document.getElementById('btn-pin-preview')
    btn.classList.toggle('hidden', !canPin)
    btn.classList.toggle('active', Boolean(pinned))
    btn.title = PreviewManager._pinTitle(pinned)
    PreviewManager._renderPinLabel(this.app.viewPanes.isEditorMode && pinned)
  }

  static _pinTitle(pinned) {
    if (pinned)
      return t('Preview pinned to {name} — click to unpin', { name: pinned })
    return t('Pin preview to this file')
  }

  static _renderPinLabel(pinned) {
    const label = document.getElementById('preview-pin-label')
    label.classList.toggle('hidden', !pinned)
    if (pinned) {
      // Show only the filename; the full path lives in the hover tooltip.
      label.textContent = pinned.split('/').pop()
      label.title = pinned
    }
  }

  /** Bind zoom, PDF download and pin buttons. */

  bindZoom() {
    this._panes.forEach(pane => pane.bind())
    document.getElementById('btn-pin-preview')
      .addEventListener('click', () => this.togglePin())
  }

  /** Show the pages again after other margins were chosen. */

  markWishes() {
    this._panes.forEach(pane => pane.markWish())
  }

  recrop() {
    this._panes.forEach(pane => pane.recrop())
  }

  static _load() {
    try {
      const files = JSON.parse(localStorage.getItem(STORAGE_KEY)) || []
      return [0, 1].map(index => files[index] && files[index].slug && files[index].path
        ? files[index] : null)
    }
    catch {
      return [null, null]
    }
  }

}
