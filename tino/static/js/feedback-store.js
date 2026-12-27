const KEY = 'mathino:feedback:'
const TOKEN_BYTES = 16
const HEX = 16

/**
 * What this browser knows about rounds of feedback: which ones the user has
 * seen, and the random token of what was sent. The server never learns to whom
 * a token belongs, so without it nothing can be replaced or withdrawn.
 */

export class FeedbackStore {

  constructor(username) {
    this._key = KEY + username
    try {
      this._rounds = JSON.parse(localStorage.getItem(this._key)) || {}
    }
    catch {
      this._rounds = {}
    }
  }

  _save() {
    localStorage.setItem(this._key, JSON.stringify(this._rounds))
  }

  hasSeen(id) {
    return id in this._rounds
  }

  isSent(id) {
    return Boolean(this._rounds[id]?.token)
  }

  /** Remember the open rounds as seen and forget those that are over. */

  see(ids) {
    this._rounds = Object.fromEntries(ids.map(id => [id, this._rounds[id] || {}]))
    this._save()
  }

  /** The token of a round; a new one is only kept after something was sent. */

  token(id) {
    return this._rounds[id]?.token || [...crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))]
      .map(value => value.toString(HEX).padStart(2, '0')).join('')
  }

  keep(id, token) {
    this._rounds[id] = { ...this._rounds[id], token }
    this._save()
  }

  forget(id) {
    this._rounds[id] = {}
    this._save()
  }

  /** Whether the note about a round was closed. */

  isHidden(id) {
    return Boolean(this._rounds[id]?.isHidden)
  }

  hide(id) {
    this._rounds[id] = { ...this._rounds[id], isHidden: true }
    this._save()
  }

}
