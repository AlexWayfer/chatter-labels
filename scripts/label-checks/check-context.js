const reservedRoutes = new Set([
	'directory',
	'downloads',
	'drops',
	'following',
	'friends',
	'inventory',
	'jobs',
	'login',
	'logout',
	'messages',
	'moderator',
	'payments',
	'p',
	'popout',
	'embed',
	'prime',
	'products',
	'search',
	'settings',
	'signup',
	'store',
	'subscriptions',
	'turbo',
	'videos',
	'wallet'
])

function parseTwitchChatPath(source, url, senderUrl) {
	if (source !== 'chat') return null
	let page

	try {
		page = new URL(url)
		if (page.origin !== new URL(senderUrl).origin) return null
	} catch {
		return null
	}
	if (!['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'].includes(page.hostname)) return null
	return page.pathname
}

export function checkChannel(source, url, senderUrl = url) {
	const pathname = parseTwitchChatPath(source, url, senderUrl)

	if (!pathname) return null
	const match = pathname.match(/^\/([\w]+)\/?$/) ??
		pathname.match(/^\/(?:popout|embed)\/([\w]+)\/chat\/?$/) ??
		pathname.match(/^\/moderator\/([\w]+)\/?$/)
	const login = match?.[1].toLowerCase()

	return login && !reservedRoutes.has(login) ? { login } : null
}

export function checkVideoId(source, url, senderUrl = url) {
	const pathname = parseTwitchChatPath(source, url, senderUrl)

	return pathname?.match(/^\/videos\/(\d+)\/?$/)?.[1] ?? null
}
