import { t } from './i18n.js'

/**
 * Toolbar, tab bar and panel resize event bindings.
 * Extracted from TinoApp to keep app.js within the line limit.
 */

const bindBucketSelect = app => {
  app.els.bucketBtn.addEventListener(
    'click',
    () => app.fileTree.openBucketPicker(),
  )
}

const bindFileButtons = app => {
  document.getElementById('btn-save')
    .addEventListener('click', () => {
      app.editor.saveCurrentFile()
    })
  document.getElementById('btn-fonts')
    .addEventListener('click', () => {
      app.fontManager.open()
    })
}

const bindSearch = app => {
  document.getElementById('btn-search')
    .addEventListener('click', () => app.searchModal.open())
  window.addEventListener('keydown', evt => {
    if ((evt.ctrlKey || evt.metaKey) && evt.shiftKey
      && evt.key.toLowerCase() === 'f') {
      evt.preventDefault()
      if (app.canSearch())
        app.searchModal.open()
    }
  })
}

const bindDownloadButton = app => {
  document.getElementById('btn-download')
    .addEventListener('click', () => {
      if (!app.bucket)
        return
      const slugs = app.shownBuckets
      const link = document.createElement('a')

      /* Several marked buckets come as one archive, together with the settings. */

      link.href = slugs.length > 1
        ? 'api/archive?' + new URLSearchParams(slugs.map(slug => ['bucket', slug]))
        : `api/buckets/${encodeURIComponent(slugs[0] || app.bucket)}/files/download`
      link.download = ''
      link.click()
    })
}

/** Scroll the (scrollbar-less) tab bar sideways with a vertical mouse wheel. */

const bindTabBarWheel = bar => {
  bar.addEventListener('wheel', evt => {
    if (evt.ctrlKey || Math.abs(evt.deltaX) > Math.abs(evt.deltaY))
      return
    evt.preventDefault()
    bar.scrollLeft += evt.deltaY
  }, { passive: false })
}

const bindTabBar = app => {
  bindTabBarWheel(app.els.tabBar)
  app.els.tabBar.addEventListener('click', evt => {
    const closeBtn = evt.target.closest('.tab-close')
    if (closeBtn) {
      const tab = closeBtn.closest('.tab')
      app.editor.closeTab(tab.dataset.file)
      return
    }
    const tab = evt.target.closest('.tab')
    if (tab)
      app.editor.openFile(tab.dataset.file)
  })
  document.getElementById('btn-close-all-tabs')
    .addEventListener('click', () => app.editor.closeAllTabs())
}

const bindLogout = () => {
  document.getElementById('btn-logout')
    .addEventListener('click', () => {
      window.location.href = 'logout'
    })
}

const bindPanelResize = app => {
  const fileExplorer = document.getElementById('file-explorer')
  const previewPanel = document.getElementById('preview-panel')
  const secondPreview = document.getElementById('preview-panel-2')
  app.panelResize.init('resize-left', () => fileExplorer, 'left')
  app.panelResize.init('resize-right', () => previewPanel, 'right')
  const overview = document.getElementById('overview-panel')
  app.panelResize.init('resize-overview', () => overview, 'right')
  app.panelResize.init('resize-previews', () => secondPreview, 'right')
}

/** Fold the file list to a narrow strip; the whole strip unfolds it again. */

const bindExplorerToggle = () => {
  const explorer = document.getElementById('file-explorer')
  const button = document.getElementById('btn-explorer-toggle')
  const key = 'mathino:explorer-collapsed'
  const render = isCollapsed => {
    document.querySelector('.workspace').classList.toggle('explorer-collapsed', isCollapsed)
    button.title = isCollapsed ? t('Unfold the list') : t('Fold the list')
    button.setAttribute('aria-label', button.title)
    button.setAttribute('aria-expanded', String(!isCollapsed))
    button.firstElementChild.textContent = isCollapsed ? 'left_panel_open' : 'left_panel_close'
    localStorage.setItem(key, isCollapsed ? 'yes' : '')
  }
  const isCollapsed = () => button.getAttribute('aria-expanded') === 'false'
  button.addEventListener('click', evt => {
    evt.stopPropagation()
    render(!isCollapsed())
  })
  explorer.addEventListener('click', () => {
    if (isCollapsed())
      render(false)
  })
  render(localStorage.getItem(key) === 'yes')
}

/** Bind all toolbar buttons, tab bar and panel resize. */

export const bindToolbar = app => {
  bindBucketSelect(app)
  bindSearch(app)
  bindFileButtons(app)
  bindDownloadButton(app)
  bindTabBar(app)
  bindLogout()
  bindPanelResize(app)
  bindExplorerToggle()
  app.viewPanes.bind()
}
