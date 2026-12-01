import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { afterEach, mock, test } from 'node:test'
import { MainStorage } from '../scripts/storage/main.js'

const setupChrome = () => {
	const listeners = new Set()
	const localWrites = []

	globalThis.chrome = {
		storage: {
			onChanged: {
				addListener(listener) {
					listeners.add(listener)
				},
				removeListener(listener) {
					listeners.delete(listener)
				}
			},
			local: {
				async set(values) {
					localWrites.push(values)
					const changes = Object.fromEntries(
						Object.entries(values).map(([key, newValue]) => [key, { newValue }])
					)

					for (const listener of [...listeners]) await listener(changes, 'local')
				}
			}
		}
	}

	return { listeners, localWrites }
}

afterEach(() => {
	mock.restoreAll()
})

test('deduplicates concurrent initial loads and broadcasts only changed conditional refreshes', async () => {
	const { localWrites } = setupChrome()
	const calls = []
	let snapshot = {
		labels: [{ id: 'friend', name: 'Friend', icon: 'icon', enabled: true }],
		assignments: []
	}
	const provider = {
		async get(keys, options) {
			calls.push({ keys, options })
			return snapshot
		},
		async set() {}
	}
	const storageA = new MainStorage(provider)
	const storageB = new MainStorage({
		async get() {
			return snapshot
		},
		async set() {}
	})

	try {
		await storageB.get('assignments')
		const [labels, assignments] = await Promise.all([
			storageA.get('labels'),
			storageA.get('assignments')
		])

		assert.equal(calls.length, 1)
		assert.equal(calls[0].options, undefined)
		assert.equal(labels.length, 1)
		assert.equal(assignments.length, 0)

		const labelUpdates = []
		const assignmentUpdates = []
		const peerUpdates = []

		storageA.subscribe('labels', next => labelUpdates.push(next))
		storageA.subscribe('assignments', next => assignmentUpdates.push(next))
		storageB.subscribe('assignments', next => peerUpdates.push(next))

		snapshot = null
		await storageA.refresh()
		assert.equal(calls.at(-1).options?.conditional, true)
		assert.equal(labelUpdates.length, 0)
		assert.equal(assignmentUpdates.length, 0)
		assert.equal(localWrites.length, 0)

		snapshot = {
			labels: [{ id: 'friend', name: 'Friend', icon: 'icon', enabled: true }],
			assignments: [{
				userId: '7',
				username: 'Seven',
				login: 'seven',
				labelId: 'friend',
				assignedAt: '2026-12-01T10:00:00.000Z',
				comment: 'From CustomTV'
			}]
		}
		await storageA.refresh()
		assert.equal(labelUpdates.length, 0)
		assert.equal(assignmentUpdates.length, 1)
		assert.equal(assignmentUpdates[0][0].user.id, '7')
		assert.equal(localWrites.length, 1)
		assert.equal(peerUpdates.length, 1)
		assert.equal(peerUpdates[0][0].comment, 'From CustomTV')
	} finally {
		storageA.destroy?.()
		storageB.destroy?.()
	}
})

test('pulls fresh remote state before applying update', async () => {
	setupChrome()
	const remote = {
		labels: [{ id: 'friend', name: 'Friend', icon: 'icon', enabled: true }],
		assignments: []
	}
	const provider = {
		async get() {
			return structuredClone(remote)
		},
		async set(key, value) {
			remote[key] = value
		}
	}
	const storage = new MainStorage(provider)

	try {
		await storage.get('assignments')
		remote.assignments.push({
			userId: 'customtv-user',
			username: 'CustomTV',
			login: 'customtv',
			labelId: 'friend',
			assignedAt: '2026-12-01T10:00:00.000Z',
			comment: ''
		})

		await storage.update('assignments', (assignments, { labels }) => [
			...assignments,
			new assignments[0].constructor({
				user: { id: 'web-user', username: 'Web', login: 'web' },
				label: labels[0],
				assignedAt: '2026-12-01T10:01:00.000Z',
				comment: ''
			})
		])

		assert.deepEqual(
			remote.assignments.map(entry => entry.userId),
			['customtv-user', 'web-user']
		)
	} finally {
		storage.destroy?.()
	}
})

