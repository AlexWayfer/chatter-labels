import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { mountLurkologyUserIdBridge } from '../scripts/content/page/lurkology-user-id.js'

const fetchSource = await readFile(new URL('../scripts/content/page/lurkology-fetch.js', import.meta.url), 'utf8')

const mountIn = (window, runtimeId = 'test-ext') => {
	window.eval(fetchSource)
	window.eval(`(${mountLurkologyUserIdBridge})(${JSON.stringify(runtimeId)})`)
}

const resolve = (window, row, runtimeId = 'test-ext') => {
	const idAttr = `data-chatter-labels-user-id-${runtimeId}`
	const nameAttr = `data-chatter-labels-username-${runtimeId}`

	row.dispatchEvent(new window.Event(`chatter-labels:resolve-lurkology-user:${runtimeId}`, { bubbles: true }))
	const userId = row.getAttribute(idAttr) ?? undefined
	const username = row.getAttribute(nameAttr) ?? undefined

	row.removeAttribute(idAttr)
	row.removeAttribute(nameAttr)
	return { userId, username }
}

test('resolves historical authors by message ID and clears recycled rows', async () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only', url: 'https://lurkology.com/logs' })
	const payload = { messages: [
		{ id: 'one', displayName: 'OldName', tags: { 'user-id': '123' } },
		{ id: 'ban', displayName: ':BannedName', tags: { 'user-id': '999', 'target-user-id': '456' } }
	] }
	let calls = 0
	window.fetch = async () => {
		calls++
		return { json: async () => payload }
	}
	mountIn(window)
	mountIn(window)
	const response = await window.fetch('https://bestlogs.lurkology.com/channel/test/2026/11/2?jsonBasic=1')
	assert.equal(await response.json(), payload)
	assert.equal(calls, 1)
	const row = window.document.createElement('span')
	row.innerHTML = '<button class="font-bold">OldName</button><a title="Permalink" href="?c=test#one"></a>'
	window.document.body.append(row)
	assert.deepEqual(resolve(window, row), { userId: '123', username: 'OldName' })
	assert.equal(row.dataset.userId, undefined)
	row.querySelector('a').href = '?c=test#ban'
	assert.deepEqual(resolve(window, row), { userId: '456', username: 'BannedName' })
	row.querySelector('a').href = '?c=test#unknown'
	assert.deepEqual(resolve(window, row), { userId: undefined, username: undefined })
	window.close()
})

const clock = timestamp => {
	const date = new Date(timestamp)

	return [date.getHours(), date.getMinutes(), date.getSeconds()]
		.map(part => String(part).padStart(2, '0'))
		.join(':')
}

const threadRow = (window, time, name, text, { invisible = false } = {}) => {
	const row = window.document.createElement('div')

	row.innerHTML = `<span class="tabular-nums${invisible ? ' invisible' : ''}">${time}</span>` +
		'<span class="wrap-break-word">' +
		`<span class="font-bold">${name}</span><span class="font-bold">:</span><span>${text}</span>` +
		'</span>'
	return row
}

test('resolves reply thread rows by local time and message text', async () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only', url: 'https://lurkology.com/logs' })
	const timestamp = '2026-12-03T11:25:29.000Z'
	const time = clock(timestamp)
	const payload = { messages: [
		{ id: 'same-a', displayName: 'Ann', text: 'hello', timestamp, tags: { 'user-id': '1' } },
		{ id: 'same-b', displayName: 'Ann', text: 'hello again', timestamp, tags: { 'user-id': '1' } },
		{ id: 'other', displayName: 'Ann', text: 'hello', timestamp, tags: { 'user-id': '2' } },
		{ id: 'emote', displayName: 'Bob', text: 'hello Kappa', timestamp, tags: { 'user-id': '3' } },
		{ id: 'ban', displayName: ':Banned', text: 'hello', timestamp, tags: { 'user-id': '9', 'target-user-id': '8' } }
	] }

	window.fetch = async () => ({ json: async () => payload })
	mountIn(window)
	await (await window.fetch('https://bestlogs.lurkology.com/channel/test/2026/12/3?jsonBasic=1')).json()
	const sameUser = threadRow(window, time, 'Ann', 'hello again')
	const ambiguous = threadRow(window, time, 'Ann', 'hello')
	const emote = threadRow(window, time, 'Bob', 'hello')
	const ban = threadRow(window, time, 'Banned', 'hello')

	for (const row of [sameUser, ambiguous, emote, ban]) window.document.body.append(row)
	assert.deepEqual(resolve(window, sameUser), { userId: '1', username: 'Ann' })
	assert.equal(resolve(window, ambiguous).userId, undefined)
	assert.equal(resolve(window, emote).userId, '3')
	assert.equal(resolve(window, ban).userId, undefined)
	payload.messages = []
	await (await window.fetch('https://bestlogs.lurkology.com/channel/test/2026/12/4?jsonBasic=1')).json()
	assert.equal(resolve(window, sameUser).userId, undefined)
	window.close()
})

