import { GitAPI, bucketPath } from './git-api.js'
import { pdfUrl } from './simulation.js'

const encodePath = path => path.split('/').map(encodeURIComponent).join('/')

/**
 * HTTP client for the TINO REST API.
 * Wraps all backend endpoints (buckets, files, git, compile).
 * Git endpoints live in GitAPI, which this class extends.
 */

export class TinoAPI extends GitAPI {

  config() {
    return this._fetch('api/config')
  }

  // ── Auth ──

  /** @returns {Promise<{username: string, email: string, groups: string[]}>} */

  /** Types of tasks and texts that mark their parts, for all users. */

  settings() {
    return this._fetch('api/settings')
  }

  /** Change the order of the buckets for everybody (admin only). */

  orderBuckets(slugs) {
    return this._json('PUT', 'api/buckets', { slugs })
  }

  /** Change the order in a folder for everybody. */

  orderFiles(slug, folder, names) {
    return this._json('POST', `${bucketPath(slug)}/files/order`, { folder, names })
  }

  /** Lock a document for students until a time; null opens it at once. */

  releaseFile(slug, path, time) {
    return this._json('POST', `${bucketPath(slug)}/files/release`, { path, time })
  }

  /** Cut a PDF file into `parts`, each `{ first, name, topic }`. */

  splitPdf(slug, path, parts, keep) {
    return this._json('POST', `${bucketPath(slug)}/files/split`, { keep, parts, path })
  }

  /** Give a document another topic; an empty one for none. */

  setTopic(slug, path, topic) {
    return this._json('POST', `${bucketPath(slug)}/files/topic`, { path, topic })
  }

  /** Change them (admin only). */

  saveSettings(settings) {
    return this._json('PUT', 'api/settings', settings)
  }

  defaultSettings() {
    return this._fetch('api/settings/defaults')
  }

  /** What would be found with these settings? */

  checkSettings(settings) {
    return this._json('POST', 'api/settings/check', settings)
  }

  // ── Voluntary and anonymous feedback ──

  /** Own rounds and those the user may take part in. */

  feedback() {
    return this._fetch('api/feedback')
  }

  feedbackGroups(slug) {
    return this._fetch('api/feedback/groups/' + encodeURIComponent(slug))
  }

  openFeedback(round) {
    return this._json('POST', 'api/feedback', round)
  }

  finishFeedback(id) {
    return this._fetch('api/feedback/' + id + '/finish', { method: 'POST' })
  }

  deleteFeedback(id) {
    return this._fetch('api/feedback/' + id, { method: 'DELETE' })
  }

  sendFeedback(id, token, ratings) {
    return this._json('PUT', 'api/feedback/' + id + '/answer', { ratings, token })
  }

  withdrawFeedback(id, token) {
    return this._json('POST', 'api/feedback/' + id + '/withdraw', { token })
  }

  // ── Packages of tasks ──

  packages() {
    return this._fetch('api/packages')
  }

  /** How many people finished each one, without names (admin only). */

  finishedPackages() {
    return this._fetch('api/packages/finished')
  }

  /** Names of the groups that can get one (admin only). */

  packageGroups() {
    return this._fetch('api/packages/groups')
  }

  /** Change a package, or make a new one without an id (admin only). */

  savePackage(id, data) {
    return this._json(id ? 'PUT' : 'POST', 'api/packages' + (id ? '/' + id : ''), data)
  }

  deletePackage(id) {
    return this._fetch('api/packages/' + id, { method: 'DELETE' })
  }

  /** Where the user stopped the last time. */

  place() {
    return this._fetch('api/place')
  }

  /** With `keepalive` it is also sent while the page is closed. */

  savePlace(place, keepalive) {
    return this._fetch('api/place', {
      body: JSON.stringify(place), headers: { 'Content-Type': 'application/json' }, keepalive, method: 'PUT',
    })
  }

  // ── Wishes to look at a task more closely, with the name ──

  /** Those for the user and those the user sent. */

  wishes() {
    return this._fetch('api/wishes')
  }

  wishRecipients(slug) {
    return this._fetch('api/wishes/recipients/' + encodeURIComponent(slug))
  }

  sendWish(wish) {
    return this._json('POST', 'api/wishes', wish)
  }

  seeWishes() {
    return this._fetch('api/wishes/seen', { method: 'POST' })
  }

  deleteWish(id) {
    return this._fetch('api/wishes/' + id, { method: 'DELETE' })
  }

  /** Take a tag of the administrators off all tasks of all buckets (admin only). */

  clearTagEverywhere(id) {
    return this._fetch('api/tags/' + encodeURIComponent(id) + '/clear', { method: 'POST' })
  }

