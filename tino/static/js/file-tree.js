import {
  DEBOUNCE_MS,
  FILE_ICON,
  FOLDER_ICON,
  INDEX_NOT_FOUND,
  SINGLE_ITEM,
  TOGGLE_ICON,
  escapeHtml,
} from './constants.js'
import {
  loadCollapsedPaths,
  loadExpandedBuckets,
  pruneCollapsedPaths,
  saveCollapsedPaths,
  saveExpandedBuckets,
} from './tree-state.js'
import { BucketPicker } from './bucket-picker.js'
import { BinaryPreview } from './editor-binary.js'
import { BucketSort } from './bucket-sort.js'
import { BucketVisibility } from './bucket-visibility.js'
import { FileMenu } from './file-menu.js'
import { ReleaseDialog, timeText } from './release-dialog.js'
import { IMAGE_DIR } from './image-manager.js'
import { TreeActions } from './tree-actions.js'
import { TreeBuilder } from './tree-builder.js'
import { TrashDialog } from './trash-dialog.js'
import { TreeDrag } from './tree-drag.js'
import { TreeSelection } from './tree-selection.js'
import { TreeNewMenu } from './tree-new-menu.js'
import { filterNodes } from './tree-filter.js'
import { bindLongPress } from './long-press.js'
import { make } from './dom.js'
import { MATERIAL_DIR, isMaterial, isPdf, isSimulation, simulationName } from './simulation.js'
import { CONTENT, SOLUTION, TASK, canHaveKind, kindOf, pathForKind, shownName, taskPathOf } from './task-kind.js'
import { taskPaths } from './task-parser.js'
import { t } from './i18n.js'

/** `detail` of the second click of a double click. */

const DOUBLE_CLICK = 2

/** Longest time to wait for the release of a solution before looking again. */

const LONGEST_WAIT_MS = 6 * 60 * 60 * 1000
const SECOND_MS = 1000

/** Folders with their own kind of files, in the order in which they are shown. */

const OWN_FOLDERS = [IMAGE_DIR, MATERIAL_DIR]
const isInOwnFolder = path => OWN_FOLDERS.includes(path.split('/')[0])

/**
 * Manages the file explorer tree and bucket loading.
 *
 * Every accessible bucket is a collapsible root node. One of them is the
 * *active* bucket: tabs and the toolbar always refer to it. Working
 * on a file of another bucket makes that bucket the active one first.
 */

export class FileTree {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this.actions = new TreeActions(app)
    this.bucketPicker = new BucketPicker(app)
    this.drag = new TreeDrag(app)
    this.newMenu = new TreeNewMenu(app)
    this.fileMenu = new FileMenu()
    this.releaseDialog = new ReleaseDialog()
    this.selection = new TreeSelection(app)
    this.trashDialog = new TrashDialog(app)
    this.visibility = new BucketVisibility(app)
    this._buckets = []

    /** Loaded trees by bucket slug: `{ collapsed, filePaths, nodes, releases, trashed }`. */

    this._trees = new Map()
    this._expanded = loadExpandedBuckets()

    /** Tasks whose solution is shown below them, as `bucket/path`. */

    this._openSolutions = new Set()

    /** Buckets that were open before all were closed. */

