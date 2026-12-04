import assert from 'node:assert/strict'
import { test } from 'node:test'

test('restarts supported tabs with the appropriate page bridge without global CSS injection', async () => {
	const calls = []
	let onInstalled
	let query
	let onMessage

	globalThis.chrome = {
		runtime: {
			id: 'own-extension',
			onMessage: { addListener(listener) {
				onMessage = listener
			} },
			onUserScriptMessage: { addListener() {} },
			onUserScriptConnect: { addListener() {} },
			onInstalled: {
				addListener(listener) {
					onInstalled = listener
				}
			}
		},
		tabs: { query: async options => {
			query = options
			return [{ id: 1, url: 'https://www.twitch.tv/one' },
				{ id: 2, url: 'https://www.twitch.tv/two' },
				{ id: 3, url: 'https://lurkology.com/logs' }]
		} },
		scripting: {
			async insertCSS(options) {
				calls.push(['css', options])
			},
			async executeScript(options) {
				calls.push(['script', options])
				if (options.target.tabId === 1) throw new Error('Discarded tab')
			}
		}
	}
	await import('../scripts/service-worker.js')
	await onInstalled()
	assert.deepEqual(query.url, ['https://*.twitch.tv/*', 'https://lurkology.com/*'])
	assert.deepEqual(calls, [
		['script', { target: { tabId: 1 }, files: ['scripts/content/loader.js'] }],
		['script', { target: { tabId: 2 }, files: ['scripts/content/loader.js'] }],
		['script', { target: { tabId: 3 }, world: 'MAIN', files: ['scripts/content/page/lurkology-user-id.js'] }],
		['script', { target: { tabId: 3 }, files: ['scripts/content/loader.js'] }]
	])
	chrome.userScripts = {
		execute() {},
		async getScripts() {
			throw new Error('Access denied')
		}
	}
	const status = await new Promise(resolve => {
		assert.equal(onMessage({ type: 'user-scripts-status' }, {}, resolve), true)
	})

	assert.equal(status.enabled, false)
	assert.match(status.message, /Allow user scripts/)
	let opened

	chrome.tabs.create = async options => {
		opened = options
	}
	const response = await new Promise(resolve => {
		assert.equal(onMessage({ type: 'open-user-scripts-settings', url: 'https://untrusted.example' }, {}, resolve), true)
	})

	assert.equal(response.ok, true)
	assert.deepEqual(opened, { url: 'chrome://extensions/?id=own-extension' })
})
