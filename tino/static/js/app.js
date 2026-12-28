import { readRoute, writeRoute } from './router.js'
import { ApiKeyManager } from './api-key-manager.js'
import { BucketEvents } from './bucket-events.js'
import { BucketOverview } from './bucket-overview.js'
import { Classes } from './classes.js'
import { Clippy } from './clippy.js'
import { CodeMirrorEditor } from './codemirror-editor.js'
import { EditorManager } from './editor-manager.js'
import { FileTree } from './file-tree.js'
import { FontManager } from './font-manager.js'
import { ImageGallery } from './image-gallery.js'
import { ImageManager } from './image-manager.js'
import { Packages } from './packages.js'
import { PanelResize } from './panel-resize.js'
import { Place } from './place.js'
import { PreviewManager } from './preview-manager.js'
import { SearchModal } from './search-modal.js'
import { SettingsDialog } from './settings-dialog.js'
import { SharedSimulations } from './simulation.js'
import { HelpDialog } from './help-dialog.js'
import { PdfShrinker } from './pdf-shrinker.js'
import { PdfSplitter } from './pdf-splitter.js'
import { WordImport } from './word-import.js'
import { StatisticsDialog } from './statistics-dialog.js'
import { TaskProgress } from './task-progress.js'
import { TaskTopics } from './task-topics.js'
import { TemplatePicker } from './template-picker.js'
import { TinoAPI } from './api.js'
import { Toast } from './toast.js'
import { ViewPanes } from './view-panes.js'
import { Wishes } from './wishes.js'
import { bindToolbar } from './app-bindings.js'
import { personal } from './personal-settings.js'
import { t } from './i18n.js'

/** So many buckets are named at the top, of more only the first. */

const NAMED_BUCKETS = 2

class TinoApp {

  constructor() {
    this.api = new TinoAPI()
    this.dirty = new Set()
    this._resetState()
    this._buildElementRefs()
    this._initManagers()
  }

  _resetState() {
    this.bucket = null
    this.bucketRole = null
    this.currentFile = null
    this.pinnedPreview = null
    this.isAdmin = false
    Object.assign(this, { openTabs: [], tabPositions: {} })
    this.fileBuffers = {}
    this.fileMtimes = {}
  }

  _buildElementRefs() {
    this.els = {
      binaryPreview: document.getElementById('binary-preview'),
      bucketBtn: document.getElementById('bucket-btn'),
      bucketDialogTitle: document.getElementById('bucket-dialog-title'),
      bucketFormDesc: document.getElementById('bucket-form-desc'),
      bucketFormName: document.getElementById('bucket-form-name'),
      bucketFormSlug: document.getElementById('bucket-form-slug'),
      bucketLabel: document.getElementById('bucket-label'),
      bucketPicker: document.getElementById('bucket-picker'),
      bucketPickerList: document.getElementById('bucket-picker-list'),
      cursorPos: document.getElementById('cursor-pos'),
      editor: new CodeMirrorEditor(document.getElementById('editor'), {
        onCursor: () => this.editor.input.updateCursorPos(),
        onSave: () => this.editor.saveCurrentFile(),
      }),
      fileSearch: document.getElementById('file-search'),
      fileTree: document.getElementById('file-tree'),
      logo: document.getElementById('logo'),
      statusBarModified: document.getElementById('status-bar-modified'),
      tabBar: document.getElementById('tab-bar'),
      userLabel: document.getElementById('user-label'),
    }
  }

  _initManagers() {
    this.toast = new Toast()
    this.bucketEvents = new BucketEvents(
      () => this._onFilesChanged(),
    )
    this.place = new Place(this)
    this.editor = new EditorManager(this)
    this.images = new ImageManager(this)
    this.gallery = new ImageGallery(this)
    this.overview = new BucketOverview(this)
    this.progress = new TaskProgress(this)
    this.topics = new TaskTopics(this)
    this.classes = new Classes(this)
    this.simulations = new SharedSimulations(this)
    this.fileTree = new FileTree(this)
    this.preview = new PreviewManager(this)
    this.viewPanes = new ViewPanes(this)
    this.panelResize = new PanelResize()
    this._initDialogs()
  }

  _initDialogs() {
    this.fontManager = new FontManager(this)
    this.apiKeyManager = new ApiKeyManager(this)
    this.templatePicker = new TemplatePicker(this)
    this.searchModal = new SearchModal(this)
    this.clippy = new Clippy(this)
    this.settingsDialog = new SettingsDialog(this)
    this.statistics = new StatisticsDialog(this)
    this.help = new HelpDialog()
    this.wordImport = new WordImport(this)
    this.pdfShrinker = new PdfShrinker(this)
    this.pdfSplitter = new PdfSplitter(this)
    this.packages = new Packages(this)
    this.wishes = new Wishes(this)
  }

