import { kindOf, pathForKind, shownName, withExtension } from './task-kind.js'
import { t } from './i18n.js'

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
    await this.app.editor.createNewFile(`${folderPath}/`)
  }

  async createFolder(prefix) {
    // eslint-disable-next-line no-alert
    const name = prompt(t('Folder name:'), prefix || '')
    if (!name || !name.trim())
      return
    await this.app.api.createDir(this.app.bucket, name.trim())
    await this._refresh()
  }

  async deleteFile(filePath) {
    // eslint-disable-next-line no-alert
    if (!confirm(t('Delete "{name}"?', { name: filePath })))
      return

    if (this.app.currentFile === filePath)
      this.app.editor.closeTab(filePath)
    await this.app.api.deleteFile(
      this.app.bucket, filePath,
    )
    await this._refresh()
  }

  async renameFile(filePath) {
    // eslint-disable-next-line no-alert
    const input = prompt(t('Rename file:'), shownName(filePath))
    if (!input || !input.trim() || input.trim() === shownName(filePath))
      return
    const name = kindOf(filePath) ? withExtension(input.trim()) : input.trim()
    if (name === filePath)
      return
    await this._moveFile(filePath, name)
    this.app.editor.openFile(name)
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

  async deleteFolder(folderPath) {
    // eslint-disable-next-line no-alert
    if (!confirm(t('Delete folder "{name}" and all its contents?', { name: folderPath })))
      return
    await this.app.api.deleteDir(
      this.app.bucket, folderPath,
    )
    this._closeTabsUnder(folderPath)
    await this._refresh()
  }

  async renameFolder(folderPath) {
    // eslint-disable-next-line no-alert
    const name = prompt(t('Rename folder:'), folderPath)
    if (!name || name.trim() === folderPath)
      return
    await this.app.api.renameDir(
      this.app.bucket, folderPath, name.trim(),
    )
    await this.app.progress.move(this.app.bucket, folderPath, this.app.bucket, name.trim())
    this._closeTabsUnder(folderPath)
    await this._refresh()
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
