import { formatDate, t } from './i18n.js'
import { make } from './dom.js'

const iconText = (icon, text) => [make('span', 'material-symbols-outlined', icon), text]

const button = (className, icon, text, onClick) => {
  const el = make('button', 'btn ' + className)
  el.append(...(icon ? iconText(icon, text) : [text]))
  el.addEventListener('click', onClick)
  return el
}

const iconButton = (icon, title, onClick) => {
  const el = make('button', 'icon-btn')
  el.title = title
  el.setAttribute('aria-label', title)
  el.append(make('span', 'material-symbols-outlined', icon))
  el.addEventListener('click', onClick)
  return el
}

/** Names from a text: one per line or separated by commas or semicolons. */

const splitNames = text => [...new Set(text.split(/[\n,;]+/u).map(name => name.trim()).filter(Boolean))]

const MAX_SHORT = 4

/**
 * Fields for the colour and the short name of a class.
 *
 * @returns {{root: HTMLElement, value: function(): object}}
 */

const lookFields = (colours, look) => {
  let chosen = look ? look.colour : ''
  const root = make('div', 'class-look')
  const swatches = make('div', 'class-colours')
  const own = make('input', '')
  Object.assign(own, { title: t('Another colour'), type: 'color', value: chosen || colours[0] })
  own.setAttribute('aria-label', own.title)
  const mark = () => {
    swatches.querySelectorAll('button').forEach(swatch =>
      swatch.setAttribute('aria-pressed', String(swatch.value === chosen)))
    own.classList.toggle('active', Boolean(chosen) && !colours.includes(chosen))
  }
  swatches.append(...colours.map((colour, index) => {
    const swatch = make('button', 'class-swatch')
    Object.assign(swatch, { type: 'button', value: colour })
    swatch.setAttribute('aria-label', t('Colour {number}', { number: index + 1 }))
    swatch.style.background = colour
    swatch.addEventListener('click', () => {
      chosen = colour
      mark()
    })
    return swatch
  }), own)
  own.addEventListener('input', () => {
    chosen = own.value
    mark()
  })
  const short = make('input', 'form-input')
  Object.assign(short, { maxLength: MAX_SHORT, placeholder: t('automatic'), type: 'text', value: look ? look.short : '' })
  short.setAttribute('aria-label', t('Short name'))
  root.append(
    make('span', 'settings-label', t('Colour')), swatches,
    make('span', 'settings-label', t('Short name for the bar on the left, for example 7c')), short,
  )
  mark()
  return { root, value: () => ({ colour: chosen, short: short.value.trim() }) }
}

/**
 * The groups in the settings: which there are, who belongs to them, and groups
 * of the own that put people and other groups together. Only for administrators.
 */

