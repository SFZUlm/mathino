import { BinaryPreview } from './editor-binary.js'
import { IMAGE_DIR, ImageManager } from './image-manager.js'
import { SIMULATION_DIR, isSimulation } from './simulation.js'
import { isWord } from './word-import.js'
import { t } from './i18n.js'

/**
 * Handles drag-and-drop interactions in the file tree:
 * internal file/folder moves and external file uploads.
 */

export class TreeDrag {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
  }

  /** Bind drag-and-drop upload on the file explorer panel. */

  bindUploadDrop() {
    const zone = document.getElementById('file-explorer')
    zone.addEventListener('dragover', evt => {
      if (evt.dataTransfer.types.includes('text/x-tino-path'))
        return
      evt.preventDefault()
      if (this._canEditTarget(evt))
        this._highlightDropTarget(evt)
    })
    zone.addEventListener('dragleave', evt => {
      const related = evt.relatedTarget
      if (!related || !zone.contains(related))
        this._clearDropTargets()
    })
    zone.addEventListener('drop', evt => {
      if (evt.dataTransfer.types.includes('text/x-tino-path'))
        return
      evt.preventDefault()
      this._clearDropTargets()
      if (this._canEditTarget(evt) && evt.dataTransfer.files.length)
        this._uploadFiles([...evt.dataTransfer.files], evt)
    })
  }

  /** Bind drag-and-drop events for moving files and folders. */

  bindTreeDrag() {
    const tree = this.app.els.fileTree
    tree.addEventListener('dragstart', evt => {
      this._onDragStart(evt)
    })
    tree.addEventListener('dragover', evt => {
      if (!evt.dataTransfer.types.includes('text/x-tino-path'))
        return
      if (!this._canEditTarget(evt)) {
        this._clearDropTargets()
        return
      }
      evt.preventDefault()
      evt.dataTransfer.dropEffect = 'move'
      this._highlightDropTarget(evt)
    })
    tree.addEventListener('dragleave', evt => {
      const related = evt.relatedTarget
      if (!related || !tree.contains(related))
        this._clearDropTargets()
    })
    tree.addEventListener('drop', evt => {
      this._onTreeDrop(evt)
    })
  }

  _onDragStart(evt) {
    const item = evt.target.closest('.file-item')
      || evt.target.closest('.folder-item')
    if (!item)
      return
    const path = item.dataset.file || item.dataset.folder
    const type = item.dataset.file ? 'file' : 'directory'
    this.start(evt, this._targetBucket(evt), path, type)
  }

  /** Begin dragging a file or folder of a bucket (tree or image gallery). */

  start(evt, slug, path, type) {
    this.dragBucket = slug
    evt.dataTransfer.setData('text/x-tino-path', path)
    evt.dataTransfer.setData('text/x-tino-type', type)
    evt.dataTransfer.effectAllowed = 'copyMove'
  }

  async _onTreeDrop(evt) {
    if (!evt.dataTransfer.types.includes('text/x-tino-path'))
      return
    evt.preventDefault()
    evt.stopPropagation()
    this._clearDropTargets()
    const srcPath = evt.dataTransfer.getData('text/x-tino-path')
    const srcType = evt.dataTransfer.getData('text/x-tino-type')
    const folder = TreeDrag._resolveDropFolder(evt)
    if (folder !== null)
      await this.move(srcPath, srcType, this._targetBucket(evt), folder)
  }

  /** Move the dragged item to a folder of a bucket ('' is the bucket itself). */

  async move(srcPath, srcType, target, folder) {
    if (target === this.dragBucket)
      await this._moveDraggedItem(srcPath, srcType, folder)
    else
      await this._transfer(srcPath, target, folder)
  }

  /**
   * Move a file or folder into another bucket. Always asks first, as the
   * target bucket may be visible to other people. Images land in the target's
   * image folder unless they were dropped on a specific folder.
   */

  async _transfer(srcPath, target, dropFolder) {
    const source = this.dragBucket
    const isImage = BinaryPreview.isImage(srcPath)
    const folder = dropFolder || (isImage && IMAGE_DIR) || (isSimulation(srcPath) && SIMULATION_DIR) || ''
    const name = srcPath.split('/').pop()
    const label = this.app.bucketDisplayName(target)
    if (!this._savedForTransfer(srcPath, source))
      return
    const usage = isImage ? await this.app.images.usageWarning(source, srcPath) : ''
    // eslint-disable-next-line no-alert
    if (!confirm(t('Move "{name}" to "{bucket}"?', { bucket: label, name })
      + '\n\n' + t('Everyone with access to "{bucket}" can then open it.', { bucket: label }) + usage))
      return
    try {
      await this.app.api.transfer(source, srcPath, target, folder ? `${folder}/${name}` : name)
    }
    catch (err) {
      this.app.toast.error(t('Move failed: {error}', { error: err.message }))
      return
    }
    await this.app.progress.move(source, srcPath, target, (folder ? folder + '/' : '') + name)
    if (source === this.app.bucket) {
      this.app.editor.closeTab(srcPath)
      this.app.fileTree.actions._closeTabsUnder(srcPath)
    }
    this.app.fileTree.expandBucket(target)
    await this.app.fileTree.reloadBuckets([source, target])
  }

  /** Without auto-save, unsaved edits would get lost by the move. */

  _savedForTransfer(srcPath, source) {
    if (source !== this.app.bucket || this.app.config.saveDebounceMs)
      return true
    const unsaved = [...this.app.dirty]
      .some(path => path === srcPath || path.startsWith(`${srcPath}/`))
    if (unsaved)
      this.app.toast.error(t('Save your changes before moving the file.'))
    return !unsaved
  }

  /** Bucket under the pointer, falling back to the active one. */

  _targetBucket(evt) {
    const root = evt.target.closest('.bucket-root')
    return root ? root.dataset.bucket : this.app.bucket
  }

  _canEditTarget(evt) {
    return this.app.fileTree.canEdit(this._targetBucket(evt))
  }

  async _moveDraggedItem(srcPath, srcType, destFolder) {
    const name = srcPath.split('/').pop()
    const destPath = destFolder ? `${destFolder}/${name}` : name
    if (destPath === srcPath
      || destFolder.startsWith(`${srcPath}/`))
      return
    if (!await this.app.activateBucket(this.dragBucket))
      return
    try {
      if (srcType === 'file')
        await this._dropMoveFile(srcPath, destPath)
      else
        await this._dropMoveDir(srcPath, destPath)
    }
    catch (err) {
      this.app.toast.error(t('Move failed: {error}', { error: err.message }))
    }
  }

  /** Images and simulations go to their folders unless dropped on another specific one. */

  async _uploadFiles(files, evt) {
    const target = this._targetBucket(evt)
    const folder = TreeDrag._dropTargetFolder(evt)
    const toGallery = file =>
      BinaryPreview.isImage(file.name) && (!folder || folder === IMAGE_DIR)
    const images = files.filter(toGallery)
    const toSimulations = file =>
      isSimulation(file.name) && [IMAGE_DIR, SIMULATION_DIR, ''].includes(folder)
    const simulations = files.filter(toSimulations).map(ImageManager.cleanFile)
    const documents = files.filter(isWord)
    const others = files.filter(file => !toGallery(file) && !toSimulations(file) && !isWord(file))
    this.app.fileTree.expandBucket(target)
    if (others.length)
      await this.app.api.uploadFiles(target, others, folder)
    const home = this.app.simulations.homeFor(target)
    if (simulations.length)
      await this.app.api.uploadFiles(folder === SIMULATION_DIR ? target : home, simulations, SIMULATION_DIR)
    if (images.length)
      await this.app.images.store(target, images)
    else
      await this.app.fileTree.reloadBuckets([target])
    if (simulations.length)
      await this._showSimulations(folder === SIMULATION_DIR ? target : home, target)
    if (documents.length)
      this.app.wordImport.open(target, documents, folder)
  }

  /** Uploaded simulations may be in another bucket than the one under the pointer. */

  async _showSimulations(home, target) {
    if (home !== target) {
      this.app.fileTree.expandBucket(home)
      await this.app.fileTree.reloadBuckets([home])
      this.app.toast.success(t('The simulation is in the bucket “{bucket}” now and can be used everywhere.', { bucket: this.app.bucketDisplayName(home) }))
    }
    this.app.preview.reloadSimulations(home)
  }

  static _dropTargetFolder(evt) {
    const folderEl = evt.target.closest('.folder-item')
    return folderEl ? folderEl.dataset.folder : ''
  }

  async _dropMoveFile(srcPath, destPath) {
    if (this.app.currentFile === srcPath)
      this.app.editor.closeTab(srcPath)
    await this.app.api.renameFile(
      this.app.bucket, srcPath, destPath,
    )
    await this.app.progress.move(this.app.bucket, srcPath, this.app.bucket, destPath)
    await this.app.fileTree.actions._refresh()
  }

  async _dropMoveDir(srcPath, destPath) {
    this.app.fileTree.actions._closeTabsUnder(srcPath)
    await this.app.api.renameDir(
      this.app.bucket, srcPath, destPath,
    )
    await this.app.progress.move(this.app.bucket, srcPath, this.app.bucket, destPath)
    await this.app.fileTree.actions._refresh()
  }

  static _resolveDropFolder(evt) {
    const folder = evt.target.closest('.folder-item')
    if (folder)
      return folder.dataset.folder
    if (evt.target.closest('.file-tree')
      || evt.target.closest('.file-item'))
      return ''
    return null
  }

  _highlightDropTarget(evt) {
    this._clearDropTargets()
    const folder = evt.target.closest('.folder-item')
    if (folder)
      folder.classList.add('drop-target')
    else if (evt.target.closest('.bucket-root'))
      evt.target.closest('.bucket-root').classList.add('drop-target')
    else if (evt.target.closest('.file-tree'))
      this.app.els.fileTree.classList.add('drop-target-root')
  }

  _clearDropTargets() {
    this.app.els.fileTree
      .querySelectorAll('.drop-target')
      .forEach(el => el.classList.remove('drop-target'))
    this.app.els.fileTree.classList.remove('drop-target-root')
  }

}
