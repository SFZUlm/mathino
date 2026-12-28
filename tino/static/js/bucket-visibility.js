import { Popup } from './popup.js'
import { make } from './dom.js'
import { t } from './i18n.js'

const NO_ROLE = 'none'

/** Stands in for the administrators if they are only known by their names. */

const NOBODY = '(nur Administratoren)'

/** Whoever is ticked may read the finished documents, not their source. */

const NEW_ROLE = 'reader'

/**
 * Menu of a bucket for administrators: a tick for every group that may see it.
 * Every click is saved at once.
 */

export class BucketVisibility extends Popup {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    super('bucket-visibility')
    this.app = app
  }

  /** @param {HTMLElement} button - The menu opens below it. */

  async open(button, bucket) {
    const anchor = { getBoundingClientRect: () => this._rect }
    this._rect = button.getBoundingClientRect()
    this._known = await this.app.api.groups()
    this._bucket = await this.app.api.getBucket(bucket.slug)

    /* Roles of groups that lost their tick, in case that was a mistake. */

    this._roles = new Map(this._bucket.access.map(({ group, role }) => [group, role]))
    this._render()
    this.show(anchor)
  }

  _render() {
    const { access, name, slug } = this._bucket
    const { admin_groups: admins, default_role: defaultRole, groups } = this._known
    const title = make('div', 'file-menu-label', t('Who may see “{name}”?', { name: name || slug }))
    const items = []
    if (defaultRole !== NO_ROLE)
      items.push(this._item(t('Everybody'), t('all who log in'), !access.length, isOn => this._save(isOn ? [] : this._onlyAdmins())))
    items.push(this._item(t('Administrators'), t('always'), true, null))
    const names = groups.filter(({ name: group }) => !admins.includes(group) && group !== NOBODY)
    names.forEach(({ name: group, people }) => {
      const entry = access.find(item => item.group === group)
      const note = entry && entry.role !== NEW_ROLE ? entry.role : String(people.length)
      const item = this._item(group, note, Boolean(entry), isOn => this._toggle(group, isOn))
      item.title = people.join(', ')
      items.push(item)
    })
    const manage = make('button', 'tree-new-item')
    manage.append(make('span', 'material-symbols-outlined', 'group'), t('Manage groups…'))
    manage.addEventListener('click', () => {
      this.close()
      this.app.settingsDialog.open('groups')
    })
    this._menu.replaceChildren(title, ...items, manage)
  }

  _item(text, note, isOn, onChange) {
    const label = make('label', 'tree-new-item')
    const box = make('input', '')
    Object.assign(box, { checked: isOn, disabled: !onChange, type: 'checkbox' })
    box.dataset.name = text
    box.addEventListener('change', () => onChange(box.checked))
    label.append(box, make('span', 'visibility-name', text), make('span', 'settings-tag', note))
    return label
  }

  _toggle(group, isOn) {
    const rest = this._bucket.access.filter(item => item.group !== group)
    if (isOn)
      return this._save([...rest, { group, role: this._roles.get(group) || NEW_ROLE }])
    return this._save(rest.length ? rest : this._onlyAdmins())
  }

  /** Without any entry a bucket would be open for all, so one names the administrators. */

  _onlyAdmins() {
    const { admin_groups: admins, default_role: defaultRole } = this._known
    if (defaultRole === NO_ROLE)
      return []
    return (admins.length ? admins : [NOBODY]).map(group => ({ group, role: 'editor' }))
  }

  async _save(access) {
    const focused = document.activeElement.dataset.name
    this._menu.querySelectorAll('input').forEach(box => {
      box.disabled = true
    })
    try {
      this._bucket = await this.app.api.updateBucket(this._bucket.slug, { access })
      await this.app.classes.load()
      if (this.app.settings.topics.some(({ classes }) => classes.length))
        await this.app.useSettings(this.app.settings)
    }
    catch (err) {
      this.app.toast.error(err.message)
    }
    this._render()
    const box = [...this._menu.querySelectorAll('input')].find(({ dataset }) => dataset.name === focused)
    if (box)
      box.focus()
  }

}
