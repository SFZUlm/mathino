/** Smallest distance to the edge of the page. */

const MARGIN = 8

/** A small menu beside a button in the tree. */

export class Popup {

  /** @param {string} className - Class for the looks of this menu. */

  constructor(className) {
    this._menu = document.createElement('div')
    this._menu.className = 'tree-new-menu hidden ' + className
    this._menu.setAttribute('role', 'menu')
    document.body.append(this._menu)
    document.addEventListener('pointerdown', evt => {
      if (!this._menu.contains(evt.target))
        this.close()
    })
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape')
        this.close()
    })
    window.addEventListener('blur', () => this.close())
    document.getElementById('file-tree').addEventListener('scroll', () => this.close())
  }

  /** Put the contents in. */

  fill(...items) {
    this._menu.replaceChildren(...items)
  }

  /** Open the menu, after its contents were put in. */

  show(button) {
    this._menu.classList.remove('hidden')
    this._place(button.getBoundingClientRect())
    const first = this._menu.querySelector('button:enabled, input:enabled')
    if (first)
      first.focus()
  }

  close() {
    this._menu.classList.add('hidden')
  }

  /** Below the button, or above it if there is no space left. */

  _place(anchor) {
    const { height, width } = this._menu.getBoundingClientRect()
    const left = Math.min(anchor.left, window.innerWidth - width - MARGIN)
    const top = anchor.bottom + height + MARGIN > window.innerHeight
      ? anchor.top - height : anchor.bottom
    Object.assign(this._menu.style, { left: left + 'px', top: Math.max(MARGIN, top) + 'px' })
  }

}