  /** Initialize the app: bind events and load buckets. */

  async init() {
    const route = readRoute()
    personal.bind()
    this._bindAll()
    this._applyRoleVisibility()
    this.config = await this.api.config()
    this._setLogoVersionTooltip()
    await this._loadUser()
    await Promise.all([this.api.settings().then(settings => this.useSettings(settings)), this.place.load(), this.simulations.load()])
    this.statistics.watchFeedback()
    this.packages.watch()
    this.wishes.watch()
    this.settingsDialog.reopen()
    await this.fileTree.loadBuckets()
    this._applyRoleVisibility()
    this.preview.start()
    await this._applyRoute(route, true)
    await this._restoreWindows(route)
    await this.place.restore(Boolean(route.path))
  }

  /** Without a link to a bucket go on with the file of the active window. */

  async _restoreWindows(route) {
    const file = this.preview.activeOwnFile
    if (!route.slug && !this.bucket && file)
      await this.fileTree.openIn(file.slug, file.path)
  }

  /** Use other settings of the administrators at once. */

  async useSettings(settings) {
    if (this.settings)
      TinoApp._reloadColours()
    this.settings = settings
    await this.topics.set(settings.topics)
    if (this.overview.isOpen)
      await this.overview.open(this.bucket)
  }

  /** The colours are in a file of their own, which the login page uses, too. */

  static _reloadColours() {
    const version = '?' + Date.now()
    document.getElementById('theme-colours').href = 'api/theme.css' + version
    document.getElementById('icon').href = 'api/icon.svg' + version
  }

  /** Show the app version on hover over the header logo. */

  _setLogoVersionTooltip() {
    if (!this.config.version)
      return
    this.els.logo.title = 'MATHINO ' + this.config.version
  }

  _bindAll() {
    this.toast.bind()
    bindToolbar(this)
    this._bindWindowEvents()
    this.editor.bindEditor()
    this._bindFileTree()
    this.fontManager.bind()
    this.apiKeyManager.bind()
    this.templatePicker.bind()
    this.searchModal.bind()
    this.preview.bindZoom()
    this.images.bind()
    this.gallery.bind()
    this.overview.bind()
    this.settingsDialog.bind()
    this.packages.bind()
    this.statistics.bind()
    this.help.bind()
  }

  _bindFileTree() {
    this.fileTree.bindTreeClicks()
    this.fileTree.bindTreeDrag()
    this.fileTree.bindUploadDrop()
    this.fileTree.bindBucketPicker()
    this.fileTree.bindSearch()
    this.fileTree.bindNewMenu()
  }

  _bindWindowEvents() {
    this.clippy.bind()
    window.addEventListener('unhandledrejection', evt => {
      const msg = evt.reason && evt.reason.message
      if (msg)
        this.toast.error(msg)
    })
    window.addEventListener(
      'hashchange', () => this._applyRoute(readRoute(), false),
    )
    window.addEventListener('beforeunload', () => {
      this.editor.saveTabs()
    })
  }

  async _loadUser() {
    try {
      const user = await this.api.me()
      this.username = user.username
      this.els.userLabel.textContent = user.username
      this.isAdmin = user.is_admin
      document.getElementById('btn-fonts')
        .classList.toggle('hidden', !this.isAdmin)
    }
    catch {
      this.username = 'anonymous'
      this.els.userLabel.textContent = 'anonymous'
      this.isAdmin = false
    }
  }

  /**
   * Switch to a different bucket: reset editor state and load files.
   * @param {string} slug - Bucket identifier.
   */

  async selectBucket(slug, role, restoreTabs = true) {
    if (!slug)
      return
    this.classes.reveal(slug)
    this.editor.flushPendingSave()
    this.editor.saveTabs()
    Object.assign(this, { bucket: slug, bucketRole: role || null })
    this.editor.resetState()
    this._applyRoleVisibility()
    this.bucketEvents.connect(slug)
    writeRoute(slug, null)
    this.fileTree.expandBucket(slug)
    await this.fileTree.loadFiles()
    if (this.overview.isOpen)
      await this.overview.open(slug)
    else if (restoreTabs)
      await this._restoreBucketTabs()
  }

  /**
   * Make a bucket the active one because the user works on one of its files.
   * Its tabs come back, but none is opened.
   * @returns {Promise<boolean>} False when cancelled or superseded.
   */

