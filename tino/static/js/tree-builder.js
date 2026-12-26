import { INDEX_NOT_FOUND, SINGLE_ITEM } from './constants.js'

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
      const node = TreeBuilder._makeNode(file.path, file.type)
      TreeBuilder._insertAtPath(root, file.path, node)
    })
  }

  static _makeNode(filePath, type) {
    const parts = filePath.split('/')
    const last = parts.length - SINGLE_ITEM
    return {
      children: type === 'directory' ? [] : null,
      name: parts[last],
      path: filePath,
      type,
    }
  }

  static _insertAtPath(root, filePath, node) {
    const parts = filePath.split('/')
    if (parts.length === SINGLE_ITEM) {
      const existing = root.find(nd => nd.path === filePath)
      if (!existing)
        root.push(node)
      return
    }
    const parent = TreeBuilder._ensureParents(root, parts)
    const existing = parent.find(nd => nd.path === filePath)
    if (!existing)
      parent.push(node)
  }

  static _ensureParents(root, parts) {
    let current = root
    const depth = parts.length - SINGLE_ITEM
    for (let ix = 0; ix < depth; ix += SINGLE_ITEM) {
      const dirPath = parts.slice(0, ix + SINGLE_ITEM).join('/')
      let dir = current.find(nd => nd.path === dirPath)
      if (!dir) {
        dir = TreeBuilder._makeNode(dirPath, 'directory')
        current.push(dir)
      }
      current = dir.children
    }
    return current
  }

  static _sortNodes(nodes) {
    nodes.sort((nodeA, nodeB) => {
      if (nodeA.type !== nodeB.type)
        return nodeA.type === 'directory' ? INDEX_NOT_FOUND : SINGLE_ITEM
      return nodeA.name.localeCompare(nodeB.name)
    })
    nodes.forEach(node => {
      if (node.children)
        TreeBuilder._sortNodes(node.children)
    })
  }

}
