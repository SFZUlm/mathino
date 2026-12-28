import { Popup } from './popup.js'
import { make } from './dom.js'
import { t } from './i18n.js'

const NEW_COLOUR = '#a05cff'

/** The list of the types that all classes have. */

const FOR_ALL = ''

const same = (one, other) => one.trim().toLowerCase() === other.trim().toLowerCase()

/**
 * The types of tasks in the settings: one list for all classes and one for each
 * class. A type can be in the lists of several classes; it is the same one then.
 */

export class TopicList {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._popup = new TopicClasses()
    this._topics = []
    this._view = FOR_ALL
    this.root = make('div', 'topic-list')
    this._tabs = make('div', 'topic-tabs')
    this._rows = make('div', 'settings-topics')
    this._hint = make('p', 'settings-hint')
    const add = make('button', 'btn btn-secondary btn-small')
    add.append(make('span', 'material-symbols-outlined', 'add'), t('Add type'))
    add.addEventListener('click', () => this._add())
    this.root.append(this._tabs, this._rows, add, this._hint)
  }

  get _classes() {
    return this.app.classes.all
  }

  /** Show the types of the settings, for the class chosen beside the buckets. */

  fill(topics) {
    this._topics = topics.map(topic => ({ ...topic, classes: [...topic.classes || []] }))
    const [chosen] = this.app.classes.names
    this._view = chosen || FOR_ALL
    this._render()
  }

  _isShown({ classes }) {
    const known = classes.filter(name => this._classes.some(item => item.name === name))
    return this._view === FOR_ALL ? !known.length : known.includes(this._view)
  }

  _render() {
    this._tabs.hidden = !this._classes.length
    this._tabs.replaceChildren(...[{ name: FOR_ALL }, ...this._classes].map(item => this._tab(item)))
    this._rows.replaceChildren(...this._topics.filter(topic => this._isShown(topic)).map(topic => this._row(topic)))
    const common = this._topics.filter(({ classes }) => !classes.length).map(({ short }) => short).join(', ')
    this._hint.hidden = !this._classes.length
    this._hint.textContent = this._view === FOR_ALL
      ? t('Every class has these types. Choose a class above for types of its own.')
      : t('Only tasks of this class get these types. It has those for all classes, too: {list}.', { list: common || '–' })
  }

  _tab({ colour, name }) {
    const tab = make('button', 'topic-tab', name || t('For all classes'))
    tab.classList.toggle('active', name === this._view)
    tab.setAttribute('aria-pressed', String(name === this._view))
    if (colour)
      tab.style.setProperty('--own', colour)
    tab.addEventListener('click', () => {
      this._view = name
      this._render()
    })
    return tab
  }

  _row(topic) {
    const row = make('div', 'settings-topic')
    const input = (key, type, attributes) => {
      const field = make('input', type === 'color' ? '' : 'form-input')
      Object.assign(field, { type, value: topic[key], ...attributes })
      field.setAttribute('aria-label', attributes.title || attributes.placeholder)
      field.addEventListener('input', () => {
        topic[key] = field.value
      })
      return field
    }
    row.append(
      input('colour', 'color', { title: t('Colour') }),
      input('short', 'text', { maxLength: 12, placeholder: t('Short name') }),
      input('name', 'text', { maxLength: 60, placeholder: t('Meaning') }),
    )
    if (this._classes.length)
      row.append(this._classButton(topic))
    row.classList.toggle('has-classes', this._classes.length > 0)
    const remove = make('button', 'icon-btn')
    remove.title = t('Delete')
    remove.setAttribute('aria-label', remove.title)
    remove.append(make('span', 'material-symbols-outlined', 'delete'))
    remove.addEventListener('click', () => this._remove(topic))
    row.append(remove)
    return row
  }

  /** Tells which classes have the type and changes that. */

  _classButton(topic) {
    const button = make('button', 'icon-btn')
    button.title = topic.classes.length ? topic.classes.join(', ') : t('For all classes')
    button.setAttribute('aria-label', t('Classes with this type'))
    button.append(make('span', 'material-symbols-outlined', 'group'))
    button.addEventListener('click', () => this._popup.open(button, this._classes, topic, () => this._render()))
    return button
  }

  _add() {
    this._topics.push({ classes: this._view === FOR_ALL ? [] : [this._view], colour: NEW_COLOUR, name: '', short: '' })
    this._render()
    this._rows.lastElementChild.querySelector('input[type="text"]').focus()
  }

  /** In the list of a class only this class loses the type. */

  _remove(topic) {
    topic.classes = topic.classes.filter(name => name !== this._view)
    if (this._view === FOR_ALL || !topic.classes.length)
      this._topics = this._topics.filter(item => item !== topic)
    this._render()
  }

  /** The types to save; throws an error with an explanation if they are not valid. */

  read() {
    const found = []
    for (const { classes, colour, name, short } of this._topics) {
      const topic = { classes, colour, name: name.trim(), short: short.trim() }
      if (!topic.name || !/^[\p{L}\p{N}]+$/u.test(topic.short))
        throw new Error(t('Each type needs a meaning and a short name of letters and digits.'))
      const other = found.find(item => same(item.short, topic.short))
      if (!other)
        found.push(topic)
      else if (same(other.name, topic.name))

        /* Entered for two classes: one type for both. */

        other.classes = other.classes.length && classes.length ? [...new Set([...other.classes, ...classes])] : []
      else
        throw new Error(t('The short name “{short}” is used twice: for “{one}” and “{other}”.', { one: other.name, other: topic.name, short: topic.short }))
    }
    return found
  }

}

/** A tick for each class that has a type; without any it is for all classes. */

class TopicClasses extends Popup {

  constructor() {
    super('topic-classes')
  }

  open(button, classes, topic, onChange) {
    const tick = (text, isOn, onClick) => {
      const label = make('label', 'tree-new-item')
      const box = make('input')
      Object.assign(box, { checked: isOn, type: 'checkbox' })
      box.addEventListener('change', () => onClick(box.checked))
      label.append(box, make('span', '', text))
      return label
    }
    const change = names => {
      topic.classes = names
      this.close()
      onChange()
    }
    this._menu.replaceChildren(
      make('div', 'file-menu-label', t('Classes with this type')),
      tick(t('For all classes'), !topic.classes.length, isOn => change(isOn ? [] : topic.classes)),
      ...classes.map(({ name }) => tick(name, topic.classes.includes(name), isOn => change(
        isOn ? [...topic.classes, name] : topic.classes.filter(item => item !== name),
      ))),
    )
    this.show(button)
  }

}
