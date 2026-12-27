import { make } from './dom.js'
import { t } from './i18n.js'

const NEW_COLOUR = '#a05cff'
const NEW_TAG_COLOUR = '#12a594'
const MAX_PATTERNS = 5

/** At most this many tasks without parts are listed. */

const MAX_LISTED = 8

/** A colour variable of the page as `#rrggbb`. */

const colourOf = name => {
  const probe = make('span', '')
  probe.style.color = 'var(' + name + ')'
  document.body.append(probe)
  const parts = getComputedStyle(probe).color.match(/\d+/gu).slice(0, 3)
  probe.remove()
  return '#' + parts.map(part => Number(part).toString(16).padStart(2, '0')).join('')
}

const iconButton = (icon, title, onClick) => {
  const button = make('button', 'icon-btn')
  button.title = title
  button.setAttribute('aria-label', title)
  button.append(make('span', 'material-symbols-outlined', icon))
  button.addEventListener('click', onClick)
  return button
}

const textInput = (value, attributes) => {
  const input = make('input', 'form-input')
  input.type = 'text'
  input.value = value
  Object.entries(attributes).forEach(([name, text]) => input.setAttribute(name, text))
  return input
}

/**
 * The part of the settings that is the same for all users: the types of tasks
 * and the texts that mark the parts of a task. Only administrators get here.
 */