  async activateBucket(slug) {
    if (slug === this.bucket)
      return true
    const manualSave = !(this.config && this.config.saveDebounceMs)
    // eslint-disable-next-line no-alert
    if (manualSave && this.dirty.size && !confirm(t('Discard unsaved changes in the current bucket?')))
      return false
    await this.selectBucket(slug, this.fileTree.roleOf(slug), false)
    if (slug !== this.bucket)
      return false
    this.editor.restoreTabs()
    return true
  }

  /** Switch to a bucket. Unless the overview shows it, open the first of its tabs. */

  async openBucket(slug) {
    if (slug === this.bucket || !await this.activateBucket(slug))
      return
    if (this.overview.isOpen)
      return
    if (this.openTabs.length > 0)
      await this.editor.openFile(this.openTabs[0])
    else
      await this.preview.update()
  }

  /** Reopen the tabs saved for the active bucket and show the file seen last. */

  async _restoreBucketTabs() {
    this.editor.restoreTabs()
    const last = this._lastFile()
    if (last)
      await this.editor.openFile(last)
  }

  /** File of the active bucket in the active window, else the first tab. */

  _lastFile() {
    const file = this.preview.activeFile
    return file && file.slug === this.bucket && this.fileTree.filePaths.has(file.path)
      ? file.path : this.openTabs[0]
  }

  /** Resolve a bucket slug to its display name (the name if set, else slug). */

  bucketDisplayName(slug) {
    const list = this.fileTree._buckets || []
    const bkt = list.find(item => item.slug === slug)
    return (bkt && bkt.name) || slug
  }

  /** Toolbar label for the active bucket, or a placeholder when none selected. */

  /** Buckets the user looks at: those of the overview, else the one of the opened file. */

  get shownBuckets() {
    const slugs = this.overview.isOpen ? this.overview.scope : [this.bucket]
    return slugs.filter(slug => slug && this.classes.has(slug))
  }

  /** The button at the top names the same buckets that are marked in the list. */

  renderBucketLabel() {
    const slugs = this.shownBuckets
    const names = slugs.map(slug => this.bucketDisplayName(slug))
    const isAll = slugs.length > NAMED_BUCKETS && slugs.length === this.fileTree.slugs.length
    this.els.bucketLabel.textContent = (!slugs.length && t('Select bucket...'))
      || (isAll && t('All buckets'))
      || (slugs.length > NAMED_BUCKETS && t('{name} + {count} more', { count: slugs.length - 1, name: names[0] }))
      || names.join(' + ')
    this.els.bucketLabel.parentElement.title = names.join('\n')
    document.getElementById('btn-download').title = slugs.length > 1
      ? t('Download {count} buckets and the settings as ZIP', { count: slugs.length }) : t('Download bucket as ZIP')
  }

  /** Return to the no-bucket state, e.g. after deleting the active bucket. */

  clearBucket() {
    this.overview.close()
    this.bucketEvents.disconnect()
    this.bucket = null
    this.bucketRole = null
    this.editor.resetState()
    this._applyRoleVisibility()
    this.fileTree.clear()
    this.preview.update()
    writeRoute(null, null)
  }

  async _applyRoute(route, restoreTabs) {
    if (!route.slug)
      return
    if (route.slug !== this.bucket) {
      const bkt = this.fileTree._buckets.find(
        item => item.slug === route.slug,
      )
      if (!bkt)
        return
      await this.selectBucket(bkt.slug, bkt.role, restoreTabs)
    }
    const target =
      route.path || (restoreTabs && this._lastFile()) || null
    if (target && target !== this.currentFile)
      await this.editor.openFile(target)
  }

  async _onFilesChanged() {
    await this.fileTree.loadFiles()
    this.editor.reconcileTabs(this.fileTree.filePaths)
  }

  /** Show or hide editor actions based on the user's role in the current bucket. */

  _applyRoleVisibility() {
    const canEdit = this.bucketRole === 'editor'
    for (const [id, visible] of Object.entries({
      'btn-download': Boolean(this.bucket) && this.isAdmin,
      'btn-overview': Boolean(this.bucket),
      'btn-save': canEdit,
      'btn-search': this.canSearch(),
      'tree-new': canEdit,
    }))
      document.getElementById(id).classList.toggle('hidden', !visible)
    this.viewPanes.apply(this.canSeeSource())
  }

  /** Whether the source editor may be shown for the active bucket. */

  canSeeSource() {
    return this.bucketRole ? this.bucketRole !== 'reader' : this.isAdmin
  }

  /** Content search shows source text, so it needs more than the reader role. */

  canSearch() {
    return this.fileTree.canReadAnySource()
  }

}

document.addEventListener('DOMContentLoaded', () => {
  const app = new TinoApp()
  app.init()
})