  /** Create a bucket from a ZIP archive (admin only). */

  importBucket(file, data) {
    const form = new FormData()
    form.append('file', file)
    form.append('data', JSON.stringify(data))
    return this._fetch('api/buckets/import', { body: form, method: 'POST' })
  }

  // ── Login with the school server (admin only) ──

  loginSettings() {
    return this._fetch('api/login')
  }

  /** Save a draft and check it, the login itself does not change. */

  saveLoginSettings(draft) {
    return this._json('PUT', 'api/login', draft)
  }

  /** Switch the login on; MATHINO starts again. */

  switchLoginOn(server, takeOver) {
    return this._json('POST', 'api/login/on', { server, take_over: takeOver })
  }

  removeLoginServer(id) {
    return this._fetch('api/login/others/' + encodeURIComponent(id), { method: 'DELETE' })
  }

  // ── Groups (admin only) ──

  groups() {
    return this._fetch('api/groups')
  }

  /** Sizes of the pages of a PDF file: `{ pages, version }`. */

  pdfPages(slug, path) {
    return this._fetch(pdfUrl({ path, slug }, 'pages'))
  }

  /** Material for all buckets: `{ bucket, paths }`. */

  simulations() {
    return this._fetch('api/simulations')
  }

  /** Groups that can be picked beside the buckets: `{ buckets, colour, groups, name, short }`. */

  classes() {
    return this._fetch('api/groups/classes')
  }

  markClass(name, isClass, look = null) {
    return this._json('PUT', 'api/groups/class', { is_class: isClass, look, name })
  }

  /** Make or change a group: `{ includes, is_class, look, members, name, old_name }`. */

  saveGroup(group) {
    return this._json('PUT', 'api/groups', group)
  }

  deleteGroup(name) {
    return this._fetch('api/groups?name=' + encodeURIComponent(name), { method: 'DELETE' })
  }

  forgetPerson(username) {
    return this._fetch('api/groups/people?username=' + encodeURIComponent(username), { method: 'DELETE' })
  }

  me() {
    return this._fetch('api/me')
  }

  // ── Buckets ──

  /** @returns {Promise<Array>} List of all buckets. */

  listBuckets() {
    return this._fetch('api/buckets')
  }

  /** Get metadata for a single bucket. */

  getBucket(slug) {
    return this._fetch(bucketPath(slug))
  }

  /** Create a new bucket. */

  createBucket(slug, data) {
    return this._json('POST', 'api/buckets', { slug, ...data })
  }

  /** Buckets in the trash. Only for administrators. */

  deletedBuckets() {
    return this._fetch('api/deleted-buckets')
  }

  restoreBucket(id) {
    return this._fetch(`api/deleted-buckets/${id}/restore`, { method: 'POST' })
  }

  /** When the last backups were made. Only for administrators. */

  backups() {
    return this._fetch('api/backup')
  }

  /** Move a bucket to the trash. */

  deleteBucket(slug) {
    return this._fetch(bucketPath(slug), { method: 'DELETE' })
  }

  /** Update a bucket's metadata (description, access rules). */

  updateBucket(slug, data) {
    return this._json('PUT', bucketPath(slug), data)
  }

  // ── Files ──

  /** List all files in a bucket. */

  listFiles(slug) {
    return this._fetch(`${bucketPath(slug)}/files`)
  }

  /** Read a file's content. */

  readFile(slug, path) {
    return this._fetch(`${bucketPath(slug)}/files/${path}`)
  }

  /** Save (overwrite) a file's content; it comes from the shared document. */

  saveFile(slug, path, content) {
    return this._json(
      'PUT', `${bucketPath(slug)}/files/${path}`, { content, live: true },
    )
  }

  /** Create a new file. Fails if it already exists. */

  createFile(slug, path, content) {
    return this._json(
      'POST', `${bucketPath(slug)}/files`, { content: content || '', path },
    )
  }

  /** Upload files via multipart form data. */

  uploadFiles(slug, fileList, prefix, unique = false) {
    const form = new FormData()
    for (const file of fileList)
      form.append('files', file)
    const params = new URLSearchParams()
    if (prefix)
      params.set('prefix', prefix)
    if (unique)
      params.set('unique', 'true')
    return this._fetch(
      `${bucketPath(slug)}/files/upload?${params}`,
      { body: form, method: 'POST' },
    )
  }

  /** Turn a Word document into a Typst file; see the server for the answer. */

  convertWord(slug, { file, kind, name, original, topic }) {
    const form = new FormData()
    Object.entries({ file, kind, name, original, topic }).forEach(([key, value]) => form.append(key, value))
    return this._fetch(`${bucketPath(slug)}/files/word`, { body: form, method: 'POST' })
  }

