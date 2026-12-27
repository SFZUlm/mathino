import { make } from './dom.js'
import { t } from './i18n.js'

/**
 * Choosing tasks in the overview for a package. While it is on, every card has a
 * box to tick, and a click on a card still shows the task beside the overview.
 * What was chosen stays, whatever is searched or filtered, so a package can be
 * put together step by step.
 */

export class OverviewPick {

  /**
   * @param {TinoApp} app - Main application instance.
   * @param {Function} onChange - Called after every change, to show it on the cards.
   * @param {Function} visibleTasks - The tasks that are shown now.
   */

  constructor(app, onChange, visibleTasks) {
    this.app = app
    this._onChange = onChange
    this._visibleTasks = visibleTasks
    this.isActive = false
    this._chosen = new Map()
    this._draft = {}

    /** One for the filter bar and one for the bar above a single card. */

    this.buttons = [0, 1].map(() => {
      const button = make('button', 'btn btn-secondary btn-small hidden')
      button.append(make('span', 'material-symbols-outlined', 'inventory_2'), t('Make a package'))
      button.title = t('Choose tasks for a package')
      button.addEventListener('click', () => this.isActive ? this.stop() : this.start())
      return button
    })
    this.bar = this._buildBar()
  }

  _buildBar() {
    const bar = make('div', 'pick-bar')
    bar.hidden = true
    this._count = make('strong', '')
    const add = (className, text, onClick) => {
      const button = make('button', 'btn btn-small ' + className, text)
      button.addEventListener('click', onClick)
      return button
    }
    this._next = add('btn-primary', t('Next'), () => this.app.packages.edit({ ...this._draft, tasks: [...this._chosen.values()] }))
    this._none = add('btn-secondary', t('None'), () => {
      this._chosen.clear()
      this._changed()
    })
    bar.append(
      make('span', 'material-symbols-outlined', 'inventory_2'), this._count,
      make('span', 'settings-hint', t('Tick the boxes. A click on a card shows the task.')),
      add('btn-secondary', t('Add all shown'), () => {
        this._visibleTasks().forEach(task => this._add(task))
        this._changed()
      }),
      this._none, add('btn-secondary', t('Cancel'), () => this.stop()), this._next,
    )
    return bar
  }

  /** Start choosing, for a new package or for one that is changed. */

  async start(draft = {}) {
    const { overview } = this.app
    this._draft = draft
    this._chosen = new Map((draft.tasks || []).map(task => [task.id, task]))
    this.isActive = true
    if (!overview.isOpen) {
      if (!this.app.bucket)
        await this.app.activateBucket(this.app.fileTree.slugs[0])
      await overview.open(this.app.bucket)
    }
    this._changed()
  }

  stop() {
    this.isActive = false
    this._chosen.clear()
    this._changed()
  }

  has(id) {
    return this._chosen.has(id)
  }

  _add({ id, name, path, slug, title, topic }) {
    this._chosen.set(id, { id, name, path, slug, title, topic })
  }

  toggle(task) {
    if (!this._chosen.delete(task.id))
      this._add(task)
    this._changed()
  }

  _changed() {
    const count = this._chosen.size
    this.bar.hidden = !this.isActive
    this.buttons.forEach(button => button.classList.toggle('active', this.isActive))
    this._count.textContent = count === 1 ? t('1 task chosen') : t('{count} tasks chosen', { count })
    this._next.disabled = !count
    this._none.disabled = !count
    this._onChange()
  }

}
