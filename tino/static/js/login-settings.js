import { make } from './dom.js'
import { t } from './i18n.js'

const PROBLEMS = {
  needs_admin: t('Enter at least one administrator, best yourself.'),
  needs_client: t('Client ID and client secret are needed.'),
  needs_https: t('Both addresses have to start with https://.'),
  no_login_service: t('The server answers, but offers no login with OpenID Connect under this address.'),
  unreachable: t('The school server cannot be reached from MATHINO.'),
}

const WAIT_MS = 1500
const MAX_TRIES = 40

const splitNames = text => [...new Set(text.split(/[\n,;]+/u).map(name => name.trim()).filter(Boolean))]

/**
 * Login with the school server in the settings. It is saved as a draft first;
 * only after a trial login as administrator it can be switched on.
 */

export class LoginSettings {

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
      this._show(await this.app.api.loginSettings())
    }
    catch (err) {
      this._root.replaceChildren(make('p', 'settings-hint', err.message))
    }
  }

  _show(state) {
    this._state = state
    const { draft } = state
    const isHttps = window.location.protocol === 'https:'
    this._baseUrl = this._input(draft.base_url || (isHttps ? window.location.origin : ''), 'https://mathino.schule.de')
    this._issuer = this._input(draft.issuer, 'https://iserv.schule.de')
    this._clientId = this._input(draft.client_id, '')
    this._secret = this._input('', state.has_secret ? t('saved, leave empty to keep it') : '')
    Object.assign(this._secret, { autocomplete: 'new-password', type: 'password' })
    this._users = this._input(draft.admin_users.join(', '), 'r.muster')
    this._groups = this._input(draft.admin_groups.join(', '), '')
    this._scopes = this._input(draft.scopes, t('automatic'))
    this._claim = this._input(draft.groups_claim, t('automatic'))
    this._redirect = make('code', '')
    this._baseUrl.addEventListener('input', () => this._showRedirect())
    this._showRedirect()
    this._result = make('div', 'settings-result')

    const more = make('details', 'settings-more')
    more.append(
      make('summary', '', t('More')),
      ...LoginSettings._field(t('Groups of administrators'), this._groups, t('Everybody in these groups of the school server is an administrator.')),
      ...LoginSettings._field(t('Scopes'), this._scopes),
      ...LoginSettings._field(t('Field with the groups'), this._claim),
    )
    const redirect = make('p', 'settings-hint')
    redirect.append(t('Enter this redirect URI there:') + ' ', this._redirect)
    this._root.replaceChildren(
      make('p', 'settings-result', LoginSettings._status(state)),
      make('h3', 'form-label', t('1. Addresses')),
      ...LoginSettings._field(t('Address of MATHINO'), this._baseUrl, t('The address that everybody uses, with https://. It needs a reverse proxy with a certificate.')),
      ...LoginSettings._field(t('Address of the school server'), this._issuer),
      make('h3', 'form-label', t('2. Access to the school server')),
      make('p', 'settings-hint', t('The administrator of the school server creates it. In IServ: Administration → System → Single sign-on → Add.')),
      redirect,
      ...LoginSettings._field(t('Client ID'), this._clientId),
      ...LoginSettings._field(t('Client secret'), this._secret),
      make('h3', 'form-label', t('3. Administrators')),
      ...LoginSettings._field(t('User names'), this._users, t('User names at the school server, separated by commas.')),
      more, this._result, this._actions(),
    )
    this._showTrial(state)
  }

  static _status({ is_from_settings: isFromSettings, is_on: isOn }) {
    if (!isOn)
      return t('The login is switched off: everybody who opens MATHINO is an administrator.')
    return isFromSettings
      ? t('The login is switched on.') : t('The login is switched on, set up in the docker-compose.yml.')
  }

  _input(value, placeholder) {
    const input = make('input', 'form-input')
    Object.assign(input, { autocomplete: 'off', placeholder, spellcheck: false, type: 'text', value })

    /* A trial login only counts for exactly what was saved. */

    input.addEventListener('input', () => {
      if (this._on)
        this._on.disabled = true
      if (this._trial)
        this._trial.disabled = true
    })
    return input
  }

  static _field(text, input, hint) {
    const label = make('label', 'settings-field')
    label.append(make('span', 'settings-label', text), input)
    return hint ? [label, make('p', 'settings-hint', hint)] : [label]
  }

  _showRedirect() {
    const url = this._baseUrl.value.trim().replace(/\/+$/u, '')
    this._redirect.textContent = (url ? url.replace(/^(?!https?:\/\/)/u, 'https://') : 'https://…') + '/oidc/callback'
  }

  _actions() {
    const add = (className, text, onClick) => {
      const button = make('button', 'btn ' + className, text)
      button.addEventListener('click', onClick)
      return button
    }
    const { draft, is_in_use: isInUse, trial } = this._state
    this._save = add('btn-secondary', t('Save and check'), () => this._saveDraft())
    this._trial = add('btn-secondary', t('Trial login'), () => {
      window.location.href = draft.base_url + '/oidc/trial'
    })
    this._trial.disabled = !draft.issuer || Boolean(this._state.problem)
    this._on = add('btn-primary', this._state.is_on ? t('Use these settings') : t('Switch login on'), () => this._switchOn())
    this._on.disabled = isInUse || !(trial && trial.is_admin)
    const actions = make('div', 'dialog-actions settings-actions')
    actions.append(this._save, this._trial, this._on)
    return actions
  }

  _message(isError, ...lines) {
    this._result.classList.toggle('error', isError)
    this._result.replaceChildren(...lines.map(line => make('p', '', line)))
    this._result.scrollIntoView({ block: 'nearest' })
  }

  /** What came out of the last trial login with these settings. */

  _showTrial({ is_in_use: isInUse, trial }) {
    if (!trial || isInUse)
      return
    if (trial.error) {
      this._message(true, t('The trial login failed: {error}', { error: trial.error }))
      return
    }
    const lines = [
      t('Trial login worked: {name}', { name: trial.name ? trial.name + ' (' + trial.username + ')' : trial.username }),
      t('Groups') + ': ' + (trial.groups.join(', ') || t('none')),
    ]
    if (!trial.groups.length)
      lines.push(t('The school server sent these fields: {fields}', { fields: trial.claims.join(', ') }))
    lines.push(trial.is_admin
      ? t('You would be an administrator. Now you can switch the login on.')
      : t('You would not be an administrator. Enter your user name “{name}” above, otherwise you lock yourself out.', { name: trial.username }))
    this._message(!trial.is_admin, ...lines)
  }

  async _saveDraft() {
    this._save.disabled = true
    try {
      const state = await this.app.api.saveLoginSettings({
        admin_groups: splitNames(this._groups.value),
        admin_users: splitNames(this._users.value),
        base_url: this._baseUrl.value,
        client_id: this._clientId.value,
        client_secret: this._secret.value,
        groups_claim: this._claim.value,
        issuer: this._issuer.value,
        scopes: this._scopes.value,
      })
      this._show(state)
      if (state.problem)
        this._message(true, t('Saved.') + ' ' + PROBLEMS[state.problem])
      else if (!state.trial && !state.is_in_use)
        this._message(false, t('Saved, the school server answers. Next is the trial login: nothing changes for the others yet.'))
    }
    catch (err) {
      this._save.disabled = false
      this._message(true, PROBLEMS[err.message] || err.message)
    }
  }

  async _switchOn() {
    const { is_on: isOn } = this._state
    // eslint-disable-next-line no-alert
    if (!confirm(t('MATHINO starts again now, that takes a few seconds. Afterwards everybody has to log in.')))
      return
    // eslint-disable-next-line no-alert
    const takeOver = !isOn && confirm(t('Take over the traffic lights and dates so far into the account “{name}”?', { name: this._state.trial.username }))
    if (this.app.dirty.size)
      await this.app.editor.saveCurrentFile()
    try {
      const { url } = await this.app.api.switchLoginOn(takeOver)
      this._on.disabled = true
      this._message(false, t('MATHINO starts again …'))
      await LoginSettings._waitForStart()
      window.location.href = url
    }
    catch (err) {
      this._message(true, err.message)
    }
  }

  static async _waitForStart() {
    for (let tries = 0; tries < MAX_TRIES; tries += 1) {
      await new Promise(resolve => {
        setTimeout(resolve, WAIT_MS)
      })
      const res = await fetch('health', { cache: 'no-store' }).catch(() => null)
      if (res && res.ok)
        return
    }
    throw new Error(t('MATHINO does not answer. Please start it again on the server.'))
  }

}
