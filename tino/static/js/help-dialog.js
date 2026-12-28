import { RATINGS, colourRating, isLit } from './task-rating.js'
import { make } from './dom.js'
import { t } from './i18n.js'

/** What each rating says, from the best to the worst; null is a part without one. */

const MEANINGS = [
  { name: t('Green: mastered'), rating: 1, text: t('Solved correctly without any help.') },
  { name: t('Green and yellow'), rating: 1.5, text: t('Almost: only a small mistake or a quick look at the solution.') },
  { name: t('Yellow: some gaps'), rating: 2, text: t('Understood with the help of the solution.') },
  { name: t('Yellow and red'), rating: 2.5, text: t('Even with the solution only partly understood.') },
  { name: t('Red: difficult'), rating: 3, text: t('Still unclear, even with the solution. Ask about it!') },
  { name: t('Off: still open'), rating: null, text: t('Not worked on yet.') },
]

const STEPS = [
  t('Solve the part first, then compare with the solution. Only now choose the colour.'),
  t('Click on the traffic light of the part in the overview: every click goes one step on, from green to red and then off again.'),
  t('Repeat parts with yellow or red after some days and rate them again.'),
]

const light = rating => {
  const root = make('span', 'task-light')
  root.append(...RATINGS.map(({ value }) => {
    const lamp = make('span', 'task-lamp')
    lamp.classList.toggle('lit', isLit(value, rating))
    colourRating(lamp, value)
    return lamp
  }))
  return root
}

/** Explains what the colours of the traffic lights mean. */

export class HelpDialog {

  constructor() {
    this._overlay = make('div', 'dialog-overlay')
  }

  bind() {
    this._close = make('button', 'icon-btn')
    this._close.title = t('Close')
    this._close.append(make('span', 'material-symbols-outlined', 'close'))
    this._close.addEventListener('click', () => this.close())
    const header = make('div', 'dialog-header')
    header.append(make('span', '', t('What the colours mean')), this._close)
    const dialog = make('div', 'dialog help-dialog')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-label', t('What the colours mean'))
    dialog.append(header, HelpDialog._content())
    this._overlay.append(dialog)
    this._overlay.addEventListener('pointerdown', evt => {
      if (evt.target === this._overlay)
        this.close()
    })
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    document.body.append(this._overlay)
    document.getElementById('btn-help').addEventListener('click', () => this.open())
  }

  static _content() {
    const body = make('div', 'settings-body')
    const list = make('ul', 'help-ratings')
    list.append(...MEANINGS.map(({ name, rating, text }) => {
      const row = make('li', '')
      const words = make('span', '')
      words.append(make('strong', '', name), make('span', '', text))
      row.append(light(rating), words)
      return row
    }))
    const steps = make('ol', 'help-steps')
    steps.append(...STEPS.map(text => make('li', '', text)))
    body.append(
      list,
      make('h3', 'help-title', t('How to do it')), steps,
      make('p', 'settings-hint', t('This is no mark. Be honest with yourself, then you see in the statistics what is worth practising.')),
      make('p', 'settings-hint', t('In MATHINO only you see your ratings; whoever runs the server could look them up.')),
    )
    return body
  }

  open() {
    this._overlay.classList.add('visible')
    this._close.focus()
  }

  close() {
    this._overlay.classList.remove('visible')
  }

}