export class GroupSettings {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
  }

  /** @returns {HTMLElement[]} Contents of the tab. */

  render() {
    this._root = make('div', 'settings-groups')
    this._load()
    return [this._root]
  }

  async _load() {
    try {
      this._showList(await this.app.api.groups())
    }
    catch (err) {
      this._root.replaceChildren(make('p', 'settings-hint', err.message))
    }
  }

  // ── List ──

  _showList(data) {
    if (this._data && this._data !== data)
      this.app.classes.load()
    this._data = data
    const people = data.people.length
      ? data.people.map(person => this._person(person))
      : [make('p', 'settings-hint', t('Nobody has logged in yet.'))]
    this._root.replaceChildren(
      ...(data.login_disabled ? [make('p', 'settings-result', t('The login is switched off, so everybody is the same user. You can prepare groups now; they count as soon as people log in.'))] : []),
      make('h3', 'form-label', t('Groups')),
      make('p', 'settings-hint', t('Groups of the school server come along when somebody logs in. You can add your own groups and put several groups together in one. Rights for a bucket are given in its settings.')),
      ...data.groups.map(group => this._group(group)),
      button('btn-secondary btn-small', 'school', t('New class'), () => this._showForm(null, true)),
      button('btn-secondary btn-small', 'group_add', t('New group'), () => this._showForm(null)),
      make('h3', 'form-label', t('Users')),
      ...people,
    )
  }

  _group(group) {
    const details = make('details', 'settings-group')
    const summary = make('summary', '')
    summary.append(
      make('span', 'settings-group-name', group.name),
      make('span', 'settings-tag', this._source(group)),
      make('span', 'settings-count', String(group.people.length)),
    )
    if (!group.is_admin) {
      const mark = iconButton('school', group.is_class
        ? t('This is a class. Click if it shall not be one any more') : t('Make this group a class: you can pick it in the bar on the left'),
      async evt => {
        evt.preventDefault()
        this._showList(await this.app.api.markClass(group.name, !group.is_class))
      })
      mark.classList.toggle('active', group.is_class)
      mark.setAttribute('aria-pressed', String(group.is_class))
      summary.append(mark)
    }
    if (group.is_class && !group.is_own)
      summary.append(iconButton('palette', t('Colour and short name'), evt => {
        evt.preventDefault()
        this._showLook(group)
      }))
    if (group.is_own)
      summary.append(
        iconButton('edit', t('Edit'), evt => {
          evt.preventDefault()
          this._showForm(group)
        }),
        iconButton('delete', t('Delete'), evt => {
          evt.preventDefault()
          this._delete(group)
        }),
      )
    details.append(summary)
    const add = (label, text) => {
      const line = make('p', 'settings-hint')
      line.append(make('strong', '', label + ': '), text)
      details.append(line)
    }
    add(t('Members'), group.people.map(name => this._nameOf(name)).join(', ') || t('nobody yet'))
    if (group.includes.length)
      add(t('Contains the groups'), group.includes.join(', '))
    if (group.buckets.length)
      add(t('Access to'), group.buckets.map(({ bucket, role }) => bucket + ' (' + role + ')').join(', '))
    return details
  }

  _source(group) {
    if (group.is_admin)
      return t('administrators')
    if (group.is_own)
      return t('own group')
    return this._data.people.some(({ groups }) => groups.includes(group.name))
      ? t('school server') : t('only named so far')
  }

  /** `Mia Muster (mia)`, or just the user name if nothing else is known. */

  _nameOf(username) {
    const { name } = this._data.people.find(person => person.username === username) || {}
    return name && name !== username ? name + ' (' + username + ')' : username
  }

  _person({ all_groups: groups, last_login: lastLogin, username }) {
    const row = make('div', 'settings-person')
    const text = make('div', '')
    text.append(
      make('div', '', this._nameOf(username)),
      make('div', 'settings-hint', (groups.join(', ') || t('no group')) + ' · '
        + (lastLogin ? t('last login {date}', { date: formatDate(lastLogin) }) : t('not logged in yet'))),
    )
    row.append(text)
    if (lastLogin)
      row.append(iconButton('delete', t('Take off the list'), () => this._forget(username)))
    return row
  }

  /** Colour and short name of a class that comes from the school server. */

  _showLook({ look, name }) {
    const fields = lookFields(this._data.class_colours, look)
    const actions = make('div', 'dialog-actions settings-actions')
    actions.append(
      button('btn-secondary', '', t('Cancel'), () => this._showList(this._data)),
      button('btn-primary', '', t('Save'), async () =>
        this._showList(await this.app.api.markClass(name, true, fields.value()))),
    )
    this._root.replaceChildren(make('h3', 'form-label', name), fields.root, actions)
  }

  // ── Form ──

  _showForm(group, isClass = false) {
    const name = make('input', 'form-input')
    Object.assign(name, { maxLength: 100, type: 'text', value: group ? group.name : '' })
    name.setAttribute('aria-label', t('Name'))
    const members = make('textarea', 'form-input')
    Object.assign(members, { rows: 6, spellcheck: false, value: group ? group.members.join('\n') : '' })
    members.setAttribute('aria-label', t('Members'))
    const others = this._data.groups.filter(item => !item.is_admin && !(group && item.name === group.name))
    const boxes = make('div', 'settings-checks')
    others.forEach(item => {
      const label = make('label', '')
      const box = make('input', '')
      Object.assign(box, { checked: Boolean(group && group.includes.includes(item.name)), type: 'checkbox', value: item.name })
      label.append(box, item.name)
      boxes.append(label)
    })
    this._error = make('div', 'settings-result error')
    const classLabel = make('label', 'settings-class')
    const classBox = make('input', '')
    Object.assign(classBox, { checked: Boolean(group ? group.is_class : isClass), type: 'checkbox' })
    classLabel.append(classBox, t('This is a class: it can be picked in the bar on the left'))
    const look = lookFields(this._data.class_colours, group && group.look)
    const showLook = () => {
      look.root.hidden = !classBox.checked
    }
    classBox.addEventListener('change', showLook)
    showLook()
    const save = button('btn-primary', '', t('Save'), () => this._save(group, {
      includes: [...boxes.querySelectorAll('input:checked')].map(box => box.value),
      is_class: classBox.checked,
      look: classBox.checked ? look.value() : null,
      members: splitNames(members.value),
      name: name.value.trim(),
    }))
    const actions = make('div', 'dialog-actions settings-actions')
    actions.append(button('btn-secondary', '', t('Cancel'), () => this._showList(this._data)), save)
    this._root.replaceChildren(
      make('h3', 'form-label', group ? t('Edit group') : isClass ? t('New class') : t('New group')),
      make('span', 'settings-label', t('Name')), name, classLabel, look.root,
      make('span', 'settings-label', t('Members')),
      make('p', 'settings-hint', t('User names of the school server, one per line. They may also belong to people who have not logged in yet.')),
      members, this._suggestions(members),
      ...(others.length ? [
        make('span', 'settings-label', t('Contains the groups')),
        make('p', 'settings-hint', t('Everybody in these groups belongs to this group, too.')),
        boxes,
      ] : []),
      this._error, actions,
    )
    name.focus()
  }

  /** Known people that a click adds to the members. */

  _suggestions(members) {
    const list = make('div', 'settings-suggestions')
    const render = () => {
      const chosen = splitNames(members.value)
      list.replaceChildren(...this._data.people
        .filter(({ username }) => !chosen.includes(username))
        .map(({ username }) => button('btn-secondary btn-small', 'add', this._nameOf(username), () => {
          members.value = [...splitNames(members.value), username].join('\n')
          render()
        })))
    }
    members.addEventListener('input', render)
    render()
    return list
  }

  async _save(group, values) {
    const isTaken = this._data.groups.some(item =>
      (item.is_own || item.is_admin) && item.name === values.name && !(group && group.name === item.name))
    if (!values.name || isTaken) {
      this._error.textContent = values.name
        ? t('There is already a group with this name.') : t('The group needs a name.')
      return
    }
    try {
      const data = await this.app.api.saveGroup({ ...values, old_name: group ? group.name : null })
      this._showList(data)
      this.app.toast.success(t('Group “{name}” saved.', { name: values.name }))
    }
    catch (err) {
      this._error.textContent = err.message
    }
  }

  async _delete({ buckets, name }) {
    const usage = buckets.length
      ? '\n\n' + t('Its members lose access to: {buckets}', { buckets: buckets.map(({ bucket }) => bucket).join(', ') }) : ''
    // eslint-disable-next-line no-alert
    if (confirm(t('Delete group “{name}”?', { name }) + usage))
      this._showList(await this.app.api.deleteGroup(name))
  }

  async _forget(username) {
    // eslint-disable-next-line no-alert
    if (confirm(t('Take {name} off the list? The next login adds the name again.', { name: this._nameOf(username) })))
      this._showList(await this.app.api.forgetPerson(username))
  }

}