    this._folded = []
    this._openSeq = 0
  }

  /** File paths of the active bucket. */

  get filePaths() {
    const tree = this._trees.get(this.app.bucket)
    return tree ? tree.filePaths : new Set()
  }

  /** File paths of any loaded bucket. */

  filesOf(slug) {
    const tree = this._trees.get(slug)
    return tree ? tree.filePaths : new Set()
  }

  /** File paths of a loaded bucket in the order of the tree. */

  orderedFiles(slug) {
    const tree = this._trees.get(slug)
    const flatten = nodes => nodes.flatMap(
      node => node.type === 'directory' ? flatten(node.children) : [node.path],
    )
    return tree ? flatten(tree.nodes).filter(path => tree.filePaths.has(path)) : []
  }

  /** Names in a folder as they are shown; solutions follow their tasks and don't count. */

  namesIn(slug, folder) {
    const tree = this._trees.get(slug)
    const nodes = folder ? FileTree._find(tree.nodes, folder).children : tree.nodes
    return nodes.filter(node => !TreeBuilder.isAttached(node, nodes)).map(({ name }) => name)
  }

  /** Fetch all buckets and auto-select if only one. */

  async loadBuckets() {
    [this._buckets] = await Promise.all([this.app.api.listBuckets(), this.app.classes.load()])
    this._forgetMissingBuckets()
    this._renderTree()

    if (this._buckets.length === SINGLE_ITEM && !this.app.bucket) {
      const [only] = this._buckets
      await this.app.selectBucket(only.slug, only.role)
    }
    await this._loadMissingTrees([...this._expanded])
  }

  _forgetMissingBuckets() {
    const slugs = new Set(this._buckets.map(bkt => bkt.slug))
    for (const slug of [...this._trees.keys()])
      if (!slugs.has(slug))
        this._trees.delete(slug)
    this._expanded = new Set([...this._expanded].filter(slug => slugs.has(slug)))
  }

  /** Re-render after the active bucket was closed. */

  clear() {
    this._renderTree()
  }

  /** Re-render after the progress of a task changed. */

  refreshDots() {
    this._renderTree()
  }

  /** The topics changed: find out again which file has which. */

  async reloadTopics() {
    this._renderTree()
    await Promise.all([...this._trees].map(
      ([slug, { filePaths }]) => this.app.topics.load(slug, filePaths),
    ))
  }

  /** Load the files and the progress of some buckets, unless that was done before. */

  ensure(slugs) {
    return this._loadMissingTrees(slugs)
  }

  /** All buckets with their files, those not opened so far are loaded first. */

  async allBuckets() {
    await this._loadMissingTrees(this._buckets.map(({ slug }) => slug))
    return this._buckets.filter(({ slug }) => this._trees.has(slug))
  }

  /** Entries or tags changed in all buckets. */

  async reloadProgress() {
    await Promise.all([...this._trees.keys()].map(async slug => {
      await this.app.progress.load(slug)
      this.app.overview.refresh(slug)
    }))
    this._renderTree()
  }

  /** Slugs of all buckets in the order of the list. */

  get slugs() {
    return this._shownBuckets.map(({ slug }) => slug)
  }

  /** Buckets of the chosen class, or all of them. */

  get _shownBuckets() {
    return this._buckets.filter(({ slug }) => this.app.classes.has(slug))
  }

  bucketOf(slug) {
    return this._buckets.find(item => item.slug === slug) || null
  }

  /** Buckets whose source the user may read. */

  readableBuckets() {
    return this._buckets.filter(({ role, slug }) => role !== 'reader' && this._trees.has(slug))
  }

  taskPaths(slug) {
    return taskPaths(this.orderedFiles(slug))
  }

  /** Role of the user in a bucket, or null if unknown. */

  roleOf(slug) {
    const bkt = this._buckets.find(item => item.slug === slug)
    return bkt ? bkt.role : null
  }

  /** Whether the user may change files in a bucket. */

  canEdit(slug) {
    return this.roleOf(slug) === 'editor'
  }

  /** Whether the user may read source files in at least one bucket. */

  canReadAnySource() {
    return this._buckets.some(bkt => bkt.role !== 'reader')
  }

  /** Expand a bucket node (its files are loaded by the caller). */

  expandBucket(slug) {
    this._expanded.add(slug)
    saveExpandedBuckets(this._expanded)
  }

  /** Open the bucket picker dialog. */

  openBucketPicker() {
    this.bucketPicker.open()
  }

  /** Bind bucket picker events. */

  bindBucketPicker() {
    this.bucketPicker.bind()
  }

  /** Reload the active bucket's files and render the tree. */

  async loadFiles() {
    const slug = this.app.bucket
    if (!slug)
      return
    await this._loadTree(slug)
    this._renderTree()
  }

  /** Load another bucket's files without making it the active bucket. */

  async _loadTree(slug) {
    const [files, trash] = await Promise.all([
      this.app.api.listFiles(slug), this.canEdit(slug) && this.app.api.trash(slug).catch(() => null), this.app.progress.load(slug),
    ])
    this._storeTree(slug, files, trash ? trash.items.length : 0)
  }

  /** Reload the files of several buckets after a move between them. */

  async reloadBuckets(slugs) {
    await Promise.all(slugs.map(async slug => {
      if (slug === this.app.bucket)
        await this.loadFiles()
      else
        await this._loadTree(slug)
    }))
    this._renderTree()
  }

  async _loadMissingTrees(slugs) {
    const missing = slugs.filter(slug => !this._trees.has(slug))
    if (!missing.length)
      return
    await Promise.allSettled(missing.map(slug => this._loadTree(slug)))
    this._renderTree()
  }

  _storeTree(slug, files, trashed) {
    const nodes = TreeBuilder.build(files)
    if (slug === this.app.simulations.slug)
      this.app.simulations.load()
    const collapsed = pruneCollapsedPaths(nodes, loadCollapsedPaths(slug))
    const before = this._trees.get(slug)

    // Images and material are closed at every start and stay as they are from then on.
    OWN_FOLDERS.forEach(folder => {
      if (!before || before.collapsed.has(folder))
        collapsed.add(folder)
      else
        collapsed.delete(folder)
    })
    this._trees.set(slug, {
      collapsed,
      filePaths: new Set(files.map(fl => fl.path)),
      nodes,
      releases: FileTree._releasesOf(files),
      trashed,
    })
    this.selection.prune(slug)
    this._watchReleases()
    this.app.preview.prune(slug, this.filesOf(slug))
    this.app.gallery.refresh(slug)
    this.app.overview.refresh(slug)
    this.app.topics.load(slug, files.map(file => file.path))
  }

  // ── Locked solutions ──

  /** Times by path; a task tells about its solution, even if that is not there yet. */

  static _releasesOf(files) {
    const releases = new Map()
    files.forEach(({ path, release, solution_release: solutionRelease }) => {
      if (solutionRelease)
        releases.set(pathForKind(path, SOLUTION), new Date(solutionRelease))
      if (release)
        releases.set(path, new Date(release))
    })
    return releases
  }

  /** From when on students may see a file, or null if they may already. */

  releaseOf(slug, path) {
    const tree = this._trees.get(slug)
    const time = tree && tree.releases.get(path)
    return time > new Date() ? time : null
  }

  /** The same for the user: teachers can open everything. */

  lockedUntil(slug, path) {
    return this.roleOf(slug) === 'reader' ? this.releaseOf(slug, path) : null
  }

  /** Load the files again as soon as a solution is open. */

  _watchReleases() {
    clearTimeout(this._releaseTimer)
    const times = [...this._trees].flatMap(([slug, { releases }]) => [...releases.values()].map(time => ({ slug, time })))
      .sort((one, other) => one.time - other.time)
    if (!times.length)
      return
    const [{ slug, time }] = times
    const wait = time - Date.now() + SECOND_MS
    this._releaseTimer = setTimeout(
      () => wait > LONGEST_WAIT_MS ? this._watchReleases() : this.reloadBuckets([slug]),
      Math.max(SECOND_MS, Math.min(wait, LONGEST_WAIT_MS)),
    )
  }

  _tellLocked(until) {
    this.app.toast.info(t('Locked until {time}', { time: timeText(until) }))
  }

  /** Ask from when on students may see the solution of a task, or this file. */

  _editRelease(slug, path) {
    this.releaseDialog.open(shownName(path.split('/').pop()), this.releaseOf(slug, path), async time => {
      await this.app.api.releaseFile(slug, path, time)
      await this.reloadBuckets([slug])
      if (isPdf(path))
        this.app.toast.success(time
          ? t('Students can see the file from {time} on.', { time: timeText(time) }) : t('Students can see the file now.'))
      else
        this.app.toast.success(time
          ? t('Students can open the solution from {time} on.', { time: timeText(time) }) : t('Students can open the solution now.'))
    })
  }

  /** A clock tells teachers that students cannot open a solution yet, or null. */

  _releaseBadge(slug, path) {
    const until = this._canEditCached && this.releaseOf(slug, kindOf(path) === TASK ? pathForKind(path, SOLUTION) : path)
    if (!until)
      return null
    const badge = make('span', 'material-symbols-outlined release-badge', 'lock_clock')
    badge.title = t('Locked for students until {time}', { time: timeText(until) })
    return badge
  }

  /** Expand the active bucket and all parents of a file, then scroll to it. */

  reveal(filePath) {
    if (!filePath)
      return
    const slug = this.app.bucket
    const wasHidden = !this._expanded.has(slug)
    if (wasHidden)
      this.expandBucket(slug)
    if ([this._expandParents(slug, filePath), this._showSolution(slug, filePath), wasHidden].some(Boolean))
      this._renderTree()
    setTimeout(() => {
      const el = this._bucketElement(slug, `[data-file="${CSS.escape(filePath)}"]`)
      if (el)
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }, 0)
  }

  /** Solutions are hidden until somebody wants to see them. */

  _isHiddenSolution(slug, path) {
    const task = taskPathOf(path)
    return kindOf(path) === SOLUTION && this.filesOf(slug).has(task)
      && (!this._openSolutions.has(slug + '/' + task) || Boolean(this.lockedUntil(slug, path)))
  }

  /** Show a solution in the list; tells whether it was hidden. */

  _showSolution(slug, path) {
    const wasHidden = this._isHiddenSolution(slug, path)
    if (wasHidden)
      this._openSolutions.add(slug + '/' + taskPathOf(path))
    return wasHidden
  }

  _toggleSolution(slug, task) {
    const until = this.lockedUntil(slug, pathForKind(task, SOLUTION))
    if (until) {
      this._tellLocked(until)
      return
    }
    const id = slug + '/' + task
    if (!this._openSolutions.delete(id))
      this._openSolutions.add(id)
    this._renderTree()
    this._bucketElement(slug, `[data-file="${CSS.escape(task)}"] .solution-toggle`)?.focus()
  }

  /** The box behind a task that has a solution. */

  _solutionToggle(slug, task) {
    if (this._isFiltered || kindOf(task) !== TASK || !this.filesOf(slug).has(pathForKind(task, SOLUTION)))
      return null
    const until = this.lockedUntil(slug, pathForKind(task, SOLUTION))
    const isOpen = !until && this._openSolutions.has(slug + '/' + task)
    const button = make('button', 'solution-toggle')
    button.title = isOpen ? t('Hide the solution') : t('Show the solution')
    if (until)
      button.title = t('Solution locked until {time}', { time: timeText(until) })
    button.setAttribute('aria-label', button.title)
    button.setAttribute('aria-expanded', String(isOpen))
    button.append(make('span', 'material-symbols-outlined', (until && 'lock') || (isOpen ? 'remove' : 'add')))
    return button
  }

  _expandParents(slug, filePath) {
    const tree = this._trees.get(slug)
    if (!tree)
      return false
    const parts = filePath.split('/').slice(0, INDEX_NOT_FOUND)
    let changed = false
    parts.forEach((_part, ix) => {
      if (tree.collapsed.delete(parts.slice(0, ix + SINGLE_ITEM).join('/')))
        changed = true
    })
    if (changed)
      saveCollapsedPaths(slug, tree.collapsed)
    return changed
  }

  _bucketElement(slug, selector) {
    return this.app.els.fileTree
      .querySelector(`[data-bucket="${CSS.escape(slug)}"] ${selector}`)
  }

  /** Point out some tasks in the list, wherever they are; null for none any more. */

  async pointOut(slug, paths) {
    this._asked = slug ? { paths: new Set(paths), slug } : null
    if (!slug) {
      this.highlight()
      return
    }
    this.expandBucket(slug)
    await this._loadMissingTrees([slug])
    const tree = this._trees.get(slug)
    if (tree)
      [...tree.collapsed].filter(folder => paths.some(path => path.startsWith(folder + '/')))
        .forEach(folder => tree.collapsed.delete(folder))
    this.app.els.fileSearch.value = ''
    if (document.querySelector('.workspace.explorer-collapsed'))
      document.getElementById('btn-explorer-toggle').click()
    this._renderTree()
    this.app.els.fileTree.querySelector('.file-item.asked')?.scrollIntoView({ block: 'center' })
  }

  /** Mark the files shown in the preview windows. */

  highlight() {
    this.app.packages.list.highlight()
    this.app.els.fileTree.querySelectorAll('.file-item')
      .forEach(el => this._mark(el, el.closest('.bucket-root').dataset.bucket))
  }

  _mark(item, slug) {
    this.selection.mark(item, slug)
    const mark = this.app.preview.markOf(slug, item.dataset.file)
    item.classList.toggle('active', mark === 'active')
    item.classList.toggle('active-other', mark === 'other')
    item.classList.toggle('asked', Boolean(this._asked) && this._asked.slug === slug && this._asked.paths.has(item.dataset.file))
  }

  /** Re-render all buckets, applying the current search filter. */

  _renderTree() {
    const query = this.app.els.fileSearch.value
      .trim().toLowerCase()
    const tree = this.app.els.fileTree
    const scroll = tree.scrollTop
    tree.innerHTML = ''
    this._marked = new Set(this.app.shownBuckets)
    this.app.renderBucketLabel()
    this._shownBuckets.forEach(bkt => this._renderBucket(tree, bkt, query))
    if (this._buckets.length && !this._shownBuckets.length)
      tree.append(make('li', 'bucket-empty', t('This class has no bucket yet. The eye beside a bucket gives it to a class.')))
    this._renderFoldButton()
    tree.scrollTop = scroll
  }

  _renderBucket(parent, bkt, query) {
    const tree = this._trees.get(bkt.slug)
    const nodes = tree
      ? filterNodes(FileTree._withOwnFolders(this._visibleNodes(bkt.slug, tree.nodes), this._offeredFolders(bkt.slug)), query) : []
    if (query && !nodes.length)
      return

    /* Context for the node renderers below. */

    this._canEditCached = this.canEdit(bkt.slug)
    this._renderSlug = bkt.slug
    this._isFiltered = Boolean(query)
    const li = this._bucketNode(bkt, query)
    const list = li.querySelector('.bucket-children')
    this._renderNodes(list, nodes, query || !tree ? new Set() : tree.collapsed)
    if (tree && !tree.filePaths.size)
      list.insertAdjacentHTML('beforeend', `<li class="bucket-empty">${t('No files yet')}</li>`)
    if (tree && this._canEditCached && !query)
      list.append(FileTree._trashRow(tree.trashed))
    parent.appendChild(li)
  }

  /** Files can be dropped on the trash, too, so it is always there. */

  static _trashRow(count) {
    const row = make('li', 'trash-item')
    const button = make('button', 'trash-button')
    button.title = t('Show what was deleted in this bucket')
    button.append(make('span', 'material-symbols-outlined', 'delete'), make('span', '', t('Trash')), make('span', 'image-count', String(count)))
    row.append(button)
    return row
  }

  /** Students open material from their tasks, so they don't see the folder. */

  _visibleNodes(slug, nodes) {
    return this.roleOf(slug) === 'reader' ? nodes.filter(({ path }) => path !== MATERIAL_DIR) : nodes
  }

  /** Folders that are shown before they exist, so that files can be dropped on them. */

  _offeredFolders(slug) {
    if (!this.canEdit(slug))
      return []
    return slug === this.app.simulations.slug ? [IMAGE_DIR] : OWN_FOLDERS
  }

  /** Put the folders for images and material first. */

  static _withOwnFolders(nodes, offered) {
    const isOwn = node => OWN_FOLDERS.includes(node.path) && node.type === 'directory'
    const folders = OWN_FOLDERS.map(path => nodes.find(node => isOwn(node) && node.path === path)
      || (offered.includes(path) && { children: [], name: path, path, type: 'directory' })).filter(Boolean)
    return [...folders, ...nodes.filter(node => !isOwn(node))]
  }

  _bucketNode(bkt, query) {
    const li = document.createElement('li')
    li.className = 'bucket-root'
    li.dataset.bucket = bkt.slug
    li.classList.toggle('active-bucket', this._marked.has(bkt.slug))
    const open = Boolean(query) || this._expanded.has(bkt.slug)
    li.classList.toggle('collapsed', !open)
    li.innerHTML =
      `<div class="bucket-header" role="button" tabindex="0" aria-expanded="${open}" ` +
      `title="${t('Double-click to show this bucket, Ctrl+click or a long press to choose several for the overview')}">` +
      `${this.app.isAdmin && !query ? BucketSort.gripHtml() : ''}` +
      `${TOGGLE_ICON}<span class="material-symbols-outlined bucket-icon">database</span>` +
      `<span class="bucket-name">${escapeHtml(bkt.name || bkt.slug)}</span>` +
      `${this._canEditCached ? FileTree._bucketActionsHtml(this.app.isAdmin) : ''}</div>` +
      '<ul class="bucket-children"></ul>'
    return li
  }

  static _bucketActionsHtml(isAdmin) {
    return '<div class="file-actions">' +
      `${isAdmin ? FileTree._btnHtml('bucket-visibility-btn', t('Who may see this bucket?'), 'visibility') : ''}` +
      `${FileTree._btnHtml('bucket-new-file', t('New file'), 'note_add')}` +
      `${FileTree._btnHtml('bucket-new-folder', t('New folder'), 'create_new_folder')}</div>`
  }

  _renderNodes(parent, nodes, collapsed) {
    nodes.forEach(node => {
      if (node.type === 'directory')
        this._renderFolder(parent, node, collapsed)
      else if (this._isFiltered || !this._isHiddenSolution(this._renderSlug, node.path))
        this._renderFile(parent, node)
    })
  }

  _renderFolder(parent, node, collapsed) {
    const li = document.createElement('li')
    li.className = 'folder-item'
    li.dataset.folder = node.path
    li.classList.toggle('image-folder', node.path === IMAGE_DIR)
    if (this._canEditCached && !OWN_FOLDERS.includes(node.path))
      li.draggable = true
    if (collapsed.has(node.path))
      li.classList.add('collapsed')
    this._buildFolderContent(li, node, collapsed)
    this._addGrip(li, li.querySelector('.folder-header'), node)
    parent.appendChild(li)
  }

  _buildFolderContent(li, node, collapsed) {
    if (node.path === IMAGE_DIR)
      li.innerHTML = FileTree._imageFolderHtml(this.filesOf(this._renderSlug))
    else if (node.path === MATERIAL_DIR)
      li.innerHTML = FileTree._materialFolderHtml(this.filesOf(this._renderSlug))
    else
      li.innerHTML = this._folderHtml(node)
    const childList = document.createElement('ul')
    childList.className = 'folder-children'
    this._renderNodes(childList, node.children, collapsed)
    li.appendChild(childList)
  }

  static _imageFolderHtml(filePaths) {
    const count = [...filePaths].filter(
      path => path.startsWith(`${IMAGE_DIR}/`) && BinaryPreview.isImage(path),
    ).length
    return `<div class="folder-header" title="${t('Show all images')}">${TOGGLE_ICON}` +
      '<span class="material-symbols-outlined folder-icon">photo_library</span>' +
      `<span>${t('Images')}</span><span class="image-count">${count}</span></div>`
  }

  static _materialFolderHtml(filePaths) {
    const count = [...filePaths].filter(
      path => path.startsWith(`${MATERIAL_DIR}/`) && isMaterial(path),
    ).length
    return `<div class="folder-header" title="${t('Simulations and PDF files, to link them in tasks. Students do not see this folder.')}">${TOGGLE_ICON}` +
      '<span class="material-symbols-outlined folder-icon">attach_file</span>' +
      `<span>${t('Material')}</span><span class="image-count">${count}</span></div>`
  }

  _folderHtml(node) {
    const actions = this._canEditCached ? FileTree._folderActionsHtml() : ''
    return `<div class="folder-header">${TOGGLE_ICON}` +
      `${FOLDER_ICON}<span>${escapeHtml(node.name)}</span>` +
      `${actions}</div>`
  }

  static _folderActionsHtml() {
    return '<div class="file-actions">' +
      `${FileTree._btnHtml('folder-new-file', t('New file'), 'note_add')}` +
      `${FileTree._btnHtml('folder-new-folder', t('New folder'), 'create_new_folder')}` +
      `${FileTree._btnHtml('folder-rename', t('Rename'), 'edit')}` +
      `${FileTree._btnHtml('folder-delete', t('Delete'), 'delete')}</div>`
  }

  _renderFile(parent, node) {
    const li = document.createElement('li')
    li.className = 'file-item'
    li.dataset.file = node.path
    if (this._canEditCached)
      li.draggable = true
    li.innerHTML = this._fileItemHtml(node)
    this.app.topics.mark(li, this._renderSlug, node.path)
    const dot = [CONTENT, TASK].includes(kindOf(node.path)) && this.app.progress.dot(this._renderSlug, node.path)
    if (dot)
      li.querySelector('.file-icon').nextElementSibling.after(dot)
    const wish = this.app.wishes.badge(this._renderSlug, node.path)
    if (wish)
      li.querySelector('.file-icon').nextElementSibling.after(wish)
    const badge = this._releaseBadge(this._renderSlug, node.path)
    if (badge)
      li.querySelector('.file-icon').nextElementSibling.after(badge)
    const toggle = this._solutionToggle(this._renderSlug, node.path)
    if (toggle)
      li.querySelector('.file-icon').nextElementSibling.after(toggle)
    this._mark(li, this._renderSlug)
    this._addGrip(li, li, node)
    parent.appendChild(li)
  }

  _fileItemHtml(node) {
    const symbol = (BinaryPreview.isImage(node.path) && 'image')
      || (isSimulation(node.path) && 'tune') || (isPdf(node.path) && 'picture_as_pdf') || 'description'
    const icon = FILE_ICON.replace('description', symbol)
    const name = isSimulation(node.path) ? simulationName(node.name) : shownName(node.name)
    const actions = this._canEditCached ? FileTree._fileActionsHtml((canHaveKind(node.path) && t('Edit: name and kind')) || (isPdf(node.path) && t('Edit: name, type and lock')) || t('Rename')) : ''
    return `${icon}<span title="${escapeHtml(node.name)}">${escapeHtml(name)}</span>${actions}`
  }

  static _btnHtml(cls, title, icon) {
    return `<button class="icon-btn ${cls}" title="${title}">` +
      `<span class="material-symbols-outlined">${icon}</span></button>`
  }

  static _fileActionsHtml(editText) {
    return '<div class="file-actions">' +
      `${FileTree._btnHtml('file-rename', editText, 'edit')}` +
      `${FileTree._btnHtml('file-delete', t('Delete'), 'delete')}</div>`
  }

  /** Bind the file search input to re-render on typing. */

  bindSearch() {
    let timeout = null
    this.app.els.fileSearch.addEventListener('input', () => {
      clearTimeout(timeout)
      timeout = setTimeout(() => this._applyFilter(), DEBOUNCE_MS)
    })
  }

  /** Filtering covers every bucket, so load the ones never expanded so far. */

  async _applyFilter() {
    this._renderTree()
    if (this.app.els.fileSearch.value.trim())
      await this._loadMissingTrees(this._buckets.map(bkt => bkt.slug))
  }

  /** Bind the "New" menu in the explorer header (file / folder / template). */

  bindNewMenu() {
    this.newMenu.bind()
  }

  /** Move a bucket before another one, or to the end, for everybody. */

  async _moveBucket(slug, before) {
    if (slug === before)
      return
    const old = this._buckets
    const buckets = old.filter(bkt => bkt.slug !== slug)
    const at = before === null ? buckets.length : buckets.findIndex(bkt => bkt.slug === before)
    buckets.splice(at, 0, this.bucketOf(slug))
    if (buckets.every((bkt, ix) => bkt === old[ix]))
      return
    this._buckets = buckets
    this._renderTree()
    this._bucketElement(slug, '.bucket-grip')?.focus({ preventScroll: true })
    try {
      await this.app.api.orderBuckets(buckets.map(bkt => bkt.slug))
    }
    catch (err) {
      this._buckets = old
      this._renderTree()
      this.app.toast.error(t('Could not save the order: {error}', { error: err.message }))
    }
  }

  /** Move a file or folder before another one in its folder, or to the end, for everybody. */

  async _moveNode(slug, path, before) {
    if (path === before)
      return
    const tree = this._trees.get(slug)
    const folder = path.split('/').slice(0, -1).join('/')
    const nodes = folder ? FileTree._find(tree.nodes, folder).children : tree.nodes
    const old = [...nodes]
    const moved = old.find(node => node.path === path)
    const rest = old.filter(node => node !== moved && !TreeBuilder.isAttached(node, old))
    rest.splice(before === null ? rest.length : rest.findIndex(node => node.path === before), 0, moved)
    const sorted = TreeBuilder.withSolutions([...rest, ...old.filter(node => TreeBuilder.isAttached(node, old))])
    if (sorted.every((node, ix) => node === old[ix]))
      return
    nodes.splice(0, nodes.length, ...sorted)
    this._renderTree()
    this._bucketElement(slug, `[data-sort="${CSS.escape(path)}"] .tree-grip`)?.focus({ preventScroll: true })
    try {
      await this.app.api.orderFiles(slug, folder, rest.map(({ name }) => name))
      this.app.overview.refresh(slug)
    }
    catch (err) {
      nodes.splice(0, nodes.length, ...old)
      this._renderTree()
      this.app.toast.error(t('Could not save the order: {error}', { error: err.message }))
    }
  }

  static _find(nodes, path) {
    const node = nodes.find(item => path === item.path || path.startsWith(item.path + '/'))
    return node.path === path ? node : FileTree._find(node.children, path)
  }

  /** Six dots in front of everything that can be sorted. */

  _addGrip(li, target, node) {
    if (!this._canEditCached || this._isFiltered || isInOwnFolder(node.path)
      || (kindOf(node.path) === SOLUTION && this.filesOf(this._renderSlug).has(taskPathOf(node.path))))
      return
    li.dataset.sort = node.path
    const grip = make('span', 'material-symbols-outlined tree-grip', 'drag_indicator')
    grip.title = t('Drag to change the order for everybody')
    grip.setAttribute('role', 'button')
    grip.tabIndex = 0
    target.prepend(grip)
  }

  /** Close all buckets, so that only their names stay, or open the same ones again. */

  async _foldAll() {
    if (this._expanded.size) {
      this._folded = [...this._expanded]
      this._expanded.clear()
    }
    else
      this._expanded = new Set(this._folded.length || !this.app.bucket ? this._folded : [this.app.bucket])
    saveExpandedBuckets(this._expanded)
    this._renderTree()
    await this._loadMissingTrees([...this._expanded])
  }

  _renderFoldButton() {
    const button = document.getElementById('btn-tree-fold')
    const canFold = this._expanded.size > 0
    button.title = canFold ? t('Close all buckets') : t('Open the buckets again')
    button.setAttribute('aria-label', button.title)
    button.disabled = !canFold && !this._folded.length && !this.app.bucket
    button.firstElementChild.textContent = canFold ? 'collapse_all' : 'expand_all'
  }

  /** Bind click events on the file tree. */

  bindTreeClicks() {
    document.getElementById('btn-tree-fold').addEventListener('click', () => this._foldAll())
    const tree = this.app.els.fileTree
    this.selection.bind()
    new BucketSort(tree, (slug, before) => this._moveBucket(slug, before)).bind()
    new BucketSort(tree, (path, before, row) => this._moveNode(row.closest('.bucket-root').dataset.bucket, path, before), {
      bodyOf: row => row.querySelector('.folder-header') || row,
      grip: '.tree-grip',
      handles: '.tree-grip',
      key: 'sort',
      mode: 'sorting-files',
      rows: '[data-sort]',
      siblings: row => [...row.parentElement.children].filter(({ dataset }) => 'sort' in dataset),
    }).bind()
    bindLongPress(tree, { ignore: '.file-actions, .bucket-grip, .bucket-grip ~ .bucket-icon', selector: '.bucket-header' },
      header => this.app.overview.toggleBucket(header.closest('.bucket-root').dataset.bucket))
    bindLongPress(tree, { ignore: '.file-actions, .tree-grip, .solution-toggle', selector: '.file-item' }, item => {
      const slug = item.closest('.bucket-root').dataset.bucket
      if (this.canEdit(slug))
        this.selection.toggle(slug, item.dataset.file)
    })
    tree.addEventListener('click', evt => {
      const root = evt.target.closest('.bucket-root')
      if (!root || evt.target.closest('.bucket-grip, .tree-grip'))
        return
      const slug = root.dataset.bucket
      const folder = evt.target.closest('.folder-header')
      if (evt.target.closest('.trash-button'))
        this.trashDialog.open(slug)
      else if (evt.target.closest('.bucket-header'))
        this._handleBucketClick(evt, slug)
      else if (folder)
        this._handleFolderClick(evt, folder, slug)
      else if (evt.target.closest('.solution-toggle'))
        this._toggleSolution(slug, evt.target.closest('.file-item').dataset.file)
      else
        this._handleFileClick(evt, slug)
    })
    tree.addEventListener('keydown', evt => {
      if (!['Enter', ' '].includes(evt.key) || !evt.target.matches('.bucket-header'))
        return
      evt.preventDefault()
      this._toggleBucket(evt.target.closest('.bucket-root').dataset.bucket)
    })
  }

  /**
   * Make a bucket the active one, then run an action in it. Skipped when the
   * user cancelled the switch or clicked something else in the meantime.
   */

  async runIn(slug, action) {
    this._openSeq += SINGLE_ITEM
    const seq = this._openSeq
    if (await this.app.activateBucket(slug) && seq === this._openSeq)
      await action()
  }

  /** Open a file of any bucket; see `openFile` of the editor for `isNew`. */

  openIn(slug, path, isNew = true) {
    return this.runIn(slug, () => this.app.editor.openFile(path, isNew))
  }

  _handleBucketClick(evt, slug) {
    if (evt.target.closest('.bucket-new-file'))
      this.runIn(slug, () => this.app.editor.createNewFile())
    else if (evt.target.closest('.bucket-new-folder'))
      this.runIn(slug, () => this.actions.createFolder())
    else if (evt.target.closest('.bucket-visibility-btn'))
      this.visibility.open(evt.target.closest('.bucket-visibility-btn'), this._buckets.find(item => item.slug === slug))
    else if (evt.ctrlKey || evt.metaKey)
      this.app.overview.toggleBucket(slug)
    else if (evt.detail === DOUBLE_CLICK)
      this._activateFromTree(slug)
    else if (this._isOverviewOf(slug))
      this._activateFromTree(slug)
    else
      this._toggleBucket(slug)
  }

  /** In the overview of one bucket a click on another one shows that instead. */

  _isOverviewOf(slug) {
    const { overview, viewPanes } = this.app
    return overview.isSingle && !viewPanes.hasFile && !this._marked.has(slug)
  }

  /**
   * Show a bucket. The first click of a double click already toggled it, so make
   * sure it ends up expanded.
   */

  async _activateFromTree(slug) {
    this._openSeq += SINGLE_ITEM
    this.expandBucket(slug)
    this._renderTree()
    await this.app.openBucket(slug)
  }

  /** Expand or collapse a bucket; expanding refreshes its file list. */

  async _toggleBucket(slug) {
    const expand = !this._expanded.has(slug)
    if (expand)
      this._expanded.add(slug)
    else
      this._expanded.delete(slug)
    saveExpandedBuckets(this._expanded)
    this._renderTree()
    const header = this._bucketElement(slug, '.bucket-header')
    if (header)
      header.focus({ preventScroll: true })
    if (expand && slug !== this.app.bucket) {
      await this._loadTree(slug)
      this._renderTree()
    }
  }

  _handleFolderClick(evt, folder, slug) {
    const folderItem = folder.closest('.folder-item')
    const folderPath = folderItem.dataset.folder
    if (evt.target.closest('.folder-new-file'))
      this.runIn(slug, () => this.actions.createFileInFolder(folderPath))
    else if (evt.target.closest('.folder-new-folder'))
      this.runIn(slug, () => this.actions.createFolder(`${folderPath}/`))
    else if (evt.target.closest('.folder-delete'))
      this.actions.trash(slug, [folderPath], true)
    else if (evt.target.closest('.folder-rename'))
      this.runIn(slug, () => this.actions.renameFolder(folderPath))
    else if (folderPath === IMAGE_DIR && !evt.target.closest('.folder-toggle'))
      this.app.gallery.open(slug)
    else
      this._toggleFolder(folderItem, folderPath, slug)
  }

  _toggleFolder(folderItem, folderPath, slug) {
    const { collapsed } = this._trees.get(slug)
    if (folderItem.classList.toggle('collapsed'))
      collapsed.add(folderPath)
    else
      collapsed.delete(folderPath)
    saveCollapsedPaths(slug, collapsed)
  }

  /** Bind drag-and-drop upload on the file explorer panel. */

  bindUploadDrop() {
    this.drag.bindUploadDrop()
  }

  /** Bind drag-and-drop events for moving files and folders in the tree. */

  bindTreeDrag() {
    this.drag.bindTreeDrag()
  }

  _handleFileClick(evt, slug) {
    const item = evt.target.closest('.file-item')
    if (!item)
      return
    const filePath = item.dataset.file
    const until = this.lockedUntil(slug, filePath)
    if (until)
      this._tellLocked(until)
    else if (evt.target.closest('.file-delete'))
      this.actions.trash(slug, this.selection.has(slug, filePath) ? this.selection.all : [filePath])
    else if (evt.target.closest('.file-rename'))
      this._editFile(evt.target.closest('.file-rename'), slug, filePath)
    else if (this.canEdit(slug) && (evt.ctrlKey || evt.metaKey))
      this.selection.toggle(slug, filePath)
    else if (this.canEdit(slug) && evt.shiftKey)
      this.selection.extend(slug, filePath)
    else {
      this.selection.startAt(slug, filePath)
      this.openIn(slug, filePath)
    }
  }

  /** Only Typst files have a kind; PDF files can be locked, everything else just renamed. */

  _editFile(button, slug, filePath) {
    const onRename = () => this.runIn(slug, () => this.actions.renameFile(filePath))
    if (isPdf(filePath)) {
      const until = this.releaseOf(slug, filePath)
      this.fileMenu.open(button, filePath, {
        onKind: null,
        onRelease: () => this._editRelease(slug, filePath),
        onRename,
        onSplit: () => this.app.pdfSplitter.open(slug, filePath),
        onTopic: topic => this._setTopic(slug, filePath, topic),
        releaseText: until ? t('Locked for students until {time}', { time: timeText(until) }) : t('Lock for students…'),
        topic: this.app.topics.of(slug, filePath),
        topics: kindOf(filePath) ? this.app.topics.forBucket(slug) : [],
      })
      return
    }
    if (!canHaveKind(filePath)) {
      onRename()
      return
    }
    const isTask = kindOf(filePath) === TASK
    const target = isTask ? pathForKind(filePath, SOLUTION) : filePath
    const until = this.releaseOf(slug, target)
    const hasRelease = until || isTask || kindOf(filePath) === SOLUTION
    this.fileMenu.open(button, filePath, {
      onKind: kind => this.runIn(slug, () => this.actions.setKind(filePath, kind)),
      onRelease: hasRelease ? () => this._editRelease(slug, target) : null,
      onRename,
      onTopic: topic => this._setTopic(slug, filePath, topic),
      releaseText: until ? t('Solution locked until {time}', { time: timeText(until) }) : t('Lock the solution…'),
      topic: this.app.topics.of(slug, filePath),
      topics: kindOf(filePath) === SOLUTION ? [] : this.app.topics.forBucket(slug),
    })
  }

  /** The server writes the topic into the file, which may be open here. */

  async _setTopic(slug, path, topic) {
    try {
      await this.app.api.setTopic(slug, path, topic)
      if (slug === this.app.bucket && path !== this.app.currentFile && !this.app.dirty.has(path))
        delete this.app.fileBuffers[path]
      await this.app.topics.reread(slug)
      this.app.overview.reread(slug)
    }
    catch (err) {
      this.app.toast.error(err.message)
    }
  }

}
