import { make } from './dom.js'
import { t } from './i18n.js'

/** Id of the first server; its names stay as they are. */

const MAIN = 'main'

/** Parts of error messages that school servers send, and what to do then. */

const HINTS = [
  ['invalid_scope', t('The school server does not allow these scopes. Allow them there, or enter only the allowed ones under “More”, for example: openid profile email')],
  ['unauthorized_client', t('Allow the grant type “authorization code” for this access at the school server.')],
  ['redirect_uri', t('The redirect URI at the school server has to be exactly the one shown here.')],
  ['invalid_client', t('Client ID or client secret are not correct.')],
]

const PROBLEMS = {
  needs_admin: t('Enter at least one administrator, best yourself.'),
  needs_label: t('The server needs a name.'),
  needs_main: t('First set up and switch on the first server.'),
  own_server: t('You are logged in with this server yourself. Log in with the other one first.'),
  needs_client: t('Client ID and client secret are needed.'),
  needs_https: t('Both addresses have to start with https://.'),
  no_login_service: t('The server answers, but offers no login with OpenID Connect under this address.'),
  unreachable: t('The school server cannot be reached from MATHINO.'),
}

const WAIT_MS = 1500
const MAX_TRIES = 40

const splitNames = text => [...new Set(text.split(/[\n,;]+/u).map(name => name.trim()).filter(Boolean))]

