import { formatMoment, t } from './i18n.js'
import { escapeHtml } from './constants.js'
import { make } from './dom.js'

/** Longest short name of a bucket. */

const MAX_SLUG = 45

/**
 * Manages the bucket picker dialog and bucket CRUD form.
 */

export class BucketPicker {

  /** @param {TinoApp} app - Main application instance. */

  constructor(app) {
    this.app = app
    this._editingSlug = null
  }

  /** Open the bucket picker dialog and populate the list. */

  async open() {
    this._showListView()
    await this._renderList()
    this.app.els.bucketPicker.classList.add('visible')
  }

  /** Close the bucket picker overlay. */

  close() {
    this.app.els.bucketPicker.classList.remove('visible')
  }

  /** Bind click events for the bucket picker, form buttons, and close. */

  bind() {
    this._bindPickerClicks()
    this._bindFormButtons()
    this._bindClose()
  }

  async _renderList() {
    this._buckets = await this.app.api.listBuckets()
    const list = this.app.els.bucketPickerList
    list.innerHTML = ''
    let adminBtns = ''
    if (this.app.isAdmin) {
      adminBtns = '<button class="icon-btn bucket-edit">' +
        '<span class="material-symbols-outlined">settings</span></button>' +
        '<button class="icon-btn bucket-delete">' +
        '<span class="material-symbols-outlined">delete</span></button>'
    }
    this._buckets.forEach(bkt => {
      const li = document.createElement('li')
      li.className = 'bucket-pick'
      li.dataset.slug = bkt.slug
      const desc = bkt.description ? '<div class="bucket-pick-desc">' +
        `${escapeHtml(bkt.description).replace(/\n/gu, '<br>')}</div>` : ''
      li.innerHTML =
        '<div class="bucket-pick-header">' +
        '<span class="material-symbols-outlined">' +
        'database</span>' +
        '<span class="bucket-pick-name">' +
        `${escapeHtml(bkt.name || bkt.slug)}</span>${adminBtns}` +
        `</div>${desc}`
      list.appendChild(li)
    })
    if (this.app.isAdmin)
      await this._renderDeleted(list)
  }

  /** Deleted buckets are only there for administrators, below all others. */

  async _renderDeleted(list) {
    const { days, items } = await this.app.api.deletedBuckets()
    if (!items.length)
      return
    list.append(make('li', 'bucket-deleted-title', t('Deleted, kept for {days} days', { days })))
    list.append(...items.map(({ id, name, time, user }) => {
      const button = make('button', 'icon-btn')
      button.title = t('Put {name} back', { name })
      button.setAttribute('aria-label', button.title)
      button.append(make('span', 'material-symbols-outlined', 'restore_from_trash'))
      button.addEventListener('click', () => this._restoreBucket(id))
      const header = make('div', 'bucket-pick-header')
      header.append(make('span', 'material-symbols-outlined', 'delete'), make('span', 'bucket-pick-name', name), button)
      const row = make('li', 'bucket-deleted')
      row.append(header, make('div', 'bucket-pick-desc', [formatMoment(time), user].filter(Boolean).join(' · ')))
      return row
    }))
  }

  async _restoreBucket(id) {
    try {
      await this.app.api.restoreBucket(id)
    }
    catch (err) {
      this.app.toast.error(t(err.message))
    }
    await this._renderList()
    await this.app.fileTree.loadBuckets()
  }

  _bindPickerClicks() {
    this.app.els.bucketPickerList
      .addEventListener('click', evt => {
        const item = evt.target.closest('.bucket-pick')
        if (!item)
          return
        const { slug } = item.dataset
        if (evt.target.closest('.bucket-edit'))
          this._openEditForm(slug)
        else if (evt.target.closest('.bucket-delete'))
          this._deleteBucket(slug)
        else
          this._selectFromPicker(slug)
      })
  }

  _selectFromPicker(slug) {
    const bkt = this._buckets.find(item => item.slug === slug)
    this.close()
    this.app.selectBucket(slug, bkt ? bkt.role : null)
  }

