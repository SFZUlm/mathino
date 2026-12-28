import { BinaryPreview } from './editor-binary.js'
import { IMAGE_DIR, ImageManager } from './image-manager.js'
import { MATERIAL_DIR, isMaterial, isPdf, isSimulation } from './simulation.js'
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
    const slug = this._targetBucket(evt)
    const { selection } = this.app.fileTree
    this.start(evt, slug, path, type)
    if (selection.has(slug, path))
      this._together = selection.all
  }

  /** Begin dragging a file or folder of a bucket (tree or image gallery). */

  start(evt, slug, path, type) {
    this.dragBucket = slug
    this._together = [path]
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
    if (evt.target.closest('.trash-item')) {
      await this.app.fileTree.actions.trash(this.dragBucket, this._together, srcType !== 'file')
      return
    }
    const folder = TreeDrag._resolveDropFolder(evt)
    if (folder !== null)
      await this.move(srcPath, srcType, this._targetBucket(evt), folder)
  }

  /** Move the dragged item to a folder of a bucket ('' is the bucket itself). */

  async move(srcPath, srcType, target, folder) {
    const paths = this._together.includes(srcPath) ? this._together : [srcPath]
    if (target !== this.dragBucket)
      await this._transfer(paths, target, folder)
    else
      for (const path of paths)
        // One after the other, as each changes the list.
        await this._moveDraggedItem(path, srcType, folder)
    this.app.fileTree.selection.clear()
  }

  /**
   * Move files or a folder into another bucket. Always asks first, as the target
   * bucket may be visible to other people.
   */

  async _transfer(paths, target, dropFolder) {
    const source = this.dragBucket
    const label = this.app.bucketDisplayName(target)
    if (!paths.every(path => this._savedForTransfer(path, source)))
      return
    const usage = await Promise.all(paths.filter(path => BinaryPreview.isImage(path))
      .map(path => this.app.images.usageWarning(source, path)))
    const question = paths.length === 1
      ? t('Move "{name}" to "{bucket}"?', { bucket: label, name: paths[0].split('/').pop() })
      : t('Move {count} files to "{bucket}"?', { bucket: label, count: paths.length })
    // eslint-disable-next-line no-alert
    if (!confirm(question + '\n\n' + t('Everyone with access to "{bucket}" can then open it.', { bucket: label }) + usage.join('')))
      return
    for (const path of paths)
      await this._transferOne(path, target, dropFolder)
    this.app.fileTree.expandBucket(target)
    await this.app.fileTree.reloadBuckets([source, target])
  }

  /** Images land in the target's folder for images unless they were dropped on another one. */

  async _transferOne(srcPath, target, dropFolder) {
    const source = this.dragBucket
    const folder = dropFolder || (BinaryPreview.isImage(srcPath) && IMAGE_DIR) || (isSimulation(srcPath) && MATERIAL_DIR) || ''
    const path = (folder ? folder + '/' : '') + srcPath.split('/').pop()
    try {
      await this.app.api.transfer(source, srcPath, target, path)
    }
    catch (err) {
      this.app.toast.error(t('Move failed: {error}', { error: err.message }))
      return
    }
    await this.app.progress.move(source, srcPath, target, path)
    if (source === this.app.bucket) {
      this.app.editor.closeTab(srcPath)
      this.app.fileTree.actions._closeTabsUnder(srcPath)
    }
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

  /**
   * Images and simulations go to their folders unless dropped on another specific
   * one. PDF files stay where they were dropped, like documents.
   */

  async _uploadFiles(dropped, evt) {
    const target = this._targetBucket(evt)
    const folder = TreeDrag._dropTargetFolder(evt)
    const files = await this.app.pdfShrinker.shrink(dropped)
    if (!files.length)
      return
    const toGallery = file =>
      BinaryPreview.isImage(file.name) && (!folder || folder === IMAGE_DIR)
    const images = files.filter(toGallery)
    const toMaterial = file =>
      isSimulation(file.name) && [IMAGE_DIR, MATERIAL_DIR, ''].includes(folder)
    const material = files.filter(toMaterial).map(ImageManager.cleanFile)
    const documents = files.filter(isWord)
    const others = files.filter(file => !toGallery(file) && !toMaterial(file) && !isWord(file))
      .map(file => isPdf(file.name) ? ImageManager.cleanFile(file) : file)
    this.app.fileTree.expandBucket(target)
    const place = folder === IMAGE_DIR && others.every(file => isPdf(file.name)) ? '' : folder
    if (others.length)
      await this.app.api.uploadFiles(target, others, place)
    if (material.length)
      await this.app.api.uploadFiles(target, material, MATERIAL_DIR)
    if (images.length)
      await this.app.images.store(target, images)
    else
      await this.app.fileTree.reloadBuckets([target])
    if (files.some(file => isMaterial(file.name)))
      this.app.preview.reloadSimulations(target)
    if (documents.length)
      this.app.wordImport.open(target, documents, folder)
    else if (files.length === 1 && isPdf(files[0].name) && place !== MATERIAL_DIR)
      this.app.pdfSplitter.offer(target, (place ? place + '/' : '') + others[0].name)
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
    const folder = evt.target.closest('.folder-item, .trash-item')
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
