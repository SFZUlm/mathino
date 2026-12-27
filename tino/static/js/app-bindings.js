/**
 * Toolbar, tab bar, theme toggle, and panel resize event bindings.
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
  document.getElementById('btn-api-keys')
    .addEventListener('click', () => {
      app.apiKeyManager.open()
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
      const slug = encodeURIComponent(app.bucket)
      const link = document.createElement('a')
      link.href = `api/buckets/${slug}/files/download`
      link.download = ''
      link.click()
    })
}

const bindThemeToggle = () => {
  const target = document.documentElement
  const saved = localStorage.getItem('tino:theme')
  if (saved)
    target.setAttribute('data-theme', saved)
  document.getElementById('btn-theme')
    .addEventListener('click', () => {
      const current = target.getAttribute('data-theme')
      const next = current === 'dark' ? 'light' : 'dark'
      target.setAttribute('data-theme', next)
      localStorage.setItem('tino:theme', next)
    })
}

const bindVimToggle = app => {
  const btn = document.getElementById('btn-vim')
  const enabled = localStorage.getItem('tino:vim') === 'on'
  app.els.editor.setVim(enabled)
  btn.classList.toggle('active', enabled)
  btn.addEventListener('click', () => {
    const next = !btn.classList.contains('active')
    app.els.editor.setVim(next)
    btn.classList.toggle('active', next)
    localStorage.setItem('tino:vim', next ? 'on' : 'off')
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
    button.title = isCollapsed ? 'Liste ausklappen' : 'Liste einklappen'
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

/** Bind all toolbar buttons, tab bar, theme toggle, and panel resize. */

export const bindToolbar = app => {
  bindBucketSelect(app)
  bindSearch(app)
  bindFileButtons(app)
  bindDownloadButton(app)
  bindThemeToggle()
  bindVimToggle(app)
  bindTabBar(app)
  bindLogout()
  bindPanelResize(app)
  bindExplorerToggle()
  app.viewPanes.bind()
}