test('resolves a reply-thread parent rebuilt from reply tags', async () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only', url: 'https://lurkology.com/logs' })
	const timestamp = '2026-12-03T11:25:29.000Z'
	const payload = { messages: [{
		id: 'child',
		displayName: 'AlexWayfer',
		text: 'reply',
		timestamp,
		tags: {
			'user-id': '7',
			'reply-parent-msg-id': 'parent',
			'reply-parent-user-id': '99',
			'reply-parent-display-name': 'Kuredo',
			'reply-parent-msg-body': 'кто это'
		}
	}] }

	window.fetch = async () => ({ json: async () => payload })
	mountIn(window)
	await (await window.fetch('https://bestlogs.lurkology.com/channel/test?jsonBasic=1')).json()
	const row = threadRow(window, clock(timestamp), 'Kuredo', 'кто это', { invisible: true })

	window.document.body.append(row)
	assert.deepEqual(resolve(window, row), { userId: '99', username: 'Kuredo' })
	window.close()
})

test('ignores unrelated responses and preserves fetch and JSON failures', async () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only', url: 'https://lurkology.com/logs' })
	const error = new Error('Network failure')
	window.fetch = async url => {
		if (url.includes('fail')) throw error
		return { json: async () => {
			throw error
		} }
	}
	mountIn(window)
	await assert.rejects(window.fetch('https://bestlogs.lurkology.com/fail?jsonBasic=1'), error)
	const response = await window.fetch('https://bestlogs.lurkology.com/channel/test?jsonBasic=1')
	await assert.rejects(response.json(), error)
	window.close()
})

test('runs alongside legacy chatterLabelsLurkology flag, replays cached logs to late copies and cleans up on teardown', async () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only', url: 'https://lurkology.com/logs' })
	const payload = { messages: [{ id: 'one', displayName: 'OldName', tags: { 'user-id': '123' } }] }

	window.chatterLabelsLurkology = true
	window.fetch = async () => ({ json: async () => payload })
	mountIn(window, 'first-copy')
	await (await window.fetch('https://bestlogs.lurkology.com/channel/test?jsonBasic=1')).json()
	let secondUsersEvents = 0
	window.document.addEventListener('chatter-labels:lurkology-users:second-copy', () => secondUsersEvents++)
	window.eval(`(${mountLurkologyUserIdBridge})("second-copy")`)
	assert.equal(secondUsersEvents, 1, 'late copy receives already-fetched messages immediately')
	const row = window.document.createElement('span')
	row.dataset.userId = 'legacy-owned'
	row.innerHTML = '<button class="font-bold">OldName</button><a title="Permalink" href="?c=test#one"></a>'
	window.document.body.append(row)
	assert.deepEqual(resolve(window, row, 'first-copy'), { userId: '123', username: 'OldName' })
	assert.deepEqual(resolve(window, row, 'second-copy'), { userId: '123', username: 'OldName' })
	assert.equal(row.dataset.userId, 'legacy-owned')
	window.document.dispatchEvent(new window.Event('chatter-labels:teardown:first-copy'))
	assert.equal(resolve(window, row, 'first-copy').userId, undefined)
	assert.deepEqual(resolve(window, row, 'second-copy'), { userId: '123', username: 'OldName' })
	window.close()
})
