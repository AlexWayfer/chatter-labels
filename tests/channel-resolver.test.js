import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import {
	clearChannelCache,
	resolveLurkologyChannel,
	resolveTwitchChatChannel
} from '../scripts/content/channel-resolver.js'
import { TwitchAPI } from '../scripts/twitch/api.js'

const originalFetchUser = TwitchAPI.fetchUser
const originalFetchUserById = TwitchAPI.fetchUserById
const originalFetchVideoChannel = TwitchAPI.fetchVideoChannel

afterEach(() => {
	TwitchAPI.fetchUser = originalFetchUser
	TwitchAPI.fetchUserById = originalFetchUserById
	TwitchAPI.fetchVideoChannel = originalFetchVideoChannel
	clearChannelCache()
})

test('resolves Twitch live, popout, mod-view, and VOD channels with caching', async () => {
	let userCalls = 0
	let videoCalls = 0

	TwitchAPI.fetchUser = async login => {
		userCalls++
		return { id: '22484632', login: login.toLowerCase() }
	}
	TwitchAPI.fetchVideoChannel = async videoId => {
		videoCalls++
		assert.equal(videoId, '123456')
		return { id: '999', login: 'VodOwner' }
	}

	assert.deepEqual(
		await resolveTwitchChatChannel('https://www.twitch.tv/Forsen'),
		{ id: '22484632', login: 'forsen' }
	)
	assert.deepEqual(
		await resolveTwitchChatChannel('https://www.twitch.tv/popout/forsen/chat'),
		{ id: '22484632', login: 'forsen' }
	)
	assert.equal(userCalls, 1)

	assert.deepEqual(
		await resolveTwitchChatChannel('https://www.twitch.tv/videos/123456'),
		{ id: '999', login: 'vodowner' }
	)
	assert.deepEqual(
		await resolveTwitchChatChannel('https://www.twitch.tv/videos/123456'),
		{ id: '999', login: 'vodowner' }
	)
	assert.equal(videoCalls, 1)

	assert.equal(await resolveTwitchChatChannel('https://www.twitch.tv/directory'), null)
})

test('resolves Lurkology login and id channels and falls back on API error', async () => {
	TwitchAPI.fetchUser = async () => {
		throw new Error('network down')
	}
	TwitchAPI.fetchUserById = async id => ({ id, login: 'ResolvedLogin' })

	assert.deepEqual(
		await resolveLurkologyChannel('https://lurkology.com/logs?c=Forsen&d=2026-12-12'),
		{ id: null, login: 'forsen' }
	)
	assert.deepEqual(
		await resolveLurkologyChannel('https://lurkology.com/logs?c=id:22484632'),
		{ id: '22484632', login: 'resolvedlogin' }
	)
	assert.equal(await resolveLurkologyChannel('https://lurkology.com/logs'), null)
})
