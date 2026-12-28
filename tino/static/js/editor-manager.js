import { INDEX_NOT_FOUND, SINGLE_ITEM } from './constants.js'
import { loadSavedTabs, persistTabs } from './tab-store.js'
import { BinaryPreview } from './editor-binary.js'
import { EditorCollab } from './editor-collab.js'
import { EditorInput } from './editor-input.js'
import { EditorToolbar } from './editor-toolbar.js'
import { writeRoute } from './router.js'
import { t } from './i18n.js'
import { withExtension } from './task-kind.js'

const PLACEHOLDER = t('Select a file to start editing...')

/**
 * Manages file loading, saving, tabs, and binary preview.
 * Delegates low-level textarea interactions to EditorInput.
 */

export class EditorManager {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this.input = new EditorInput(app)
    this.toolbar = new EditorToolbar(app)
    this.binary = new BinaryPreview(app, this.toolbar)
    this.collab = new EditorCollab(app)

    /** Lines about title, topic and parts as they were saved, by `bucket/path`. */

    this._heads = new Map()
  }

  /**
   * Open a file in the editor, loading from cache or API, and in the preview.
   * `isNew` is false when the preview shows it already.
   */

  async openFile(path, isNew = true) {
    if (!this.app.bucket)
      return
    this.flushPendingSave()
    if (!this.app.canSeeSource()) {
      await this._openPreviewOnly(path, isNew)
      return
    }

    /* Fetch before mutating the editor, then bail if a newer open superseded us. */

    this._openGeneration = (this._openGeneration || 0) + SINGLE_ITEM
    const gen = this._openGeneration
    const loaded = await this._fetchContent(path)
    if (gen !== this._openGeneration)
      return

    /* Unbind old collab before setContent, else yCollab bleeds new text into the old room. */

    if (path.endsWith('.typ'))
      this.app.gallery.close()
    this.collab.disconnect()
    this._applyLoaded(path, loaded)
    this._activateTab(path, loaded)
    await this.app.preview.showCurrent(isNew)
  }

  /** Readers get no source: just select the file and show the compiled result. */

  async _openPreviewOnly(path, isNew) {
    this.app.gallery.close()
    this.app.currentFile = path
    this.app.openTabs = [path]
    this.app.fileTree.reveal(path)
    this._persistOpenState(path)
    await this.app.preview.showCurrent(isNew)
  }

  /** Save an edit that still waits for the auto-save delay. */

  flushPendingSave() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer)
      this._saveTimer = null
      this.saveCurrentFile()
    }
  }

  _activateTab(path, loaded) {
    this.app.currentFile = path
    this.app.fileTree.reveal(path)
    this.app.els.editor.setPlaceholder('')
    if (this.app.openTabs.indexOf(path) === INDEX_NOT_FOUND)
      this.app.openTabs.push(path)
    this.collab.connect(path)

    /* Restore the remembered caret BEFORE the UI refresh records the cursor;
       otherwise updateCursorPos overwrites the saved position (the freshly
       loaded doc sits at line 1) and _persistOpenState then wipes it. setCursor
       clamps past the file end, so a now-shorter file lands on its last line. */

    const pos = this.app.tabPositions[path]
    if (loaded.kind === 'text' && pos)
      this.app.els.editor.setCursor(pos.line, pos.col)
    this._refreshEditorUi()
    this._persistOpenState(path)
  }

  /**
   * Fetch a file's content WITHOUT mutating the editor, returning a descriptor
   * the caller applies only after confirming the open is still current. A slow
   * fetch for an abandoned tab can therefore never overwrite the active file.
   * @param {string} path - File to load.
   * @returns {Promise<object>} `{ kind: 'text'|'binary', content?, modified? }`.
   */

  async _fetchContent(path) {
    if (path in this.app.fileBuffers)
      return { content: this.app.fileBuffers[path], kind: 'text' }
    const data = await this.app.api.readFile(this.app.bucket, path)
    if (data.binary || BinaryPreview.isImage(path))
      return { kind: 'binary' }
    return { content: data.content, kind: 'text', modified: data.modified }
  }

  /** Apply a fetched descriptor to the editor (called only when current). */

  _applyLoaded(path, loaded) {
    if (loaded.kind === 'binary') {
      this.binary.show(path)
      return
    }
    if (!(path in this.app.fileBuffers)) {
      this.app.fileBuffers[path] = loaded.content
      this.app.fileMtimes[path] = loaded.modified
    }
    this._heads.set(this.app.bucket + '/' + path, this.app.topics.headOf(loaded.content))
    this._showTextEditor(loaded.content)
  }

  _showTextEditor(content) {
    this.app.els.binaryPreview.classList.add('hidden')
    this.app.els.binaryPreview.innerHTML = ''
    const canEdit = this.app.bucketRole === 'editor'
    this.app.els.editor.setContent(content)
    this.app.els.editor.setEditable(canEdit)
    this.app.els.editor.setHidden(false)
    this.toolbar[canEdit ? 'show' : 'hide']()
  }

  _refreshEditorUi() {
    this.input.renderTabs()
    this.input.updateCursorPos()
    this.input.updateStatusBar()
    this.app.els.editor.focus()
  }

  /** Save the current file to the backend. */

  async saveCurrentFile() {
    const path = this.app.currentFile
    if (!this.app.bucket || !path || BinaryPreview.isImage(path) || !(path in this.app.fileBuffers))
      return
    const content = this.app.fileBuffers[path]
    const slug = this.app.bucket
    const result = await this.app.api.saveFile(slug, path, content)
    this.app.fileMtimes[path] = result.modified
    this.app.dirty.delete(path)
    this._rereadHead(slug, path, content)
    await this._refreshAfterSave()
  }

  /** Another title, topic or part has to show in the list and in the overview. */

  _rereadHead(slug, path, content) {
    const head = this.app.topics.headOf(content)
    if (this._heads.get(slug + '/' + path) === head)
      return
    this._heads.set(slug + '/' + path, head)
    this.app.topics.reread(slug)
    this.app.overview.reread(slug)
  }

  async _refreshAfterSave() {
    this.input.renderTabs()
    this.input.updateStatusBar()
    await this.app.preview.update()
    await this.app.fileTree.loadFiles()
  }

  /** Prompt for the name of a new file in a folder, '' for the bucket itself. */

  async createNewFile(folder = '') {
    // eslint-disable-next-line no-alert
    const input = prompt(folder ? t('Name of the new file in the folder “{folder}”:', { folder }) : t('File name:'), '')
    if (!input || !input.trim() || input.trim().endsWith('/') || !this.app.bucket)
      return
    const name = (folder ? folder + '/' : '') + withExtension(input.trim())
    try {
      await this.app.api.createFile(this.app.bucket, name, '')
      await this.app.fileTree.loadFiles()
      await this.openFile(name)
    }
    catch (err) {
      this.app.toast.error(t('Could not create file: {error}', { error: err.message }))
    }
  }

  /** Close a tab and switch to an adjacent one if needed. */

  closeTab(path) {
    const idx = this.app.openTabs.indexOf(path)
    if (idx === INDEX_NOT_FOUND)
      return
    this.app.openTabs.splice(idx, SINGLE_ITEM)
    delete this.app.fileBuffers[path]
    this.app.dirty.delete(path)
    if (this.app.currentFile === path) {
      this.collab.disconnect()
      this._switchAfterClose(idx)
    }
    this.input.renderTabs()
    this.saveTabs()
  }

  /** Close every open tab and clear the editor. */

  closeAllTabs() {
    if (!this.app.openTabs.length)
      return
    this.flushPendingSave()
    this.resetState()
    this.saveTabs()
    writeRoute(this.app.bucket, null)
  }

  _switchAfterClose(idx) {
    if (this.app.openTabs.length > 0 && this.app.viewPanes.isEditorMode) {
      const next = this.app.openTabs[Math.max(0, idx - SINGLE_ITEM)]
      this.openFile(next)
      return
    }
    this._clearEditor()
  }

  _clearEditor() {
    this.collab.disconnect()
    this.app.currentFile = null
    this._showTextEditor('')
    this.app.els.editor.setEditable(false)
    this.app.els.editor.setPlaceholder(PLACEHOLDER)
    this.input.updateStatusBar()
    writeRoute(this.app.bucket, null)
  }

  /** Persist open tabs to localStorage for the current bucket. */

  saveTabs() {
    if (this.app.bucket)
      persistTabs(this.app.bucket, this.app.openTabs, this.app.tabPositions)
  }

  /** Restore saved tabs from localStorage, filtering stale paths. */

  restoreTabs() {
    if (!this.app.bucket)
      return
    const { tabs, positions } =
      loadSavedTabs(this.app.bucket, this.app.fileTree.filePaths)
    if (tabs.length > 0) {
      this.app.openTabs = tabs
      this.app.tabPositions = positions
      this.input.renderTabs()
    }
  }

  _persistOpenState(path) {
    writeRoute(this.app.bucket, path)
    this.saveTabs()
  }

  /** Close tabs for files that no longer exist on disk. */

  reconcileTabs(existingPaths) {
    if (this.app.pinnedPreview && !existingPaths.has(this.app.pinnedPreview))
      this.app.pinnedPreview = null
    const stale = this.app.openTabs.filter(tp => !existingPaths.has(tp))
    if (!stale.length)
      return
    stale.forEach(tp => {
      const idx = this.app.openTabs.indexOf(tp)
      if (idx !== INDEX_NOT_FOUND)
        this.app.openTabs.splice(idx, SINGLE_ITEM)
      delete this.app.fileBuffers[tp]
      this.app.dirty.delete(tp)
    })
    if (this.app.openTabs.includes(this.app.currentFile))
      this.input.renderTabs()
    else
      this._switchAfterClose(0)
    this.saveTabs()
  }

  debounceSave() {
    const delay = this.app.config && this.app.config.saveDebounceMs
    if (!delay)
      return
    clearTimeout(this._saveTimer)
    this._saveTimer = setTimeout(() => this.saveCurrentFile(), delay)
  }

  /** Reset editor state when switching buckets. */

  resetState() {
    this.collab.disconnect()
    this.toolbar.hide()
    this.app.pinnedPreview = null
    this._clearOpenState()
    this._showTextEditor('')
    this.app.els.editor.setEditable(false)
    this.app.els.editor.setPlaceholder(PLACEHOLDER)
    this.app.els.tabBar.innerHTML = ''
  }

  _clearOpenState() {
    this.app.openTabs = []
    this.app.tabPositions = {}
    this.app.currentFile = null
    this.app.fileBuffers = {}
    this.app.fileMtimes = {}
    this.app.dirty.clear()
  }

  /** Bind editor events (delegates to EditorInput). */

  bindEditor() {
    this.input.bind()
    this.toolbar.bind()
  }

}
