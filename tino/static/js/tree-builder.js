import { INDEX_NOT_FOUND, SINGLE_ITEM } from './constants.js'
import { SOLUTION, kindOf, taskPathOf } from './task-kind.js'

/** A place chosen by somebody comes before all others. */

const LAST = Infinity
const placeOf = ({ rank }) => rank ?? LAST

/**
 * Builds a nested tree structure from a flat file listing.
 * Pure data transformation — no DOM interaction.
 */

export class TreeBuilder {

  /**
   * Build a sorted tree from API file entries.
   * @param {Array<{path: string, type: string}>} files - Flat file listing.
   * @returns {Array} Sorted array of root-level tree nodes.
   */

  static build(files) {
    const root = []
    TreeBuilder._insertApiEntries(root, files)
    TreeBuilder._sortNodes(root)
    return root
  }

  static _insertApiEntries(root, files) {
    files.forEach(file => {
      const node = TreeBuilder._makeNode(file.path, file.type, file.ranks)
      TreeBuilder._insertAtPath(root, file.path, node, file.ranks)
    })
  }

  static _makeNode(filePath, type, ranks = []) {
    const parts = filePath.split('/')
    const last = parts.length - SINGLE_ITEM
    return {
      children: type === 'directory' ? [] : null,
      name: parts[last],
      path: filePath,
      rank: ranks[last],
      type,
    }
  }

  static _insertAtPath(root, filePath, node, ranks) {
    const parts = filePath.split('/')
    if (parts.length === SINGLE_ITEM) {
      const existing = root.find(nd => nd.path === filePath)
      if (!existing)
        root.push(node)
      return
    }
    const parent = TreeBuilder._ensureParents(root, parts, ranks)
    const existing = parent.find(nd => nd.path === filePath)
    if (!existing)
      parent.push(node)
  }

  static _ensureParents(root, parts, ranks) {
    let current = root
    const depth = parts.length - SINGLE_ITEM
    for (let ix = 0; ix < depth; ix += SINGLE_ITEM) {
      const dirPath = parts.slice(0, ix + SINGLE_ITEM).join('/')
      let dir = current.find(nd => nd.path === dirPath)
      if (!dir) {
        dir = TreeBuilder._makeNode(dirPath, 'directory', ranks)
        current.push(dir)
      }
      current = dir.children
    }
    return current
  }

  /** Whether a file is the solution of a task among some nodes. */

  static isAttached(node, nodes) {
    return kindOf(node.path) === SOLUTION && nodes.some(({ path }) => path === taskPathOf(node.path))
  }

  /** Put solutions right behind their tasks, wherever those are. */

  static withSolutions(nodes) {
    const attached = new Map()
    nodes.forEach(node => {
      if (kindOf(node.path) === SOLUTION)
        attached.set(taskPathOf(node.path), node)
    })
    const paths = new Set(nodes.map(({ path }) => path))
    return nodes.filter(node => kindOf(node.path) !== SOLUTION || !paths.has(taskPathOf(node.path)))
      .flatMap(node => attached.has(node.path) ? [node, attached.get(node.path)] : [node])
  }

  static _sortNodes(nodes) {
    nodes.sort((nodeA, nodeB) => {
      if (placeOf(nodeA) !== placeOf(nodeB))
        return placeOf(nodeA) - placeOf(nodeB)
      if (nodeA.type !== nodeB.type)
        return nodeA.type === 'directory' ? INDEX_NOT_FOUND : SINGLE_ITEM
      return nodeA.name.localeCompare(nodeB.name)
    })
    nodes.splice(0, nodes.length, ...TreeBuilder.withSolutions(nodes))
    nodes.forEach(node => {
      if (node.children)
        TreeBuilder._sortNodes(node.children)
    })
  }

}
