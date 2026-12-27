import { t } from './i18n.js'

/**
 * Login page: a button for each login service, with its name. Without an answer
 * the button of the page stays, it belongs to the first one.
 */

const showServers = async () => {
  const button = document.querySelector('.login-btn')
  const res = await fetch('api/login/servers').catch(() => null)
  const servers = res && res.ok ? await res.json() : []
  if (!servers.length)
    return
  const icon = button.querySelector('svg')
  button.replaceWith(...servers.map(({ id, label }) => {
    const link = document.createElement('a')
    link.className = 'login-btn'
    link.href = 'oidc/login' + (id === 'main' ? '' : '/' + encodeURIComponent(id))
    link.append(icon.cloneNode(true), label ? t('Log in with {name}', { name: label }) : t('Login with SSO'))
    return link
  }))
}

showServers()
