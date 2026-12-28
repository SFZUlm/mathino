import { formatMoment, t } from './i18n.js'
import { make } from './dom.js'
import { shownName } from './task-kind.js'

const iconButton = (icon, title, onClick) => {
  const button = make('button', 'icon-btn')
  button.title = title
  button.setAttribute('aria-label', title)
  button.append(make('span', 'material-symbols-outlined', icon))
  button.addEventListener('click', onClick)
  return button
}

/** What was deleted in a bucket, to put it back or delete it for good. */

export class TrashDialog {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._overlay = make('div', 'dialog-overlay')
    this._dialog = make('div', 'dialog trash-dialog')
    this._dialog.setAttribute('role', 'dialog')
    this._dialog.setAttribute('aria-modal', 'true')
    this._dialog.setAttribute('aria-label', t('Trash'))
    this._overlay.append(this._dialog)
    this._overlay.addEventListener('click', evt => {
      if (evt.target === this._overlay)
        this.close()
    })
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    document.body.append(this._overlay)
  }

  close() {
    this._overlay.classList.remove('visible')
  }

  async open(slug) {
    this._slug = slug
    await this._try(() => this._load())
    this._overlay.classList.add('visible')
  }

  async _load() {
    const { days, items } = await this.app.api.trash(this._slug)
    this._render(items, days)
  }

  /** Whatever happened, show what is there now. */

  async _change(action) {
    await this._try(action)
    await this._try(() => this._load())
    await this.app.fileTree.reloadBuckets([this._slug])
  }

  async _try(action) {
    try {
      await action()
    }
    catch (err) {
      this.app.toast.error(t(err.message))
    }
  }

  _render(items, days) {
    const header = make('div', 'dialog-header')
    header.append(make('span', '', t('Trash') + ' – ' + this.app.bucketDisplayName(this._slug)),
      iconButton('close', t('Close'), () => this.close()))
    const body = make('div', 'settings-body')
    const list = make('ul', 'trash-list')
    list.append(...items.map(item => this._row(item)))
    body.append(
      make('p', 'settings-hint', t('Students don’t see the trash. After {days} days things in it are deleted for good.', { days })),
      items.length ? list : make('p', '', t('The trash is empty.')),
    )
    const actions = make('div', 'dialog-actions')
    if (items.length) {
      const empty = make('button', 'btn btn-secondary', t('Empty the trash'))
      empty.addEventListener('click', () => {
        // eslint-disable-next-line no-alert
        if (confirm(t('Delete everything in the trash for good? This cannot be undone.')))
          this._change(() => this.app.api.emptyTrash(this._slug))
      })
      actions.append(empty)
    }
    const done = make('button', 'btn btn-primary', t('Close'))
    done.addEventListener('click', () => this.close())
    actions.append(done)
    this._dialog.replaceChildren(header, body, actions)
  }

  _row({ id, path, time, type, user }) {
    const parts = path.split('/')
    const name = shownName(parts.pop())
    const text = make('span', 'trash-text')
    text.append(make('span', 'trash-name', name), make('span', 'settings-hint', [
      parts.length ? t('from {folder}', { folder: parts.join('/') }) : '', formatMoment(time), user,
    ].filter(Boolean).join(' · ')))
    const row = make('li')
    row.append(
      make('span', 'material-symbols-outlined', type === 'directory' ? 'folder' : 'description'), text,
      iconButton('restore_from_trash', t('Put {name} back', { name }), () => this._change(() => this.app.api.restoreTrash(this._slug, id))),
      iconButton('delete_forever', t('Delete {name} for good', { name }), () => {
        // eslint-disable-next-line no-alert
        if (confirm(t('Delete “{name}” for good? This cannot be undone.', { name })))
          this._change(() => this.app.api.removeTrash(this._slug, id))
      }),
    )
    return row
  }

}
