import { checkChannel, checkVideoId } from '../label-checks/check-context.js'
import { logger } from '../logger.js'
import { TwitchAPI } from '../twitch/api.js'

const channelCache = new Map()

function cachedResolve(key, loader, fallback = null) {
	if (channelCache.has(key)) return channelCache.get(key)

	const promise = Promise.resolve()
		.then(loader)
		.then(channel => {
			if (!channel?.id) channelCache.delete(key)
			return channel ?? fallback
		})
		.catch(error => {
			channelCache.delete(key)
			logger.debug('Could not resolve channel', key, error)
			return fallback
		})

	channelCache.set(key, promise)
	return promise
}

function toChannel(user, fallbackLogin = null, fallbackId = null) {
	if (!user) {
		return fallbackId || fallbackLogin
			? { id: fallbackId, login: fallbackLogin }
			: null
	}
	const id = user.id != null ? String(user.id) : fallbackId
	const login = typeof user.login === 'string' && user.login.trim()
		? user.login.trim().toLowerCase()
		: fallbackLogin

	return id || login ? { id, login } : null
}

export function clearChannelCache() {
	channelCache.clear()
}

export function resolveTwitchChatChannel(url) {
	if (!url) return Promise.resolve(null)

	const parsed = checkChannel('chat', url)

	if (parsed?.login) {
		const login = parsed.login.toLowerCase()

		return cachedResolve(
			`twitch:login:${login}`,
			async () => toChannel(await TwitchAPI.fetchUser(login), login),
			{ id: null, login }
		)
	}

	const videoId = checkVideoId('chat', url)

	if (videoId) {
		return cachedResolve(
			`twitch:video:${videoId}`,
			async () => toChannel(await TwitchAPI.fetchVideoChannel(videoId))
		)
	}

	return Promise.resolve(null)
}

export function resolveLurkologyChannel(url) {
	if (!url) return Promise.resolve(null)

	let raw

	try {
		raw = new URL(url).searchParams.get('c')?.trim()
	} catch {
		return Promise.resolve(null)
	}
	if (!raw) return Promise.resolve(null)

	if (raw.toLowerCase().startsWith('id:')) {
		const id = raw.slice(3).trim()

		if (!id) return Promise.resolve(null)
		return cachedResolve(
			`lurkology:id:${id}`,
			async () => toChannel(await TwitchAPI.fetchUserById(id), null, id),
			{ id, login: null }
		)
	}

	const login = raw.toLowerCase()

	return cachedResolve(
		`lurkology:login:${login}`,
		async () => toChannel(await TwitchAPI.fetchUser(login), login),
		{ id: null, login }
	)
}