export class AdminSettings {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
  }

  /** @returns {HTMLElement[]} Contents of the tab with the saved settings. */

  render() {
    this._topics = make('div', 'settings-topics')
    this._colours = this._colourRows()
    this._tags = make('div', 'settings-topics')
    this._patterns = make('div', 'settings-patterns')
    this._limits = this._limitRows()
    this._holidays = make('div', 'settings-topics')
    this._addPattern = AdminSettings._iconTextButton('add', t('Add another text'), () => this._pattern(''))
    this._result = make('div', 'settings-result')
    this._fill(this.app.settings)
    return [
      make('h3', 'form-label', t('Types of tasks')),
      make('p', 'settings-hint', t('MATHINO finds the type behind the middle dot in the header of a task (“· Analysis”) or by the short name in the file name (“2024-Ana-1-A”).')),
      this._topics,
      AdminSettings._iconTextButton('add', t('Add type'), () => this._topic({ colour: NEW_COLOUR, name: '', short: '' }).focus()),
      make('h3', 'form-label', t('Parts of a task')),
      make('p', 'settings-hint', t('This text at the start of a line marks a part that gets its own traffic light. {x} stands for its name, for example #teil("{x}") or *{x})*.')),
      this._patterns,
      this._addPattern,
      make('h3', 'form-label', t('Tags')),
      make('p', 'settings-hint', t('Tags for tasks, to filter by them in the overview. “Admin only”: administrators set the tag for everybody. All other tags belong to each user alone.')),
      this._tags,
      AdminSettings._iconTextButton('add', t('Add tag'), () => this._tag({ colour: NEW_TAG_COLOUR, id: '', is_admin_only: false, name: '' }).focus()),
      make('h3', 'form-label', t('Regularity')),
      make('p', 'settings-hint', t('The statistics tell from the last eight weeks whether somebody works regularly. The current week and holidays are never a gap.')),
      this._limits,
      make('h3', 'form-label', t('Holidays')),
      this._holidays,
      AdminSettings._iconTextButton('add', t('Add holidays'), () => this._holiday({ first: '', last: '', name: '' }).focus()),
      make('h3', 'form-label', t('Colours')),
      this._colours,
      make('h3', 'form-label', t('API Keys')),
      make('p', 'settings-hint', t('With an API key other programs, for example Claude, can work with the files.')),
      AdminSettings._iconTextButton('key', t('Manage API keys'), () => {
        this.app.settingsDialog.close()
        this.app.apiKeyManager.open()
      }),
      this._result,
      this._actions(),
    ]
  }

  _actions() {
    const actions = make('div', 'dialog-actions settings-actions')
    const add = (className, text, onClick) => {
      const button = make('button', 'btn ' + className, text)
      button.addEventListener('click', async () => {
        button.disabled = true
        try {
          await onClick()
        }
        catch (err) {
          this._message(true, err.message)
        }
        button.disabled = false
      })
      actions.append(button)
    }
    add('btn-secondary', t('Defaults'), async () => {
      this._fill(await this.app.api.defaultSettings())
      this._message(false, t('These are the defaults. They are used after you save.'))
    })
    add('btn-secondary', t('Try'), () => this._try())
    add('btn-primary', t('Save'), () => this._save())
    return actions
  }

  static _iconTextButton(icon, text, onClick) {
    const button = make('button', 'btn btn-secondary btn-small', '')
    button.append(make('span', 'material-symbols-outlined', icon), text)
    button.addEventListener('click', onClick)
    return button
  }

  _colourRows() {
    const rows = make('div', 'settings-colours')
    const add = text => {
      const label = make('label', '')
      const input = make('input', '')
      input.type = 'color'
      label.append(input, text)
      rows.append(label)
      return input
    }
    this._accent = add(t('Buttons and links'))
    this._logo = add(t('Logo'))
    this._frame = add(t('Frame around finished tasks'))

    /* As long as both are the same, the logo changes along. */

    let before = ''
    this._accent.addEventListener('focus', () => {
      before = this._accent.value
    })
    this._accent.addEventListener('input', () => {
      if (this._logo.value === before)
        this._logo.value = this._accent.value
      before = this._accent.value
    })
    return rows
  }

  _limitRows() {
    const rows = make('div', 'settings-colours')
    this._limitInputs = {}
    const add = (key, max, min, text) => {
      const label = make('label', '')
      const input = make('input', 'form-input')
      Object.assign(input, { max, min, required: true, type: 'number' })
      this._limitInputs[key] = input
      label.append(input, text)
      rows.append(label)
    }
    add('active_weeks', 100, 10, t('% of the weeks need at least one part'))
    add('strongest_week', 100, 10, t('% of all parts at most in a single week'))
    add('many_parts', 50, 1, t('parts per week or more count as much'))
    return rows
  }

  _holiday({ first, last, name }) {
    const row = make('div', 'settings-holiday')
    const text = textInput(name, { 'aria-label': t('Holidays'), 'maxlength': 40, 'placeholder': t('Holidays') })
    const day = (value, label) => {
      const input = textInput(value, { 'aria-label': label, 'title': label })
      input.type = 'date'
      input.value = value
      return input
    }
    row.append(
      text, day(first, t('First day')), day(last, t('Last day')),
      iconButton('delete', t('Delete'), () => row.remove()),
    )
    this._holidays.append(row)
    return text
  }

  _tag({ colour, id, is_admin_only: isAdminOnly, name }) {
    const row = make('div', 'settings-tag-row')
    row.dataset.id = id || 'tag-' + Math.random().toString(36).slice(2, 10)
    const picker = make('input', '')
    Object.assign(picker, { title: t('Colour'), type: 'color', value: colour })
    picker.setAttribute('aria-label', t('Colour'))
    const text = textInput(name, { 'aria-label': t('Tag'), 'maxlength': 30, 'placeholder': t('Tag') })
    const label = make('label', '')
    const box = make('input', '')
    Object.assign(box, { checked: isAdminOnly, type: 'checkbox' })
    label.append(box, t('Admin only'))
    const reset = iconButton('restart_alt', t('Take this tag off all tasks'), () => this._resetTag(id, name))
    reset.disabled = !id || !this.app.settings.tags.some(tag => tag.id === id && tag.is_admin_only)
    row.append(picker, text, label, reset, iconButton('delete', t('Delete'), () => row.remove()))
    this._tags.append(row)
    return text
  }

  async _resetTag(id, name) {
    // eslint-disable-next-line no-alert
    if (!confirm(t('Take “{tag}” off all tasks in all buckets?', { tag: name })))
      return
    try {
      const { count } = await this.app.api.clearTagEverywhere(id)
      await this.app.fileTree.reloadProgress()
      this._message(false, t('“{tag}” was taken off {count} tasks.', { count, tag: name }))
    }
    catch (err) {
      this._message(true, err.message)
    }
  }

  _fill({ colours, holidays, parts, regularity, tags, topics }) {
    Object.entries(this._limitInputs).forEach(([key, input]) => {
      input.value = regularity[key]
    })
    this._holidays.replaceChildren()
    holidays.forEach(holiday => this._holiday(holiday))
    this._tags.replaceChildren()
    tags.forEach(tag => this._tag(tag))
    this._accent.value = colours.accent || colourOf('--default-accent')
    this._logo.value = colours.logo || this._accent.value
    this._frame.value = colours.frame
    this._topics.replaceChildren()
    this._patterns.replaceChildren()
    topics.forEach(topic => this._topic(topic))
    parts.forEach(pattern => this._pattern(pattern))
  }

  _topic({ colour, name, short }) {
    const row = make('div', 'settings-topic')
    const picker = make('input', '')
    picker.type = 'color'
    picker.value = colour
    picker.title = t('Colour')
    picker.setAttribute('aria-label', t('Colour'))
    const shortInput = textInput(short, { 'aria-label': t('Short name'), 'maxlength': 12, 'placeholder': t('Short name') })
    row.append(
      picker, shortInput,
      textInput(name, { 'aria-label': t('Meaning'), 'maxlength': 60, 'placeholder': t('Meaning') }),
      iconButton('delete', t('Delete'), () => row.remove()),
    )
    this._topics.append(row)
    return shortInput
  }

  _pattern(value) {
    const row = make('div', 'settings-pattern')
    const input = textInput(value, {
      'aria-label': t('Text that marks a part'), 'maxlength': 80, 'placeholder': '#teil("{x}")', 'spellcheck': 'false',
    })
    row.append(input, iconButton('delete', t('Delete'), () => {
      row.remove()
      this._countPatterns()
    }))
    this._patterns.append(row)
    this._countPatterns()
  }

  _countPatterns() {
    const count = this._patterns.children.length
    this._addPattern.hidden = count >= MAX_PATTERNS
    this._patterns.querySelectorAll('.icon-btn').forEach(button => {
      button.disabled = count === 1
    })
  }

  /** What was entered; throws an error with an explanation if it is not valid. */

  _read() {
    const topics = [...this._topics.children].map(row => {
      const [colour, short, name] = [...row.querySelectorAll('input')].map(input => input.value.trim())
      return { colour, name, short }
    })
    const parts = [...this._patterns.querySelectorAll('input')].map(input => input.value.trim())
    if (topics.some(({ name, short }) => !name || !/^[\p{L}\p{N}]+$/u.test(short)))
      throw new Error(t('Each type needs a meaning and a short name of letters and digits.'))
    if (new Set(topics.map(({ short }) => short.toLowerCase())).size < topics.length)
      throw new Error(t('Every short name may be used only once.'))
    if (parts.some(text => text.split('{x}').length !== 2 || text === '{x}'))
      throw new Error(t('Each text needs {x} exactly once and something else around it.'))
    const [accent, logo, frame] = [this._accent, this._logo, this._frame].map(({ value }) => value)
    const colours = {
      accent: accent === colourOf('--default-accent') ? null : accent,
      frame,
      logo: logo === accent ? null : logo,
    }
    const tags = [...this._tags.children].map(row => {
      const [picker, name, box] = row.querySelectorAll('input')
      return { colour: picker.value, id: row.dataset.id, is_admin_only: box.checked, name: name.value.trim() }
    })
    if (tags.some(({ name }) => !name) || new Set(tags.map(({ name }) => name.toLowerCase())).size < tags.length)
      throw new Error(t('Each tag needs a name of its own.'))
    return { colours, ...this._readRegularity(), parts, tags, topics }
  }

  _readRegularity() {
    const limits = Object.entries(this._limitInputs)
    if (limits.some(([, input]) => !input.checkValidity()))
      throw new Error(t('Regularity needs whole numbers: 10 to 100 percent and 1 to 50 parts.'))
    const holidays = [...this._holidays.children].map(row => {
      const [name, first, last] = [...row.querySelectorAll('input')].map(input => input.value.trim())
      return { first, last, name }
    }).sort((one, other) => one.first.localeCompare(other.first))
    if (holidays.some(({ first, last, name }) => !name || !first || !last || first > last))
      throw new Error(t('All holidays need a name, a first day and a last day after it.'))
    return { holidays, regularity: Object.fromEntries(limits.map(([key, input]) => [key, Number(input.value)])) }
  }

  /** Show what would be found with these settings, without saving them. */

  async _try() {
    const settings = this._read()
    const found = await this.app.api.checkSettings(settings)
    const lines = [t('{tasks} tasks with {parts} parts found.', found)]
    const names = settings.topics.map(({ short }) => short + ': ' + (found.topics[short] || 0))
    if (found.topics[''])
      names.push(t('without type') + ': ' + found.topics[''])
    lines.push(names.join(' · '))
    const without = found.without_parts
    if (without.length)
      lines.push(t('Without parts, they get one traffic light for the whole task:') + ' '
        + without.slice(0, MAX_LISTED).join(', ') + (without.length > MAX_LISTED ? ' …' : ''))
    this._message(false, ...lines)
  }

  async _save() {
    const saved = await this.app.api.saveSettings(this._read())
    await this.app.useSettings(saved)
    this._fill(saved)
    this._message(false, t('Saved for all users.'))
  }

  _message(isError, ...lines) {
    this._result.classList.toggle('error', isError)
    this._result.replaceChildren(...lines.map(line => make('p', '', line)))
    this._result.scrollIntoView({ block: 'nearest' })
  }

}