  /** Create an empty directory. */

  createDir(slug, path) {
    return this._json(
      'POST', `${bucketPath(slug)}/files/mkdir`, { path },
    )
  }

  /** Move a file to the trash. */

  deleteFile(slug, path) {
    return this._fetch(`${bucketPath(slug)}/files/${encodePath(path)}`, { method: 'DELETE' })
  }

  /** Move a directory with all its contents to the trash. */

  deleteDir(slug, path) {
    return this._fetch(`${bucketPath(slug)}/files/dir/${encodePath(path)}`, { method: 'DELETE' })
  }

  /** Deleted files and folders of a bucket: `{ days, items }`. */

  trash(slug) {
    return this._fetch(`${bucketPath(slug)}/trash`)
  }

  restoreTrash(slug, id) {
    return this._fetch(`${bucketPath(slug)}/trash/${id}/restore`, { method: 'POST' })
  }

  /** Delete something in the trash for good. */

  removeTrash(slug, id) {
    return this._fetch(`${bucketPath(slug)}/trash/${id}`, { method: 'DELETE' })
  }

  emptyTrash(slug) {
    return this._fetch(`${bucketPath(slug)}/trash`, { method: 'DELETE' })
  }

  /** Rename/move a file. */

  renameFile(slug, oldPath, newPath) {
    const path = `${bucketPath(slug)}/files/rename`
    return this._json(
      'POST', path, { new_path: newPath, old_path: oldPath },
    )
  }

  /** Rename/move a directory. */

  renameDir(slug, oldPath, newPath) {
    const path = `${bucketPath(slug)}/files/rename-dir`
    return this._json(
      'POST', path, { new_path: newPath, old_path: oldPath },
    )
  }

  /** Move a file or directory into another bucket. */

  transfer(slug, path, targetBucket, targetPath) {
    return this._json(
      'POST', `${bucketPath(slug)}/files/transfer`,
      { path, target_bucket: targetBucket, target_path: targetPath },
    )
  }

  // ── Search ──

  /**
   * Search file names and content across accessible buckets.
   * @param {string} query - Search query.
   * @param {string} [bucket] - Limit to one bucket; omit to search all.
   */

  search(query, bucket) {
    const params = new URLSearchParams()
    params.set('q', query)
    if (bucket)
      params.set('bucket', bucket)
    return this._fetch(`api/search?${params}`)
  }

  // ── Compile ──

  compile(slug, path) {
    return this._fetch(`${bucketPath(slug)}/compile/svg/${path}`)
  }

  // ── Templates ──

  /** Fetch templates from the Typst Universe package index. */

  listTypstUniverseTemplates() {
    return this._fetch('api/templates/typst-universe')
  }

  /** Fetch templates from the local package directory. */

  listLocalTemplates() {
    return this._fetch('api/templates/local')
  }

  /** Initialize a bucket from a Typst template. */

  initTemplate(slug, name, version, namespace, targetDir) {
    const path = `${bucketPath(slug)}/init-template`
    const body = { name, namespace: namespace || 'preview', version }
    if (targetDir)
      body.target_dir = targetDir
    return this._json('POST', path, body)
  }

  // ── API Keys ──

  /** List all API keys (metadata only). */

  listApiKeys() {
    return this._fetch('api/keys')
  }

  /**
   * Create a new API key.
   * @param {string} label
   * @param {Object.<string,string>} access - Map of bucket slug → role.
   */

  createApiKey(label, access) {
    return this._json('POST', 'api/keys', { access, label })
  }

  /**
   * Update label and/or access for an existing key.
   * @param {string} keyId
   * @param {string} label
   * @param {Object.<string,string>} access
   */

  updateApiKey(keyId, label, access) {
    return this._json('PATCH', `api/keys/${encodeURIComponent(keyId)}`, { access, label })
  }

  /** Revoke (permanently delete) an API key. */

  revokeApiKey(keyId) {
    return this._fetch(`api/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' })
  }

  // ── Fonts ──

  /** List all installed custom fonts. */

  listFonts() {
    return this._fetch('api/fonts')
  }

  /** Upload font files via multipart form data. */

  uploadFonts(fileList) {
    const form = new FormData()
    for (const file of fileList)
      form.append('files', file)
    return this._fetch('api/fonts/upload', { body: form, method: 'POST' })
  }

  /** Delete a font by filename. */

  deleteFont(filename) {
    return this._fetch(
      `api/fonts/${encodeURIComponent(filename)}`, { method: 'DELETE' },
    )
  }

}
