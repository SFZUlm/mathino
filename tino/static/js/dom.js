/** Create an element with a class and a text. */

export const make = (tag, className, text) => {
  const el = document.createElement(tag)
  if (className)
    el.className = className
  if (text)
    el.textContent = text
  return el
}

/** A box to tick with its text; the element is the label around both. */

export const makeTick = (text, checked) => {
  const label = make('label', 'settings-tick')
  const box = make('input')
  Object.assign(box, { checked, type: 'checkbox' })
  label.append(box, text)
  return { box, label }
}
