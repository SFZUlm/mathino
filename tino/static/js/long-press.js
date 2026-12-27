/** Milliseconds a finger has to stay, and pixels it may move meanwhile. */

const DURATION = 500
const TOLERANCE = 10

/**
 * Run an action when a finger or pen stays on an element of a list, as touch
 * screens have no Ctrl key. A mouse is left alone. The click that would follow
 * when the finger is lifted is swallowed.
 *
 * @param {HTMLElement} root - List that holds the elements, now or later.
 * @param {object} options - `selector` of the elements, and what to `ignore` in them.
 * @param {function(HTMLElement)} action - Gets the element.
 */

export const bindLongPress = (root, { ignore, selector }, action) => {
  let timer = null
  let start = null
  let isDone = false
  const cancel = () => {
    clearTimeout(timer)
    timer = null
  }
  root.addEventListener('pointerdown', evt => {
    cancel()
    isDone = false
    const element = evt.target.closest(selector)
    if (evt.pointerType === 'mouse' || !evt.isPrimary || !element || evt.target.closest(ignore))
      return
    start = evt
    timer = setTimeout(() => {
      timer = null
      isDone = true
      action(element)
    }, DURATION)
  })
  window.addEventListener('pointermove', evt => {
    if (timer && Math.hypot(evt.clientX - start.clientX, evt.clientY - start.clientY) > TOLERANCE)
      cancel()
  })
  window.addEventListener('pointerup', cancel)
  window.addEventListener('pointercancel', cancel)
  root.addEventListener('scroll', cancel)
  root.addEventListener('click', evt => {
    if (!isDone)
      return
    isDone = false
    evt.preventDefault()
    evt.stopImmediatePropagation()
  }, true)

  /* Some tablets open a menu after the same time. */

  root.addEventListener('contextmenu', evt => {
    if (timer || isDone)
      evt.preventDefault()
  })
}
