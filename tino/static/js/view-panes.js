import { WindowDrag } from './window-drag.js'

const STORAGE_KEY = 'mathino:windows'
const PREVIEWS = [1, 2]

/** Below this width there is only room for one preview beside the file list. */

const NARROW = window.matchMedia('(width <= 900px)')

/**
 * Decides which windows are visible:
 *
 * - the overview, alone
 * - preview 1 and/or preview 2; one of them is active and gets the clicked files
 * - the editor with one preview, only for users who may see the source
 *
 * Two windows side by side can be swapped by dragging.
 *
 * There is never an empty screen: closing the last preview opens the overview.
 */

export class ViewPanes {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._sourceAllowed = false
    this._workspace = document.querySelector('.workspace')
    this._load()
  }

  /** The preview that gets the next clicked file: 1 or 2. */

  get active() {
    return this._active
  }

  /** Whether editor and preview are shown instead of the two previews. */

  get isEditorMode() {
    return this._sourceAllowed && this._editor
  }

  /** Whether a preview can be seen, apart from an image gallery covering it. */

  isShown(number) {
    if (this.app.overview.isOpen)
      return false
    return this.isEditorMode ? number === 1 && this._editorPreview : this._shown.has(number)
  }

  /** Bind the toolbar buttons and the windows themselves. */

  bind() {
    new WindowDrag(() => this._swap()).bind()
    ViewPanes._button('btn-toggle-editor').addEventListener('click', () => this._toggleEditor())
    PREVIEWS.forEach(number => {
      ViewPanes._button('btn-toggle-preview-' + number)
        .addEventListener('click', () => this._togglePreview(number))
      this.app.preview.pane(number).root
        .addEventListener('pointerdown', () => this.activate(number))
    })
  }

  /** @param {boolean} sourceAllowed - Whether the user may see the source at all. */

  apply(sourceAllowed) {
    this._sourceAllowed = sourceAllowed
    this.render()
  }

  /** Make a visible preview the one that gets the clicked files. */

  activate(number) {
    if (this.isEditorMode || number === this._active || !this._shown.has(number))
      return
    this._active = number
    this.render()
    this.app.preview.focusActive()
  }

  /** The overview takes the place of all windows; `leaveOverview` brings them back. */

  enterOverview() {
    this._before = new Set(this._shown)
    this._shown.clear()
  }

  leaveOverview() {
    this._shown = new Set(this._before)
  }

  /** Something else replaces the overview: only the editor keeps its state. */

  overviewClosed() {
    if (this.isEditorMode)
      this.leaveOverview()
  }

  /** A file was opened: without any visible preview the active one appears. */

  ensurePreview() {
    if (!this._shown.size)
      this._shown.add(this._active)
  }

  /** Exchange left and right: editor and preview, or the two previews. */

  _swap() {
    if (this.isEditorMode && !this.app.overview.isOpen)
      this._editorRight = !this._editorRight
    else
      this._previewsSwapped = !this._previewsSwapped
    this.render()
  }

  _togglePreview(number) {
    if (this.app.overview.isOpen) {
      this._editor = false
      this.app.gallery.close()
      this._show(number)
      this.app.overview.close()
    }
    else if (this.isEditorMode)
      this._toggleEditorPreview()
    else if (this.app.gallery.isOpen) {
      this.app.gallery.close()
      this._show(number)
    }
    else if (!this._shown.has(number))
      this._show(number)
    else if (NARROW.matches && number !== this._active)
      this.activate(number)
    else
      this._hide(number)
  }

  _toggleEditorPreview() {
    if (this.app.gallery.isOpen) {
      this.app.gallery.close()
      this._editorPreview = true
    }
    else
      this._editorPreview = !this._editorPreview
    this.render()
  }

  _show(number) {
    this._shown.add(number)
    this._active = number
    this.render()
    this.app.preview.focusActive()
  }

  _hide(number) {
    const other = PREVIEWS.find(item => item !== number)
    if (this._shown.has(other)) {
      this._shown.delete(number)
      this._active = other
      this.render()
      this.app.preview.focusActive()
    }
    else if (this.app.bucket)
      this.app.overview.open(this.app.bucket)
  }

  _toggleEditor() {
    const fromOverview = this.app.overview.isOpen
    this._editor = fromOverview || !this._editor
    if (fromOverview)
      this.app.overview.close()
    this.ensurePreview()
    this.render()
    this.app.preview.update()
    if (this._editor && !this.app.currentFile && this.app.openTabs.length)
      this.app.editor.openFile(this.app.openTabs[0])
  }

  /** Bring buttons, windows and their contents in line with the state. */

  render() {
    const isOverview = this.app.overview.isOpen
    if (!isOverview)
      this.ensurePreview()
    const isEditorMode = this.isEditorMode && !isOverview
    const isSplit = !isEditorMode && this._shown.size === PREVIEWS.length
    this._workspace.classList.toggle('editor-hidden', !isEditorMode)
    this._workspace.classList.toggle('preview-hidden', isEditorMode && !this._editorPreview)
    this._workspace.classList.toggle('preview-split', isSplit)
    this._workspace.classList.toggle('swap-editor', isEditorMode && this._editorRight)
    this._workspace.classList.toggle('swap-previews', !isEditorMode && this._previewsSwapped)
    this._workspace.classList.toggle(
      'side-by-side', isSplit || (isEditorMode && this._editorPreview),
    )
    const editorButton = ViewPanes._button('btn-toggle-editor')
    editorButton.classList.toggle('hidden', !this._sourceAllowed)
    ViewPanes._setPressed(editorButton, isEditorMode)
    PREVIEWS.forEach(number => this._renderPreview(number, isEditorMode, isSplit))
    this._save()
    this.app.preview.sync()
    this.app.fileTree.highlight()
  }

  _renderPreview(number, isEditorMode, isSplit) {
    const isShown = this.isShown(number)
    const button = ViewPanes._button('btn-toggle-preview-' + number)
    const name = isEditorMode ? 'Preview' : 'Preview ' + number
    button.querySelector('.btn-label').textContent = name
    button.title = (isShown ? 'Hide ' : 'Show ') + name
    button.classList.toggle('hidden', isEditorMode && number > 1)
    button.style.order = !isEditorMode && this._previewsSwapped ? PREVIEWS.length - number : ''
    ViewPanes._setPressed(button, isShown && !this.app.gallery.isOpen)
    const pane = this.app.preview.pane(number)
    pane.root.classList.toggle('preview-closed', !isShown)
    pane.root.classList.toggle('active-pane', isSplit && number === this._active)
    pane.setSplit(isSplit)
    pane.setLabel(name)
  }

  static _setPressed(button, isPressed) {
    button.classList.toggle('active', isPressed)
    button.setAttribute('aria-pressed', String(isPressed))
  }

  static _button(id) {
    return document.getElementById(id)
  }

  _save() {
    const shown = this.app.overview.isOpen ? this._before : this._shown
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      active: this._active, editor: this._editor,
      editorPreview: this._editorPreview, editorRight: this._editorRight,
      previewsSwapped: this._previewsSwapped, shown: [...shown],
    }))
  }

  _load() {
    let saved = ViewPanes._oldState()
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || saved
    }
    catch {
      // Start with the default windows.
    }
    this._editor = saved.editor ?? true
    this._editorPreview = saved.editorPreview ?? true
    this._editorRight = Boolean(saved.editorRight)
    this._previewsSwapped = Boolean(saved.previewsSwapped)
    this._active = PREVIEWS.includes(saved.active) ? saved.active : 1
    this._shown = new Set(PREVIEWS.filter(number => (saved.shown || [1]).includes(number)))
    this._shown.add(this._active)
    this._before = new Set(this._shown)
  }

  /** Before there were two previews only the hidden one of two panes was stored. */

  static _oldState() {
    const hidden = localStorage.getItem('tino:hidden-panes')
    return { editor: hidden !== 'editor', editorPreview: hidden !== 'preview' }
  }

}