test('polls every minute while visible, checks on focus after cooldown, and cleans up on destroy', async t => {
	const { listeners } = setupChrome()

	t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
	const doc = new EventTarget()
	const win = new EventTarget()

	doc.visibilityState = 'visible'
	globalThis.document = doc
	globalThis.window = win

	let checks = 0
	let failNext = false
	const remote = {
		labels: [{ id: 'friend', name: 'Friend', icon: 'icon', enabled: true }],
		assignments: []
	}
	const provider = {
		async get(_keys, options) {
			if (options?.conditional) checks++
			if (failNext) {
				failNext = false
				throw new Error('Offline')
			}
			return structuredClone(remote)
		},
		async set() {}
	}
	const storage = new MainStorage(provider)
	const observed = []

	storage.subscribe('assignments', assignments => observed.push(assignments.length))
	await storage.get('assignments')
	storage.startAutoRefresh()

	t.mock.timers.tick(59999)
	await setImmediate()
	assert.equal(checks, 0)

	remote.assignments = [{
		userId: '1',
		username: 'One',
		login: 'one',
		labelId: 'friend',
		assignedAt: '2026-12-01T10:00:00.000Z',
		comment: ''
	}]
	t.mock.timers.tick(1)
	await setImmediate()
	assert.equal(checks, 1)
	assert.deepEqual(observed, [1])

	doc.visibilityState = 'hidden'
	doc.dispatchEvent(new Event('visibilitychange'))
	t.mock.timers.tick(180000)
	await setImmediate()
	assert.equal(checks, 1)

	doc.visibilityState = 'visible'
	doc.dispatchEvent(new Event('visibilitychange'))
	await setImmediate()
	assert.equal(checks, 2)

	t.mock.timers.tick(1000)
	win.dispatchEvent(new Event('focus'))
	await setImmediate()
	assert.equal(checks, 2)

	t.mock.timers.tick(4000)
	win.dispatchEvent(new Event('focus'))
	await setImmediate()
	assert.equal(checks, 3)

	failNext = true
	t.mock.timers.tick(60000)
	await setImmediate()
	assert.equal(checks, 4)
	assert.equal((await storage.get('assignments')).length, 1)

	storage.destroy()
	assert.equal(listeners.size, 0)
	t.mock.timers.tick(120000)
	win.dispatchEvent(new Event('focus'))
	doc.dispatchEvent(new Event('visibilitychange'))
	await setImmediate()
	assert.equal(checks, 4)
})

test('reloads labels when GitHub Gist settings change after initial load', async () => {
	setupChrome()
	let onOptionsChanged
	const optionsStorage = {
		async get() {
			return {}
		},
		subscribe(_key, callback) {
			onOptionsChanged = callback
			return () => {}
		}
	}

	mock.method(globalThis, 'fetch', async url => {
		assert.ok(String(url).endsWith('/connected'))
		return new Response(JSON.stringify({
			files: {
				'labels.json': { content: JSON.stringify([{ id: 'mod', name: 'Mod', icon: 'icon', enabled: true }]) },
				'assignments.json': { content: '[]' }
			}
		}), { status: 200, headers: { ETag: '"v1"' } })
	})

	const storage = await MainStorage.create(optionsStorage)
	const updates = []

	try {
		assert.deepEqual(await storage.get('labels'), [])
		storage.subscribe('labels', labels => updates.push(labels.map(label => label.id)))
		onOptionsChanged({ githubGist: { token: 'token', gistId: 'connected' } })
		await setImmediate()
		assert.deepEqual(updates, [['mod']])
	} finally {
		storage.destroy?.()
	}
})