/**
 * Login with one or more school servers in the settings. Each is saved as a
 * draft first; only after a trial login it can be switched on.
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
      const answer = await this.app.api.loginSettings()
      this._showAll(answer, this._openFirst || answer.current)
      this._openFirst = null
    }
    catch (err) {
      this._root.replaceChildren(make('p', 'settings-hint', err.message))
    }
  }

  /** Show this server when the tab is opened next, after a trial login with it. */

  openFirst(server) {
    this._openFirst = server
  }

  /** @param {object} answer - All servers. @param {string} id - The one to show. */

  _showAll(answer, id) {
    this._servers = answer.servers
    const state = this._servers.find(server => server.id === id)
      || (id === 'new' ? LoginSettings._empty() : this._servers[0])
    this._show({ ...state, problem: answer.problem })
  }

  static _empty() {
    return {
      callback: '',
      draft: { admin_groups: [], admin_users: [], base_url: '', client_id: '', groups_claim: '', issuer: '', scopes: '' },
      id: 'new', is_from_settings: false, is_in_use: false, is_on: false, label: '', trial: null,
    }
  }

  static _nameOf({ draft, id, label }) {
    return label || draft.issuer.replace(/^https?:\/\//u, '') || (id === MAIN ? t('First server') : t('Another server'))
  }

  /** Buttons to choose the server whose settings are shown. */

  _chooser(current) {
    const row = make('div', 'login-servers')
    this._servers.forEach(server => {
      const button = make('button', 'btn btn-secondary btn-small', LoginSettings._nameOf(server))
      button.classList.toggle('active', server.id === current)
      button.append(make('span', 'settings-tag', server.is_on ? t('on') : t('off')))
      button.addEventListener('click', () => this._show(server))
      row.append(button)
    })
    if (this._servers[0].is_on) {
      const add = make('button', 'btn btn-secondary btn-small', t('Another server'))
      add.prepend(make('span', 'material-symbols-outlined', 'add'))
      add.classList.toggle('active', current === 'new')
      add.addEventListener('click', () => this._show(LoginSettings._empty()))
      row.append(add)
    }
    return row
  }

  _show(state) {
    this._state = state
    const { draft } = state
    this._isMain = state.id === MAIN
    const isHttps = window.location.protocol === 'https:'
    this._baseUrl = this._input(draft.base_url || (isHttps ? window.location.origin : ''), 'https://mathino.schule.de')
    this._label = this._input(state.label, 'IServ')
    this._label.maxLength = 40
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
    const users = this._isMain
      ? t('User names at the school server, separated by commas.')
      : t('Optional. User names at this server, separated by commas.')
    this._root.replaceChildren(
      this._chooser(state.id),
      make('p', 'settings-result', LoginSettings._status(state)),
      ...(this._isMain ? [] : [make('p', 'settings-hint', LoginSettings._suffixHint(state))]),
      make('h3', 'form-label', t('1. Addresses')),
      ...(this._isMain ? LoginSettings._field(t('Address of MATHINO'), this._baseUrl, t('The address that everybody uses, with https://. It needs a reverse proxy with a certificate.')) : []),
      ...LoginSettings._field(t('Address of the school server'), this._issuer),
      ...LoginSettings._field(t('Name on the login button'), this._label),
      make('h3', 'form-label', t('2. Access to the school server')),
      make('p', 'settings-hint', t('The administrator of the school server creates it. In IServ: Administration → System → Single sign-on → Add.')),
      redirect,
      ...LoginSettings._field(t('Client ID'), this._clientId),
      ...LoginSettings._field(t('Client secret'), this._secret),
      make('h3', 'form-label', t('3. Administrators')),
      ...LoginSettings._field(t('User names'), this._users, users),
      more, this._result, this._actions(),
    )
    this._showTrial(state)
  }

  /** People and groups of another server get its id, so nobody is mixed up. */

  static _suffixHint({ id }) {
    return id === 'new'
      ? t('People and groups of this server get an ending, for example mia@sfz. So nobody is mistaken for somebody with the same name at the first server.')
      : t('People and groups of this server have the ending @{id}, for example mia@{id}.', { id })
  }

  static _status({ id, is_from_settings: isFromSettings, is_on: isOn }) {
    if (id !== MAIN)
      return isOn ? t('Login with this server is switched on.') : t('Login with this server is not switched on yet.')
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
    if (!this._isMain) {
      this._redirect.textContent = this._state.callback || t('is shown after saving')
      return
    }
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
      window.location.href = draft.base_url + '/oidc/trial' + (this._isMain ? '' : '/' + this._state.id)
    })
    this._trial.disabled = !draft.issuer || Boolean(this._state.problem)
    this._on = add('btn-primary', this._state.is_on ? t('Use these settings') : this._isMain ? t('Switch login on') : t('Switch server on'), () => this._switchOn())
    this._on.disabled = isInUse || !(trial && (this._isMain ? trial.is_admin : trial.username))
    const actions = make('div', 'dialog-actions settings-actions')
    if (!this._isMain && this._state.id !== 'new')
      actions.append(add('btn-danger login-remove', t('Remove'), () => this._remove()))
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
      const hint = HINTS.find(([part]) => trial.error.includes(part))
      this._message(true, ...hint ? [hint[1]] : [], t('The trial login failed: {error}', { error: trial.error }))
      return
    }
    const lines = [
      t('Trial login worked: {name}', { name: trial.name ? trial.name + ' (' + trial.username + ')' : trial.username }),
      t('Groups') + ': ' + (trial.groups.join(', ') || t('none')),
    ]
    if (!trial.groups.length)
      lines.push(t('The school server sent these fields: {fields}', { fields: trial.claims.join(', ') }))
    if (!this._isMain) {
      lines.push(t('Now you can switch this server on.'))
      this._message(false, ...lines)
      return
    }
    lines.push(trial.is_admin
      ? t('You would be an administrator. Now you can switch the login on.')
      : t('You would not be an administrator. Enter your user name “{name}” above, otherwise you lock yourself out.', { name: trial.username }))
    this._message(!trial.is_admin, ...lines)
  }

  async _saveDraft() {
    this._save.disabled = true
    try {
      const answer = await this.app.api.saveLoginSettings({
        admin_groups: splitNames(this._groups.value),
        admin_users: splitNames(this._users.value),
        base_url: this._baseUrl.value,
        client_id: this._clientId.value,
        client_secret: this._secret.value,
        groups_claim: this._claim.value,
        issuer: this._issuer.value,
        label: this._label.value,
        scopes: this._scopes.value,
        server: this._state.id,
      })
      this._showAll(answer, answer.current)
      const state = this._state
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
    const { id, is_on: isOn } = this._state
    // eslint-disable-next-line no-alert
    if (!confirm(this._isMain && !isOn
      ? t('MATHINO starts again now, that takes a few seconds. Afterwards everybody has to log in.')
      : t('MATHINO starts again now, that takes a few seconds. Everybody stays logged in.')))
      return
    // eslint-disable-next-line no-alert
    const takeOver = this._isMain && !isOn && confirm(t('Take over the traffic lights and dates so far into the account “{name}”?', { name: this._state.trial.username }))
    if (this.app.dirty.size)
      await this.app.editor.saveCurrentFile()
    try {
      const { url } = await this.app.api.switchLoginOn(id, takeOver)
      this._on.disabled = true
      this._message(false, t('MATHINO starts again …'))
      await LoginSettings._waitForStart()
      window.location.href = url
    }
    catch (err) {
      this._message(true, err.message)
    }
  }

  async _remove() {
    const { id, is_on: isOn } = this._state
    // eslint-disable-next-line no-alert
    if (!confirm(t('Remove “{name}”?', { name: LoginSettings._nameOf(this._state) })
      + (isOn ? '\n\n' + t('Its users cannot log in any more. Their traffic lights are kept. MATHINO starts again.') : '')))
      return
    try {
      const answer = await this.app.api.removeLoginServer(id)
      if (answer.restarts) {
        this._message(false, t('MATHINO starts again …'))
        await LoginSettings._waitForStart()
      }
      this._showAll(answer, MAIN)
    }
    catch (err) {
      this._message(true, PROBLEMS[err.message] || err.message)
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
