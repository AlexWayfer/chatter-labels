import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

const { window } = new JSDOM('', { url: 'https://www.twitch.tv/' })

globalThis.window = window
for (const name of ['document', 'Node', 'Event', 'DOMParser']) globalThis[name] = window[name]
const observers = []

globalThis.MutationObserver = class {
	active = false

	constructor() {
		observers.push(this)
	}

	observe() {
		this.active = true
	}

	disconnect() {
		this.active = false
	}
}
globalThis.chrome = {
	runtime: { id: '', getURL: path => new URL(`../${path}`, import.meta.url) },
	storage: {
		onChanged: { addListener() {} },
		sync: { async get() {
			return {}
		} }
	}
}
globalThis.fetch = async url => new Response(await readFile(url))
let sequence = 0

for (const site of ['twitch', 'lurkology']) {
	test(`${site} copies stay active independently and reload only their own integration`, async () => {
		const load = async id => {
			chrome.runtime.id = id
			await import(`../scripts/content/${site}-injector.js?instance=${++sequence}`)
			return observers.at(-1)
		}
		const storeId = `${site}-store`
		const unpackedId = `${site}-unpacked`
		let legacyActive = true
		const stopLegacy = () => {
			legacyActive = false
		}

		window.addEventListener('chatter-labels:teardown', stopLegacy)

		try {
			const store = await load(storeId)
			const unpacked = await load(unpackedId)
			const styleFor = id => document.head.querySelectorAll(`style[data-chatter-labels-ext="${id}"]`)

			assert.equal(store.active, true, 'starting unpacked must not stop the store copy')
			assert.equal(unpacked.active, true)
			assert.equal(legacyActive, true, 'starting either copy must not stop the legacy store version')
			assert.equal(styleFor(storeId).length, 1)
			assert.equal(styleFor(unpackedId).length, 1)
			assert.match(styleFor(storeId)[0].textContent, new RegExp(`\\[data-chatter-labels-ext="${storeId}"\\]`))
			assert.doesNotMatch(styleFor(storeId)[0].textContent, new RegExp(unpackedId))
			assert.doesNotMatch(styleFor(storeId)[0].textContent, /\[data-chatter-labels-ext\]/)
			assert.match(styleFor(unpackedId)[0].textContent, new RegExp(`\\[data-chatter-labels-ext="${unpackedId}"\\]`))
			const reloadedStore = await load(storeId)

			assert.equal(store.active, false, 'reloading must stop the previous instance of the same copy')
			assert.equal(reloadedStore.active, true)
			assert.equal(unpacked.active, true, 'reloading store must not stop unpacked')
			assert.equal(styleFor(storeId).length, 1, 'reloading must replace only the reloaded copy stylesheet')
			assert.equal(styleFor(unpackedId).length, 1)
			window.dispatchEvent(new Event('chatter-labels:teardown'))
			assert.equal(legacyActive, false)
			assert.equal(reloadedStore.active, true, 'legacy teardown must not stop another copy')
			assert.equal(unpacked.active, true)
			window.dispatchEvent(new Event(`chatter-labels:teardown:${storeId}`))
			assert.equal(styleFor(storeId).length, 0, 'teardown must remove only the torn-down copy stylesheet')
			assert.equal(styleFor(unpackedId).length, 1)
		} finally {
			window.removeEventListener('chatter-labels:teardown', stopLegacy)
			for (const event of ['chatter-labels:teardown', `chatter-labels:teardown:${storeId}`, `chatter-labels:teardown:${unpackedId}`]) {
				window.dispatchEvent(new Event(event))
			}
		}
	})
}

test('refreshes open injectors when tab becomes visible after cooldown and stops on teardown', async t => {
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
	let gistChecks = 0
	const originalFetch = globalThis.fetch
	const originalSyncGet = chrome.storage.sync.get

	chrome.storage.sync.get = async () => ({
		storage: { githubGist: { token: 'token', gistId: 'gist-1' } }
	})
	globalThis.fetch = async url => {
		if (String(url).startsWith('https://api.github.com/gists/')) {
			gistChecks++
			return new Response(JSON.stringify({
				files: {
					'labels.json': { content: '[]' },
					'assignments.json': { content: '[]' }
				}
			}), { status: 200, headers: { ETag: `"v${gistChecks}"` } })
		}
		return originalFetch(url)
	}
	const runtimeId = 'twitch-auto-refresh'

	try {
		chrome.runtime.id = runtimeId
		await import(`../scripts/content/twitch-injector.js?instance=${++sequence}`)
		assert.equal(gistChecks, 1)
		t.mock.timers.tick(60000)
		await Promise.resolve()
		await Promise.resolve()
		assert.equal(gistChecks, 2)
		window.dispatchEvent(new Event(`chatter-labels:teardown:${runtimeId}`))
		t.mock.timers.tick(120000)
		await Promise.resolve()
		assert.equal(gistChecks, 2)
	} finally {
		globalThis.fetch = originalFetch
		chrome.storage.sync.get = originalSyncGet
		window.dispatchEvent(new Event(`chatter-labels:teardown:${runtimeId}`))
	}
})
