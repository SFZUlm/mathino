import { make } from './dom.js'
import { t } from './i18n.js'

/**
 * Choosing tasks in the overview for a package. While it is on, a click on a
 * card chooses it instead of opening the task. What was chosen stays, whatever
 * is searched or filtered, so a package can be put together step by step.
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
    this.button = make('button', 'btn btn-secondary btn-small hidden')
    this.button.append(make('span', 'material-symbols-outlined', 'inventory_2'), t('Make a package'))
    this.button.title = t('Choose tasks for a package')
    this.button.addEventListener('click', () => this.isActive ? this.stop() : this.start())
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
      make('span', 'settings-hint', t('Click the cards. Search and filters help, what is chosen stays.')),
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
    this.app.viewPanes.hideBeside()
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
    this.button.classList.toggle('active', this.isActive)
    this._count.textContent = count === 1 ? t('1 task chosen') : t('{count} tasks chosen', { count })
    this._next.disabled = !count
    this._none.disabled = !count
    this._onChange()
  }

}
