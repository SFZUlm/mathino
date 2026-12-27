import { Popup } from './popup.js'
import { isBright } from './colours.js'
import { make } from './dom.js'
import { t } from './i18n.js'

const paint = (el, { colour }) => {
  el.style.setProperty('--tag', colour)
  return el
}

/**
 * Coloured label with the name of a tag. Those of the administrators look like a
 * stamp, filled and with a seal, so they can't be mistaken for own ones.
 */

const chip = (tag, name = 'span') => {
  const el = paint(make(name, 'task-tag'), tag)
  if (tag.is_admin_only) {
    el.classList.add('official')
    el.classList.toggle('bright', isBright(tag.colour))
    el.title = t('Set by the teacher')
    el.append(make('span', 'material-symbols-outlined', 'verified'))
  }
  el.append(tag.name)
  return el
}

/** Tags of the administrators and own ones, each with a name, if there are any. */

const groups = tags => [
  { name: t('From the teacher'), tags: tags.filter(tag => tag.is_admin_only) },
  { name: t('My own'), tags: tags.filter(tag => !tag.is_admin_only) },
].filter(group => group.tags.length)

/** Menu of a card: which tags the task has. */

class TagMenu extends Popup {

  constructor() {
    super('tag-menu')
    document.getElementById('overview-grid').addEventListener('scroll', () => this.close())
  }

  /** @param {Function} onToggle - Called with a tag and whether the task gets it. */

  open(button, tags, active, canSet, onToggle) {
    this._menu.replaceChildren(...groups(tags).flatMap(group => [make('div', 'file-menu-label', group.name), ...group.tags.map(tag => {
      const label = make('label', 'tree-new-item')
      const box = make('input', '')
      Object.assign(box, { checked: active.includes(tag), disabled: !canSet(tag), type: 'checkbox' })
      box.addEventListener('change', () => onToggle(tag, box.checked))
      label.append(box, chip(tag))
      if (!canSet(tag))
        label.append(make('span', 'material-symbols-outlined tag-lock', 'lock'))
      return label
    })]))
    this.show(button)
  }

}

/**
 * Tags in the overview: shown on the cards, set in a menu of the card, and
 * chosen in the filter bar. A task passes if it has one of the chosen tags.
 */

export class OverviewTags {

  /**
   * @param {TinoApp} app - Main application instance.
   * @param {Function} onChange - Called after every change of the filter.
   * @param {Function} visibleTasks - The tasks `{ path, slug }` that are shown now.
   */

  constructor(app, onChange, visibleTasks) {
    this.app = app
    this.bar = make('div', 'tag-filter')
    this._chosen = new Set()
    this._menu = new TagMenu()
    this._onChange = onChange
    this._visibleTasks = visibleTasks
  }

  get _all() {
    return this.app.settings ? this.app.settings.tags : []
  }

  get isActive() {
    return this._chosen.size > 0
  }

  /** Show the tags in the filter bar. Chosen ones that no longer exist are dropped. */

  render() {
    this._chosen = new Set(this._all.map(({ id }) => id).filter(id => this._chosen.has(id)))
    this.bar.hidden = !this._all.length
    this._reset = make('button', 'icon-btn')
    this._reset.title = t('Clear tag filter')
    this._reset.setAttribute('aria-label', this._reset.title)
    this._reset.append(make('span', 'material-symbols-outlined', 'filter_alt_off'))
    this._reset.addEventListener('click', () => {
      this._chosen.clear()
      this._changed()
    })
    this._takeOff = this._button('label_off', t('Take these tags off'), () => this._clear())
    this._chips = groups(this._all).flatMap(group => group.tags).map(tag => {
      const button = chip(tag, 'button')
      button.dataset.tag = tag.id
      button.title = t('Only tasks with “{tag}”', { tag: tag.name })
      button.addEventListener('click', () => {
        if (!this._chosen.delete(tag.id))
          this._chosen.add(tag.id)
        this._changed()
      })
      return button
    })
    const bars = groups(this._all).map(group => {
      const bar = make('div', 'tag-group')
      bar.append(make('span', '', group.name + ':'), ...this._chips.filter(({ dataset }) => group.tags.some(({ id }) => id === dataset.tag)))
      return bar
    })
    this.bar.replaceChildren(...bars, this._reset, this._takeOff)
    this._sync()
  }

  _button(icon, text, onClick) {
    const button = make('button', 'btn btn-secondary btn-small')
    button.append(make('span', 'material-symbols-outlined', icon), text)
    button.addEventListener('click', onClick)
    return button
  }

  _changed() {
    this._sync()
    this._onChange()
  }

  _sync() {
    this._chips.forEach(button => {
      const isChosen = this._chosen.has(button.dataset.tag)
      button.classList.toggle('active', isChosen)
      button.setAttribute('aria-pressed', String(isChosen))
    })
    this._reset.hidden = !this.isActive
    this._takeOff.hidden = !this._removable().length
  }

  _canSet({ is_admin_only: isAdminOnly }) {
    return !isAdminOnly || this.app.isAdmin
  }

  /** Whether the user can set any tag at all. */

  get canSetAny() {
    return this._all.some(tag => this._canSet(tag))
  }

  _removable() {
    return this._all.filter(tag => this._chosen.has(tag.id) && this._canSet(tag))
  }

  tagsOf({ path, slug }) {
    return this.app.progress.tags(slug, path)
  }

  /** Whether a task passes the filter. */

  matches(task) {
    return !this.isActive || this.tagsOf(task).some(({ id }) => this._chosen.has(id))
  }

  /** Labels for the card of a task. */

  labels(task) {
    return groups(this.tagsOf(task)).flatMap(group => group.tags).map(tag => chip(tag))
  }

  openMenu(button, task) {
    this._menu.open(
      button, this._all, this.tagsOf(task), tag => this._canSet(tag),
      (tag, isOn) => this.app.progress.setTag(task.slug, task.path, tag, isOn),
    )
  }

  /** Take the chosen tags off the tasks that are shown. */

  async _clear() {
    const shown = this._visibleTasks()
    const tags = this._removable()
      .map(tag => ({ tag, tasks: shown.filter(task => this.tagsOf(task).includes(tag)) }))
      .filter(item => item.tasks.length)
    if (!tags.length)
      return
    const list = tags.map(({ tag, tasks: { length } }) => tag.name + ': ' + length).join(', ')
    const isShared = tags.some(({ tag }) => tag.is_admin_only)
    // eslint-disable-next-line no-alert
    if (!confirm(t('Take these tags off the tasks shown? ({list})', { list })
      + (isShared ? '\n\n' + t('Tags of the administrators then disappear for everybody.') : '')))
      return
    await Promise.all(tags.flatMap(({ tag, tasks }) => [...new Set(tasks.map(({ slug }) => slug))]
      .map(slug => this.app.progress.clearTag(
        slug, tag, tasks.filter(task => task.slug === slug).map(({ path }) => path),
      ))))
    this._chosen.clear()
    this._changed()
  }

}
