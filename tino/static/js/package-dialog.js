import { BucketSort } from './bucket-sort.js'
import { TaskTopics } from './task-topics.js'
import { make } from './dom.js'
import { t } from './i18n.js'

const iconButton = (icon, title, onClick) => {
  const button = make('button', 'icon-btn')
  button.title = title
  button.setAttribute('aria-label', title)
  button.append(make('span', 'material-symbols-outlined', icon))
  button.addEventListener('click', onClick)
  return button
}

/** Form for a package: title, groups, last day, and the tasks to sort out. */

export class PackageDialog {

  /**
   * @param {TinoApp} app - Main application instance.
   * @param {Packages} packages - Saves the package.
   */

  constructor(app, packages) {
    this.app = app
    this._packages = packages
    this._overlay = make('div', 'dialog-overlay')
    this._dialog = make('div', 'dialog package-dialog')
    this._dialog.setAttribute('role', 'dialog')
    this._dialog.setAttribute('aria-modal', 'true')
    this._overlay.append(this._dialog)
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    document.body.append(this._overlay)
  }

  close() {
    this._overlay.classList.remove('visible')
  }

  open(draft) {
    this._draft = { due: '', groups: this.app.classes.names, tasks: [], text: '', title: '', ...draft }
    const title = this._draft.id ? t('Change the package') : t('New package')
    this._dialog.setAttribute('aria-label', title)
    const header = make('div', 'dialog-header')
    header.append(make('span', '', title), iconButton('close', t('Close'), () => this.close()))
    const body = make('div', 'settings-body')
    body.append(...this._form())
    new BucketSort(this._tasks, (id, before) => this._move(id, before), {
      handles: '.bucket-grip, .task-icon, .package-task-text', key: 'id', rows: '.package-task', scroller: body,
    }).bind()
    this._dialog.replaceChildren(header, body, this._actions())
    this._overlay.classList.add('visible')
    this._title.focus()
  }

  _form() {
    this._title = make('input', 'form-input')
    Object.assign(this._title, { maxLength: 80, placeholder: t('For example: vectors, week 3'), type: 'text', value: this._draft.title })
    this._title.setAttribute('aria-label', t('Title'))
    this._due = make('input', 'form-input')
    Object.assign(this._due, { type: 'date', value: this._draft.due })
    this._due.setAttribute('aria-label', t('To be done until'))
    this._text = make('textarea', 'form-input')
    Object.assign(this._text, { maxLength: 1000, rows: 2, value: this._draft.text })
    this._text.setAttribute('aria-label', t('Note (optional)'))
    this._groups = make('div', 'feedback-choices')
    this._fillGroups()
    this._tasks = make('div', 'package-tasks')
    this._count = make('h4', 'form-label')
    this._fillTasks()
    const more = make('button', 'btn btn-secondary btn-small')
    more.append(make('span', 'material-symbols-outlined', 'grid_view'), t('Choose tasks in the overview'))
    more.addEventListener('click', () => {
      const draft = this._read()
      this.close()
      this.app.overview.pick.start(draft)
    })
    return [
      make('h4', 'form-label', t('Title')), this._title,
      make('h4', 'form-label', t('To be done until')), this._due,
      make('h4', 'form-label', t('For these groups')), this._groups,
      make('h4', 'form-label', t('Note (optional)')), this._text,
      this._count, this._tasks, more,
    ]
  }

  async _fillGroups() {
    const box = this._groups
    const names = await this.app.api.packageGroups().catch(() => [])
    const all = [...new Set([...names, ...this._draft.groups])]
    box.replaceChildren(...all.map(name => {
      const label = make('label', 'feedback-tick')
      const input = make('input', '')
      Object.assign(input, { checked: this._draft.groups.includes(name), type: 'checkbox', value: name })
      label.append(input, make('span', '', name))
      return label
    }))
    if (!all.length)
      box.append(make('p', 'settings-hint', t('No groups are known yet.')))
  }

  _fillTasks() {
    const { tasks } = this._draft
    this._count.textContent = t('Tasks') + ' (' + tasks.length + ')'
    this._tasks.replaceChildren(...tasks.map(task => {
      const topic = this.app.topics.describe(task.topic, task.path)
      const row = make('div', 'package-task')
      row.dataset.id = task.id
      row.innerHTML = BucketSort.gripHtml(t('Drag to change the order'))
      TaskTopics.colour(row, topic)
      const text = make('span', 'package-task-text')
      text.append(make('strong', '', task.name), task.title ? ' ' + task.title : '')
      row.append(
        make('span', 'material-symbols-outlined task-icon', topic.icon), text,
        make('span', 'settings-hint', this.app.bucketDisplayName(task.slug)),
        iconButton('close', t('Take {name} out', { name: task.name }), () => {
          this._draft.tasks = tasks.filter(({ id }) => id !== task.id)
          this._fillTasks()
        }),
      )
      return row
    }))
    if (!tasks.length)
      this._tasks.append(make('p', 'settings-hint', t('No tasks chosen yet.')))
  }

  /** Move a task before another one, or to the end. */

  _move(id, before) {
    if (id === before)
      return
    const { tasks } = this._draft
    const left = tasks.filter(task => task.id !== id)
    const at = before === null ? left.length : left.findIndex(task => task.id === before)
    left.splice(at, 0, tasks.find(task => task.id === id))
    this._draft.tasks = left
    this._fillTasks()
    this._tasks.children[at].querySelector('.bucket-grip').focus({ preventScroll: true })
  }

  /** What was entered, also if it is not complete yet. */

  _read() {
    const boxes = [...this._groups.querySelectorAll('input')]
    return {
      ...this._draft, due: this._due.value,
      groups: boxes.length ? boxes.filter(({ checked }) => checked).map(({ value }) => value) : this._draft.groups,
      text: this._text.value.trim(), title: this._title.value.trim(),
    }
  }

  _actions() {
    const row = make('div', 'dialog-actions')
    const cancel = make('button', 'btn btn-secondary', t('Cancel'))
    cancel.addEventListener('click', () => this.close())
    const save = make('button', 'btn btn-primary', this._draft.id ? t('Save') : t('Hand out'))
    save.addEventListener('click', async () => {
      const draft = this._read()
      if (!draft.title || !draft.groups.length || !draft.tasks.length) {
        this.app.toast.error(t('A package needs a title, a group and a task.'))
        return
      }
      save.disabled = true
      try {
        await this._packages.save(draft)
        this.app.overview.pick.stop()
        this.close()
      }
      catch (err) {
        this.app.toast.error(err.message)
      }
      save.disabled = false
    })
    row.append(cancel, save)
    return row
  }

}
