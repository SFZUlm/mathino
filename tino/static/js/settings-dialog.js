import { AdminSettings } from './admin-settings.js'
import { CROPS, DIMS, FONT_SIZES, personal } from './personal-settings.js'
import { GroupSettings } from './group-settings.js'
import { LoginSettings } from './login-settings.js'
import { LANGUAGES, language, saveLanguage, t } from './i18n.js'
import { make } from './dom.js'

const SOURCE = 'https://github.com/SFZUlm/mathino'
const ORIGIN = 'https://github.com/confirm/tino'

/** Tab to show again after the page was loaded in another language. */

const REOPEN = 'mathino:settings-open'

/**
 * The settings: personal ones, those of the administrators and what MATHINO is.
 */

export class SettingsDialog {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._admin = new AdminSettings(app)
    this._groups = new GroupSettings(app)
    this._login = new LoginSettings(app)
    this._overlay = make('div', 'dialog-overlay settings-overlay')
    this._tabs = new Map()
    this._body = make('div', 'settings-body')
  }

  bind() {
    const title = make('div', 'dialog-header')
    const close = make('button', 'icon-btn')
    close.title = t('Close')
    close.append(make('span', 'material-symbols-outlined', 'close'))
    close.addEventListener('click', () => this.close())
    title.append(make('span', '', t('Settings')), close)

    const tabs = make('div', 'template-tabs')
    ;[
      ['personal', t('Personal')],
      ['wishes', t('Wishes')],
      ['admin', t('Administration')],
      ['groups', t('Groups')],
      ['login', t('Login')],
      ['about', t('About')],
    ].forEach(([name, text]) => {
      const tab = make('button', 'template-tab', text)
      tab.addEventListener('click', () => this._show(name))
      this._tabs.set(name, tab)
      tabs.append(tab)
    })

    const dialog = make('div', 'dialog settings-dialog')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-label', t('Settings'))
    dialog.append(title, tabs, this._body)
    this._overlay.append(dialog)
    this._overlay.addEventListener('click', evt => {
      if (evt.target === this._overlay)
        this.close()
    })

    /* Not on the dialog: a button that was switched off has lost the focus. */

    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    document.body.append(this._overlay)
    document.getElementById('btn-settings').addEventListener('click', () => this.open())
  }

  /** @param {string} [name] - Tab to show first. */

  open(name = this.app.wishes.hasNews ? 'wishes' : 'personal') {
    this._lock(this._tabs.get('admin'), t('Administration'))
    this._lock(this._tabs.get('groups'), t('Groups'))
    this._lock(this._tabs.get('login'), t('Login'))
    this._show(name)
    this._overlay.classList.add('visible')
    this._tabs.get(name).focus()
  }

  /** Only administrators can open some of the tabs; the server checks it, too. */

  _lock(tab, text) {
    tab.disabled = !this.app.isAdmin
    tab.title = this.app.isAdmin ? '' : t('Only for administrators')
    tab.replaceChildren(text)
    if (!this.app.isAdmin)
      tab.prepend(make('span', 'material-symbols-outlined', 'lock'))
  }

  /** Open the settings again after the language was changed or a trial login. */

  reopen() {
    const url = new URL(window.location.href)
    if (url.searchParams.get('settings') === 'login') {
      this._login.openFirst(url.searchParams.get('server'))
      url.searchParams.delete('settings')
      url.searchParams.delete('server')
      window.history.replaceState(null, '', url)
      if (this.app.isAdmin)
        this.open('login')
      return
    }
    if (!sessionStorage.getItem(REOPEN))
      return
    sessionStorage.removeItem(REOPEN)
    this.open()
  }

  close() {
    this._overlay.classList.remove('visible')
  }

  /** The wishes changed: draw their tab again if it is open. */

  showWishes() {
    const tab = this._tabs.get('wishes')
    tab.classList.toggle('has-news', this.app.wishes.hasNews)
    if (tab.classList.contains('active') && this._overlay.classList.contains('visible'))
      this._body.replaceChildren(...this.app.wishes.render())
  }

  _show(name) {
    this._tabs.forEach((tab, key) => tab.classList.toggle('active', key === name))
    const render = {
      about: () => this._about(),
      admin: () => this._admin.render(),
      groups: () => this._groups.render(),
      login: () => this._login.render(),
      personal: () => this._personal(),
      wishes: () => this.app.wishes.render(),
    }
    this._body.replaceChildren(...render[name]())
    this._body.scrollTop = 0
    if (name === 'wishes')
      this.app.wishes.see()
  }

  // ── Personal ──

  _personal() {
    return [
      SettingsDialog._row(t('Appearance'), SettingsDialog._choice(
        { dark: t('Dark'), light: t('Light') }, personal.theme, value => {
          personal.theme = value
          this._show('personal')
        },
      )),
      SettingsDialog._row(t('Language'), SettingsDialog._choice(LANGUAGES, language, code => this._setLanguage(code))),
      SettingsDialog._row(t('Font size'), SettingsDialog._slider(
        t('Font size'), FONT_SIZES, personal.fontSize, value => {
          personal.fontSize = value
        },
      )),
      SettingsDialog._row(t('Dim pages'), SettingsDialog._slider(
        t('Dim pages'), DIMS, personal.dim, value => {
          personal.dim = value
        },
      ), t('Makes the white pages in the preview darker, for the dark and the light appearance on their own. The PDF stays white.')),
      this._cropRow(),
      make('p', 'settings-hint', t('These settings are kept in this browser.')),
    ]
  }

  _cropRow() {
    const redraw = () => this.app.preview.recrop()
    const slider = SettingsDialog._slider(t('Cut margins'), CROPS, personal.crop, value => {
      personal.crop = value
      redraw()
    })
    const input = slider.querySelector('input')
    const toggle = make('input', '')
    toggle.type = 'checkbox'
    toggle.checked = personal.isCropped
    toggle.setAttribute('aria-label', t('Cut margins'))
    input.disabled = !toggle.checked
    toggle.addEventListener('change', () => {
      personal.isCropped = toggle.checked
      input.disabled = !toggle.checked
      redraw()
    })
    slider.prepend(toggle)
    return SettingsDialog._row(
      t('Cut margins'), slider,
      t('Cuts white margins, so that the text gets larger. In the PDF, the text is enlarged too and the page keeps its size.'),
    )
  }

  async _setLanguage(code) {
    if (code === language)
      return
    if (this.app.dirty.size)
      await this.app.editor.saveCurrentFile()
    saveLanguage(code)
    sessionStorage.setItem(REOPEN, 'yes')
    window.location.reload()
  }

  static _row(label, control, hint) {
    const row = make('div', 'settings-row')
    row.append(make('span', 'settings-label', label), control)
    if (hint)
      row.append(make('p', 'settings-hint', hint))
    return row
  }

  /** Buttons of which one is chosen. */

  static _choice(options, current, onChange) {
    const group = make('div', 'overview-modes settings-choice')
    const select = value => [...group.children].forEach(button => {
      const isActive = button.dataset.value === value
      button.classList.toggle('active', isActive)
      button.setAttribute('aria-pressed', String(isActive))
    })
    Object.entries(options).forEach(([value, text]) => {
      const button = make('button', '', text)
      button.dataset.value = value
      button.addEventListener('click', () => {
        select(value)
        onChange(value)
      })
      group.append(button)
    })
    select(current)
    return group
  }

  static _slider(label, { max, min, step }, current, onChange) {
    const wrap = make('div', 'settings-slider')
    const input = make('input', '')
    Object.assign(input, { max, min, step, type: 'range' })
    input.value = current
    input.setAttribute('aria-label', label)
    const text = make('output', '', current + ' %')
    input.addEventListener('input', () => {
      text.textContent = input.value + ' %'
      onChange(Number(input.value))
    })
    wrap.append(input, text)
    return wrap
  }

  // ── About ──

  _about() {
    const { tinoVersion, typstVersion, version } = this.app.config
    const facts = make('dl', 'settings-facts')
    const add = (name, ...value) => {
      const text = make('dd', '')
      text.append(...value)
      facts.append(make('dt', '', name), text)
    }
    add(t('Version'), version)
    add(t('Made by'), 'R.Reichle (drei)')
    add(t('Place'), 'Robert-Bosch-Gymnasium Langenau')
    add(t('Based on'), SettingsDialog._link('TINO ' + tinoVersion, ORIGIN), ' ' + t('by confirm IT (Switzerland)'))
    add(t('Typesetting'), typstVersion && typstVersion.toLowerCase().includes('typst')
      ? typstVersion : 'Typst ' + (typstVersion || ''))
    add(t('Source code'), SettingsDialog._link(SOURCE.replace('https://', ''), SOURCE))
    add(t('License'), SettingsDialog._link('AGPL-3.0', SOURCE + '/blob/main/LICENSE'))
    return [
      make('div', 'settings-logo', 'MATHINO'),
      make('p', 'settings-lead', t('For practising math tasks and keeping track of what you have already solved.')),
      facts,
      make('p', 'settings-hint', t('MATHINO is free software: everybody may use, study, change and share it under the terms of this license.')),
    ]
  }

  static _link(text, href) {
    const link = make('a', '', text)
    Object.assign(link, { href, rel: 'noopener', target: '_blank' })
    return link
  }

}
