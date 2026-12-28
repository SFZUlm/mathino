import { BinaryPreview } from './editor-binary.js'
import { pathForKind, renamed, shownName } from './task-kind.js'
import { t } from './i18n.js'

const splitPath = path => ({ folder: path.split('/').slice(0, -1).join('/'), name: path.split('/').pop() })
const inFolder = (folder, name) => (folder ? folder + '/' : '') + name

/**
 * Handles file and folder CRUD actions triggered from the tree:
 * delete, rename, and folder equivalents.
 */

export class TreeActions {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
  }

  async createFileInFolder(folderPath) {
    await this.app.editor.createNewFile(folderPath)
  }

  /** Prompt for the name of a new folder in another one, '' for the bucket itself. */

  async createFolder(folder = '') {
    // eslint-disable-next-line no-alert
    const name = prompt(folder ? t('Name of the new folder in “{folder}”:', { folder }) : t('Folder name:'), '')
    if (!name || !name.trim())
      return
    await this.app.api.createDir(this.app.bucket, inFolder(folder, name.trim()))
    await this._refresh()
  }

  /**
   * Move files or folders to the trash. That can be undone, so there is a question
   * only if other documents use one of the images.
   */

  async trash(slug, paths, isFolder = false) {
    const { api, bucket, dirty, editor, fileTree, images, openTabs, toast } = this.app
    const usage = await Promise.all(paths.filter(path => BinaryPreview.isImage(path))
      .map(path => images.usageWarning(slug, path)))
    // eslint-disable-next-line no-alert
    if (usage.some(Boolean) && !confirm(t('Into the trash?') + usage.join('')))
      return
    if (slug === bucket) {
      if (dirty.has(this.app.currentFile))
        await editor.saveCurrentFile()
      openTabs.filter(tab => paths.some(path => tab === path || tab.startsWith(path + '/')))
        .forEach(tab => editor.closeTab(tab))
    }
    const results = await Promise.allSettled(paths.map(path => isFolder ? api.deleteDir(slug, path) : api.deleteFile(slug, path)))
    const gone = paths.filter((_path, ix) => results[ix].status === 'fulfilled')
    fileTree.selection.clear()
    await fileTree.reloadBuckets([slug])
    if (gone.length < paths.length)
      toast.error(t('Could not delete: {names}', { names: paths.filter(path => !gone.includes(path)).join(', ') }))
    if (gone.length)
      toast.success(gone.length === 1
        ? t('“{name}” is in the trash now.', { name: shownName(gone[0].split('/').pop()) })
        : t('{count} files are in the trash now.', { count: gone.length }),
      { run: () => this._undo(slug, gone), text: t('Undo') })
  }

  /** Put back what was deleted last at these places. */

  async _undo(slug, paths) {
    const { api, fileTree, toast } = this.app
    try {
      const { items } = await api.trash(slug)
      const found = paths.map(path => items.find(item => item.path === path)).filter(Boolean)
      await Promise.all(found.map(({ id }) => api.restoreTrash(slug, id)))
    }
    catch (err) {
      toast.error(t(err.message))
    }
    await fileTree.reloadBuckets([slug])
  }

  /** Only the name is asked for: the file stays in its folder and at its place there. */

  async renameFile(filePath) {
    const { folder, name: old } = splitPath(filePath)
    // eslint-disable-next-line no-alert
    const input = prompt(t('Rename file:'), shownName(old))
    if (!input || !input.trim() || input.trim() === shownName(old))
      return
    const target = inFolder(folder, renamed(filePath, input.trim()))
    if (target === filePath)
      return
    await this._keepingPlace(filePath, target, () => this._moveFile(filePath, target))
    this.app.editor.openFile(target)
  }

  /** Files nobody has sorted are in the order of their names, so a new name would move them. */

  async _keepingPlace(path, target, rename) {
    const { bucket: slug, fileTree } = this.app
    const { folder, name } = splitPath(path)
    const before = fileTree.namesIn(slug, folder)
    await rename()
    if (splitPath(target).folder !== folder)
      return
    const wanted = before.map(item => item === name ? splitPath(target).name : item)
    if (fileTree.namesIn(slug, folder).join('/') === wanted.join('/'))
      return
    await this.app.api.orderFiles(slug, folder, wanted)
    await this._refresh()
  }

  /** Turn a file into a task, a solution or other content: its name gets the ending. */

  async setKind(filePath, kind) {
    const target = pathForKind(filePath, kind)
    if (this.app.fileTree.filesOf(this.app.bucket).has(target)) {
      this.app.toast.error(t('There is already a file “{name}”.', { name: shownName(target) }))
      return
    }
    const wasOpen = this.app.currentFile === filePath
    await this._moveFile(filePath, target)
    if (wasOpen)
      this.app.editor.openFile(target)
    this.app.toast.success(t('The file is now called “{name}”.', { name: shownName(target) }))
  }

  /** Rename a file after saving it, its progress moves along. */

  async _moveFile(filePath, target) {
    if (this.app.currentFile === filePath && this.app.dirty.has(filePath))
      await this.app.editor.saveCurrentFile()
    if (this.app.openTabs.includes(filePath))
      this.app.editor.closeTab(filePath)
    await this.app.api.renameFile(this.app.bucket, filePath, target)
    await this.app.progress.move(this.app.bucket, filePath, this.app.bucket, target)
    await this._refresh()
  }

  async renameFolder(folderPath) {
    // eslint-disable-next-line no-alert
    const input = prompt(t('Rename folder:'), splitPath(folderPath).name)
    const target = input && input.trim() && inFolder(splitPath(folderPath).folder, input.trim())
    if (!target || target === folderPath)
      return
    await this._keepingPlace(folderPath, target, async () => {
      await this.app.api.renameDir(this.app.bucket, folderPath, target)
      await this.app.progress.move(this.app.bucket, folderPath, this.app.bucket, target)
      this._closeTabsUnder(folderPath)
      await this._refresh()
    })
  }

  _closeTabsUnder(folderPath) {
    const prefix = `${folderPath}/`
    this.app.openTabs
      .filter(tp => tp.startsWith(prefix))
      .forEach(tp => this.app.editor.closeTab(tp))
  }

  async _refresh() {
    await this.app.fileTree.loadFiles()
  }

}