  _bindClose() {
    document.getElementById('btn-picker-close')
      .addEventListener('click', () => {
        this.close()
      })
    document.getElementById('btn-picker-close-x')
      .addEventListener('click', () => {
        this.close()
      })
    this.app.els.bucketPicker
      .addEventListener('click', evt => {
        if (evt.target === this.app.els.bucketPicker)
          this.close()
      })
  }

  // ── Bucket form (edit/create) ──

  _showListView() {
    this.app.els.bucketDialogTitle
      .querySelector('span').textContent = t('Select Bucket')
    document.getElementById('bucket-view-list')
      .classList.remove('hidden')
    document.getElementById('bucket-view-form')
      .classList.add('hidden')
    ;['btn-bucket-new', 'btn-bucket-import'].forEach(id => {
      document.getElementById(id).classList.toggle('hidden', !this.app.isAdmin)
    })
    this._importFile = null
    this._editingSlug = null
  }

  /** Fill the form for a new bucket from the name of a downloaded ZIP archive. */

  _startImport(file) {
    this._importFile = file
    this._showFormView(null)
    const name = file.name.replace(/\.zip$/iu, '').replace(/ ?\(\d+\)$/u, '')
    const slug = name.toLowerCase()
      .replace(/ä/gu, 'ae').replace(/ö/gu, 'oe').replace(/ü/gu, 'ue').replace(/ß/gu, 'ss')
      .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, MAX_SLUG) || 'import'
    const used = new Set(this._buckets.map(bkt => bkt.slug))
    let free = slug
    for (let number = 2; used.has(free); number += 1)
      free = slug + '-' + number
    this.app.els.bucketFormSlug.value = free
    this.app.els.bucketFormName.value = name
  }

  _showFormView(bucket) {
    const isNew = !bucket
    document.getElementById('bucket-import-info').textContent = this._importFile
      ? t('The files come from {file}. Below you choose who may see them.', { file: this._importFile.name }) : ''
    this.app.els.bucketDialogTitle
      .querySelector('span').textContent =
      isNew ? t(this._importFile ? 'Import bucket' : 'New Bucket') : t('Edit: {name}', { name: bucket.name || bucket.slug })
    document.getElementById('bucket-view-list')
      .classList.add('hidden')
    document.getElementById('bucket-view-form')
      .classList.remove('hidden')
    this._populateFormFields(bucket, isNew)
  }

  _populateFormFields(bucket, isNew) {
    const slugInput = this.app.els.bucketFormSlug
    slugInput.value = isNew ? '' : bucket.slug
    slugInput.readOnly = !isNew
    this.app.els.bucketFormName.value = isNew ? '' : bucket.name || ''
    this.app.els.bucketFormDesc.value =
      isNew ? '' : bucket.description || ''
    this._editingSlug = isNew ? null : bucket.slug
    BucketPicker._renderAccessList(bucket
      ? bucket.access : this.app.classes.names.map(group => ({ group, role: 'reader' })))
    this._suggestGroups()
    if (isNew)
      slugInput.focus()
    else
      this.app.els.bucketFormDesc.focus()
  }

  /** Offer the known groups while a group is typed. */

  async _suggestGroups() {
    const { groups } = await this.app.api.groups().catch(() => ({ groups: [] }))
    document.getElementById('known-groups').replaceChildren(...groups.map(({ name }) => {
      const option = document.createElement('option')
      option.value = name
      return option
    }))
  }

  static _renderAccessList(entries) {
    const list = document.getElementById('bucket-access-list')
    list.innerHTML = ''
    entries.forEach(entry => {
      BucketPicker._addAccessRow(list, entry.group, entry.role)
    })
  }

  static _addAccessRow(list, group, role) {
    const container = list || document.getElementById('bucket-access-list')
    const row = document.createElement('div')
    row.className = 'access-row'
    row.innerHTML =
      '<input class="form-input access-group" ' +
      `type="text" list="known-groups" placeholder="${t('Group')}" value="${group || ''}">` +
      '<select class="access-role">' +
      `<option value="reader">${t('Reader (preview only)')}</option>` +
      '<option value="viewer">Viewer</option>' +
      '<option value="editor">Editor</option>' +
      '</select>' +
      '<button class="icon-btn access-remove">' +
      '<span class="material-symbols-outlined">' +
      'close</span></button>'
    const select = row.querySelector('select')
    if (role)
      select.value = role
    container.appendChild(row)
  }

  static _collectAccessEntries() {
    const rows = document.querySelectorAll(
      '#bucket-access-list .access-row',
    )
    const entries = []
    rows.forEach(row => {
      const group = row.querySelector('.access-group').value.trim()
      const role = row.querySelector('.access-role').value
      if (group)
        entries.push({ group, role })
    })
    return entries
  }

  _validateSlug(slug) {
    if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)) {
      this.app.toast.error(t('Slug must be lowercase alphanumeric with hyphens (e.g. "my-bucket").'))
      return false
    }
    return true
  }

  async _saveBucket() {
    const slug = this.app.els.bucketFormSlug.value.trim()
    if (!this._validateSlug(slug))
      return
    const data = this._collectForm()
    if (this._importFile) {
      if (!await this._import(slug, data))
        return
    }
    else if (this._editingSlug)
      await this.app.api.updateBucket(this._editingSlug, data)
    else
      await this.app.api.createBucket(slug, data)
    await this.app.fileTree.loadBuckets()
    this._showListView()
    await this._renderList()
  }

  /** Create the bucket from the ZIP archive; false if that did not work. */

  async _import(slug, data) {
    const button = document.getElementById('btn-bucket-save')
    button.disabled = true
    try {
      await this.app.api.importBucket(this._importFile, { slug, ...data })
      this.app.toast.success(t('Bucket “{name}” imported', { name: data.name || slug }))
      return true
    }
    catch (err) {
      this.app.toast.error(t(err.message))
      return false
    }
    finally {
      button.disabled = false
    }
  }

  _collectForm() {
    return {
      access: BucketPicker._collectAccessEntries(),
      description: this.app.els.bucketFormDesc.value.trim(),
      name: this.app.els.bucketFormName.value.trim(),
    }
  }

  async _deleteBucket(slug) {
    // eslint-disable-next-line no-alert
    if (!confirm(t('Delete bucket “{name}” with everything in it? You can put it back for 30 days.', { name: this._buckets.find(item => item.slug === slug)?.name || slug })))
      return
    await this.app.api.deleteBucket(slug)
    if (this.app.bucket === slug)
      this.app.clearBucket()
    await this._renderList()
    await this.app.fileTree.loadBuckets()
  }

  async _openEditForm(slug) {
    const bucket = await this.app.api.getBucket(slug)
    this._showFormView(bucket)
  }

  _bindFormButtons() {
    document.getElementById('btn-bucket-new')
      .addEventListener('click', () => {
        this._showFormView(null)
      })
    const input = document.getElementById('bucket-import-file')
    document.getElementById('btn-bucket-import')
      .addEventListener('click', () => input.click())
    input.addEventListener('change', () => {
      const [file] = input.files
      input.value = ''
      if (file)
        this._startImport(file)
    })
    document.getElementById('btn-bucket-save')
      .addEventListener('click', () => {
        this._saveBucket()
      })
    document.getElementById('btn-bucket-back')
      .addEventListener('click', () => {
        this._showListView()
        this._renderList()
      })
    document.getElementById('btn-access-add')
      .addEventListener('click', () => {
        BucketPicker._addAccessRow(null, '', 'reader')
      })
    document.getElementById('bucket-access-list')
      .addEventListener('click', evt => {
        if (evt.target.closest('.access-remove'))
          evt.target.closest('.access-row').remove()
      })
  }

}
