/** Colours brighter than this get a dark text. */

const BRIGHT = 150
const WEIGHTS = [0.299, 0.587, 0.114]

/** Whether a colour `#rrggbb` needs a dark text on it. */

export const isBright = colour => WEIGHTS
  .map((weight, index) => weight * parseInt(colour.slice(1 + 2 * index, 3 + 2 * index), 16))
  .reduce((sum, value) => sum + value, 0) > BRIGHT
