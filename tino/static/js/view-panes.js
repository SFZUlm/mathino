import { taskPathOf } from './task-kind.js'
import { WindowDrag } from './window-drag.js'
import { t } from './i18n.js'

const STORAGE_KEY = 'mathino:windows'
const PREVIEWS = [1, 2]

/** Below this width there is only room for one preview beside the file list. */

const NARROW = window.matchMedia('(width <= 900px)')

/**
 * Decides which windows are visible, never more than two:
 *
 * - the overview, alone or with one preview beside it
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

  /** Use the active window from another device, before anything is shown. */

  useActive(number) {
    this._active = number
    this._shown.add(number)
    this._before.add(number)
  }

  /** Whether editor and preview are shown instead of the two previews. */

  get isEditorMode() {
    return this._sourceAllowed && this._editor && !this.app.overview.isOpen
  }

  /** Whether a preview can be seen, apart from an image gallery covering it. */

  isShown(number) {
    return this.isEditorMode ? number === 1 && this._editorPreview : this._shown.has(number)
  }

  /** Whether any file is visible, also beside the overview. */

  get hasFile() {
    return this.isEditorMode || [1, 2].some(number => this.isShown(number))
  }

  /** Bind the toolbar buttons and the windows themselves. */

  bind() {
    new WindowDrag(windows => this._swap(windows)).bind()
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

  /** The overview opens: of the previews only the active one stays beside it. */

  enterOverview() {
    const isBeside = this.app.preview.activeFile && !NARROW.matches
      && (this.isEditorMode ? this._editorPreview : this._shown.has(this._active))
    this._before = new Set(this._shown)
    this._replaced = null
    if (isBeside)
      this._preferTask()
    this._shown = new Set(isBeside ? [this._active] : [])
  }

  /** The rating is about the task, so it is shown instead of its solution. */

  _preferTask() {
    const file = this.app.preview.activeFile
    const task = { path: taskPathOf(file.path), slug: file.slug }
    if (task.path === file.path || !this.app.fileTree.filesOf(task.slug).has(task.path))
      return
    const other = PREVIEWS.find(number => number !== this._active)
    if (!this.isEditorMode && this._shown.has(other) && this.app.preview.isIn(other, task))
      this._active = other
    else {
      this._replaced = { file, number: this._active, task }
      this.app.preview.assign(this._active, task)
    }
  }

  /** Back to the windows from before, with the preview used in the meantime. */

  leaveOverview() {
    const { file, number, task } = this._replaced || {}
    if (file && this.app.preview.isIn(number, task))
      this.app.preview.assign(number, file)
    this._replaced = null
    this._shown = this._before.has(this._active)
      ? new Set(this._before) : new Set([this._active])
  }

  /** A file was opened: the active preview has to be visible. */

  revealActive() {
    if (!this.app.overview.isOpen)
      this._ensurePreview()
    else if (NARROW.matches)
      this.app.overview.close()
    else
      this._shown = new Set([this._active])
  }

  _ensurePreview() {
    if (!this._shown.size)
      this._shown.add(this._active)
  }

  /** Exchange left and right of the two windows that were dragged together. */

  _swap(windows) {
    if (windows.includes('overview'))
      this._overviewRight = !this._overviewRight
    else if (windows.includes('editor'))
      this._editorRight = !this._editorRight
    else
      this._previewsSwapped = !this._previewsSwapped
    this.render()
  }

  _togglePreview(number) {
    if (this.app.overview.isOpen)
      this._togglePreviewBeside(number)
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

  /** Beside the overview there is room for one preview. */

  _togglePreviewBeside(number) {
    const isShown = this._shown.has(number)
    this._shown = new Set(isShown ? [] : [number])
    if (!isShown)
      this._active = number
    if (NARROW.matches)
      this.app.overview.leave()
    else
      this.render()
  }

  /** Only the overview stays, with all of its tasks. */

  hideBeside() {
    this._shown.clear()
    this.render()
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

  /** Open a file in the other window, which leaves the current one as it is. */

  openBeside(file) {
    const other = PREVIEWS.find(number => number !== this._active)
    this.app.preview.assign(other, file)
    if (this.app.overview.isOpen) {
      this._before = new Set(PREVIEWS)
      this.app.overview.leave()
    }
    if (NARROW.matches)
      this._show(other)
    else {
      this._shown.add(other)
      this.render()
    }
  }

  _hide(number) {
    const other = PREVIEWS.find(item => item !== number)
    if (this._shown.has(other)) {
      this._shown.delete(number)
      this._active = other
      this.render()
      this.app.preview.focusActive()
    }
    else if (this.app.bucket) {
      this._shown.clear()
      this.app.overview.open(this.app.bucket)
    }
  }

  _toggleEditor() {
    const fromOverview = this.app.overview.isOpen
    this._editor = fromOverview || !this._editor
    if (fromOverview)
      this.app.overview.leave()
    else {
      this.render()
      this.app.preview.update()
    }
    if (this._editor && !this.app.currentFile && this.app.openTabs.length)
      this.app.editor.openFile(this.app.openTabs[0])
  }

  /** Bring buttons, windows and their contents in line with the state. */

  render() {
    const isOverview = this.app.overview.isOpen
    if (!isOverview)
      this._ensurePreview()
    const { isEditorMode } = this
    const isSplit = !isEditorMode && this._shown.size === PREVIEWS.length
    const isBeside = isOverview && this._shown.size > 0
    this._workspace.classList.toggle('editor-hidden', !isEditorMode)
    this._workspace.classList.toggle('preview-hidden', isEditorMode && !this._editorPreview)
    this._workspace.classList.toggle('preview-split', isSplit)
    this._workspace.classList.toggle('swap-editor', isEditorMode && this._editorRight)
    this._workspace.classList.toggle('swap-previews', isSplit && this._previewsSwapped)
    this._workspace.classList.toggle('swap-overview', isBeside && this._overviewRight)
    this._workspace.classList.toggle('preview-beside', isBeside)
    this._workspace.classList.toggle(
      'side-by-side', isSplit || isBeside || (isEditorMode && this._editorPreview),
    )
    const editorButton = ViewPanes._button('btn-toggle-editor')
    editorButton.classList.toggle('hidden', !this._sourceAllowed)
    ViewPanes._setPressed(editorButton, isEditorMode)
    PREVIEWS.forEach(number => this._renderPreview(number, isEditorMode, isSplit))
    this._save()
    this.app.place.note()
    this.app.preview.sync()
    this.app.fileTree.highlight()
    this.app.overview.focusTask()
  }

  _renderPreview(number, isEditorMode, isSplit) {
    const isShown = this.isShown(number)
    const button = ViewPanes._button('btn-toggle-preview-' + number)
    const name = isEditorMode ? t('Preview') : t('Preview') + ' ' + number
    button.querySelector('.btn-label').textContent = name
    button.title = t(isShown ? 'Hide {name}' : 'Show {name}', { name })
    button.classList.toggle('hidden', isEditorMode && number > 1)
    button.style.order = !isEditorMode && this._previewsSwapped ? PREVIEWS.length - number : ''
    ViewPanes._setPressed(button, isShown && !this.app.gallery.isOpen)
    const pane = this.app.preview.pane(number)
    pane.root.classList.toggle('preview-closed', !isShown)
    pane.root.classList.toggle('active-pane', isSplit && number === this._active)
    pane.setSplit(isSplit || (this.app.overview.isOpen && isShown))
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
      overviewRight: this._overviewRight, previewsSwapped: this._previewsSwapped, shown: [...shown],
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
    this._overviewRight = Boolean(saved.overviewRight)
    this._previewsSwapped = Boolean(saved.previewsSwapped)
    this._active = PREVIEWS.includes(saved.active) ? saved.active : 1
    this._shown = new Set(PREVIEWS.filter(number => (saved.shown || [1]).includes(number)))
    this._shown.add(this._active)
    this._before = new Set(this._shown)
    this._replaced = null
  }

  /** Before there were two previews only the hidden one of two panes was stored. */

  static _oldState() {
    const hidden = localStorage.getItem('tino:hidden-panes')
    return { editor: hidden !== 'editor', editorPreview: hidden !== 'preview' }
  }

}
