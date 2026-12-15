import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import { afterEach, mock, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { TwitchAPI } from '../scripts/twitch/api.js'
import { MainStorage } from '../scripts/storage/main.js'

const { window } = new JSDOM(await readFile(new URL('../pages/options.html', import.meta.url), 'utf8'))

globalThis.document = window.document
const { AssignmentsList, applyAssignmentEdit } = await import('../scripts/options/assignments-list.js')

const flushPendingEdits = async (list, storage, labelId, now = '2026-12-13T12:00:00.000Z') => {
	const edits = list.takePendingEdits()

	await storage.update('assignments', assignments => assignments.map(existing => {
		const edit = existing.label.id == labelId ? edits.get(String(existing.user.id)) : undefined

		return edit === undefined ? existing : applyAssignmentEdit(existing, edit, now)
	}))
}

afterEach(() => {
	mock.restoreAll()
	document.querySelectorAll('body > .assignments').forEach(element => element.remove())
})

test('adds a shared comment, edits and clears it while preserving dates and other assignments', async () => {
	const label = { id: 'friend', name: 'Friend' }
	const fragment = document.querySelector('template#label').content.cloneNode(true)
	const element = fragment.querySelector('.assignments')

	document.body.append(element)
	const storage = {
		assignments: [],
		async set(_key, assignments) {
			this.assignments = assignments
			this.callback(assignments)
		},
		async update(key, updater) {
			await this.set(key, updater(this.assignments))
		},
		subscribe(_key, callback) {
			this.callback = callback
			return () => {}
		}
	}
	const list = new AssignmentsList(element, storage, label, [])

	mock.method(TwitchAPI, 'fetchUsers', async () => [
		{ id: 'one', login: 'one', displayName: 'One' },
		{ id: 'two', login: 'two', displayName: 'Two' }
	])
	element.querySelector('.add-assignments textarea').value = 'one\ntwo'
	assert.equal(element.querySelector('.add-assignments [name="comment"]').type, 'text')
	element.querySelector('.add-assignments [name="comment"]').value = 'Reason <plain text>'
	await storage.set('assignments', await list.takePending())
	list.keepUnknownNicknames()
	assert.equal(element.querySelector('.add-assignments [name="comment"]').value, '')
	assert.deepEqual(storage.assignments.map(assignment => assignment.comment), ['Reason <plain text>', 'Reason <plain text>'])
	const assignedAt = storage.assignments[0].assignedAt
	const saveComment = async value => {
		const input = element.querySelector('li input[name="comment"]')

		input.value = value
		input.dispatchEvent(new window.Event('input', { bubbles: true }))
		await flushPendingEdits(list, storage, label.id)
		await setImmediate()
	}

	assert.equal(element.querySelector('li button[type="submit"]'), null)
	assert.equal(element.querySelector('li input[name="comment"]').value, 'Reason <plain text>')
	assert.equal(element.querySelector('li details').open, true)
	await saveComment('Changed')
	assert.equal(storage.assignments[0].comment, 'Changed')
	assert.equal(storage.assignments[0].assignedAt, assignedAt)
	assert.equal(storage.assignments[1].comment, 'Reason <plain text>')
	await saveComment('')
	assert.equal(storage.assignments[0].comment, '')
	assert.equal(element.querySelector('li details').open, false)
	assert.equal(element.querySelectorAll('li details')[1].open, true)
})

const setupEditors = async () => {
	globalThis.chrome = {
		storage: { onChanged: { addListener() {} }, local: { async set() {} } }
	}
	const labels = ['friend', 'other'].map(id => ({ id, name: id, icon: '', enabled: true }))
	const provider = {
		data: {
			labels,
			assignments: labels.flatMap(label => ['one', 'two'].map((userId, index) => ({
				userId,
				username: userId,
				login: userId,
				labelId: label.id,
				assignedAt: `2026-11-0${3 - index}T00:00:00Z`,
				comment: `Original ${userId}`
			})))
		},
		async get() {
			return this.data
		},
		async set(key, value) {
			this.data[key] = value
		}
	}
	const storage = new MainStorage(provider)
	const assignments = await storage.get('assignments')
	const lists = []
	const elements = labels.map(label => {
		const element = document.querySelector('template#label').content.cloneNode(true).querySelector('.assignments')

		document.body.append(element)
		lists.push(new AssignmentsList(element, storage, label, assignments))
		return element
	})
	const field = (list, row) => elements[list].querySelectorAll('li input[name="comment"]')[row]

	return { storage, provider, elements, lists, labels, field }
}

test('preserves drafts, focus and expanded state when other assignments update or sort order changes', async () => {
	const { storage, elements, field } = await setupEditors()
	const draft = field(0, 1)

	draft.value = 'Draft two'
	draft.focus()
	await storage.update('assignments', assignments => assignments.map(assignment => {
		return assignment.label.id === 'friend' && assignment.user.id === 'one'
			? new assignment.constructor({ ...assignment, comment: 'Saved one' })
			: assignment
	}))
	await setImmediate()
	assert.equal(field(0, 0).value, 'Saved one')
	assert.equal(field(0, 1), draft)
	assert.equal(draft.value, 'Draft two')
	assert.equal(document.activeElement, draft)
	const details = draft.closest('details')

	details.open = false
	elements[0].querySelector('select').value = 'date'
	elements[0].querySelector('select').dispatchEvent(new window.Event('change'))
	assert.equal(field(0, 0), draft)
	assert.equal(field(0, 0).value, 'Draft two')
	assert.equal(details.open, false)
})

test('updates clean comments from storage while preserving local drafts and removes deleted rows', async () => {
	const { storage, field, elements } = await setupEditors()
	const draft = field(0, 1)

	draft.value = 'Local draft'
	await storage.update('assignments', assignments => assignments.map(assignment => {
		return new assignment.constructor({ ...assignment, comment: 'Remote comment' })
	}))
	assert.equal(field(0, 0).value, 'Remote comment')
	assert.equal(field(0, 1).value, 'Local draft')
	assert.equal(field(1, 0).value, 'Remote comment')
	await storage.update('assignments', assignments => assignments.filter(assignment => assignment.user.id !== 'two'))
	assert.equal(draft.isConnected, false)
	assert.equal(elements[0].querySelectorAll('li').length, 1)
	assert.equal(elements[1].querySelectorAll('li').length, 1)
})

test('preserves concurrent remote assignments when adding or deleting in AssignmentsList', async () => {
	const { provider, elements } = await setupEditors()

	mock.method(TwitchAPI, 'fetchUsers', async () => [{ id: 'three', login: 'three', displayName: 'Three' }])
	provider.data.assignments.push({
		userId: 'from-tv',
		username: 'FromTV',
		login: 'fromtv',
		labelId: 'friend',
		assignedAt: '2026-11-05T00:00:00Z',
		comment: 'TV'
	})
	elements[0].querySelector('.add-assignments textarea').value = 'three'
	elements[0].querySelector('.add-assignments').dispatchEvent(new window.Event('submit', { cancelable: true }))
	await setImmediate()
	assert.ok(provider.data.assignments.some(item => item.userId === 'from-tv'))
	assert.ok(provider.data.assignments.some(item => item.userId === 'three' && item.labelId === 'friend'))

	const dialog = document.querySelector('dialog.confirm')

	dialog.showModal = () => {
		dialog.open = true
	}
	dialog.close = () => {
		dialog.open = false
		dialog.dispatchEvent(new window.Event('close'))
	}
	provider.data.assignments.push({
		userId: 'from-tv-2',
		username: 'FromTV2',
		login: 'fromtv2',
		labelId: 'friend',
		assignedAt: '2026-11-06T00:00:00Z',
		comment: ''
	})
	const removeButton = [...elements[0].querySelectorAll('li')].find(
		row => row.querySelector('.username').textContent === 'one'
	).querySelector('button.delete-assignment')

	removeButton.click()
	await setImmediate()
	dialog.returnValue = 'ok'
	dialog.close()
	await setImmediate()
	assert.equal(provider.data.assignments.some(item => item.userId === 'one' && item.labelId === 'friend'), false)
	assert.equal(provider.data.assignments.some(item => item.userId === 'from-tv-2' && item.labelId === 'friend'), true)
})

test('suggests existing comments for the current label in both add and edit fields', async () => {
	const friend = { id: 'friend', name: 'Friend' }
	const other = { id: 'other', name: 'Other' }
	const fragment = document.querySelector('template#label').content.cloneNode(true)
	const element = fragment.querySelector('.assignments')

	document.body.append(element)
	const storage = {
		assignments: [
			{ user: { id: '1', username: 'One', login: 'one' }, label: friend, assignedAt: '2026-12-01T00:00:00Z', comment: 'Stream friend' },
			{ user: { id: '2', username: 'Two', login: 'two' }, label: other, assignedAt: '2026-12-02T00:00:00Z', comment: 'Other label note' }
		],
		subscribe() {
			return () => {}
		}
	}
	const list = new AssignmentsList(element, storage, friend, storage.assignments)
	const addComment = element.querySelector('.add-assignments input[name="comment"]')
	const addMenu = element.querySelector('.add-assignments menu.comment-suggestions')

	assert.equal(addComment.autocomplete, 'off')
	addComment.dispatchEvent(new window.Event('focus'))
	assert.deepEqual(Array.from(addMenu.children, item => item.textContent), ['Stream friend'])

	list.label = other
	addComment.dispatchEvent(new window.Event('focus'))
	assert.deepEqual(Array.from(addMenu.children, item => item.textContent), ['Other label note'])

	const rowComment = element.querySelector('li input[name="comment"]')
	const rowMenu = element.querySelector('li menu.comment-suggestions')

	assert.equal(rowComment.autocomplete, 'off')
	rowComment.value = ''
	rowComment.dispatchEvent(new window.Event('focus'))
	assert.deepEqual(Array.from(rowMenu.children, item => item.textContent), ['Other label note'])
})

test('renders assignment channel when present and hides it when absent', () => {
	const element = document.querySelector('template#label').content.cloneNode(true).querySelector('.assignments')

	document.body.append(element)
	const friend = { id: 'friend', name: 'Friend' }
	const storage = {
		assignments: [
			{
				user: { id: '1', username: 'One', login: 'one', formattedUsername: 'One' },
				label: friend,
				assignedAt: '2026-12-01T00:00:00Z',
				formattedAssignedAt: '01.12.2026',
				formattedChannel: 'forsen',
				comment: ''
			},
			{
				user: { id: '2', username: 'Two', login: 'two', formattedUsername: 'Two' },
				label: friend,
				assignedAt: '2026-12-02T00:00:00Z',
				formattedAssignedAt: '02.12.2026',
				formattedChannel: '',
				comment: ''
			}
		],
		subscribe() {
			return () => {}
		}
	}

	new AssignmentsList(element, storage, friend, storage.assignments)

	const channels = Array.from(element.querySelectorAll('li .assigned-channel'))

	assert.equal(channels[0].textContent, 'on @forsen')
	assert.equal(channels[0].querySelector('strong').textContent, '@forsen')
	assert.equal(channels[0].hidden, false)
	assert.equal(channels[1].querySelector('strong').textContent, '')
	assert.equal(channels[1].hidden, true)
})

test('splits active and removed count, renders status markers, and edits faded/removed fields in row form', async () => {
	const { Assignment } = await import('../scripts/models/assignment.js')
	const { User } = await import('../scripts/models/user.js')
	const label = { id: 'offensive', name: 'Offensive' }
	const element = document.querySelector('template#label').content.cloneNode(true).querySelector('.assignments')

	document.body.append(element)
	const storage = {
		assignments: [
			new Assignment({
				user: new User({ id: '1', username: 'ActiveUser', login: 'activeuser' }),
				label,
				assignedAt: '2026-12-01T10:00:00Z',
				comment: 'Tentative',
				faded: true
			}),
			new Assignment({
				user: new User({ id: '2', username: 'Amnestied', login: 'amnestied' }),
				label,
				assignedAt: '2026-12-02T10:00:00Z',
				comment: 'Rude',
				channel: { id: '10', login: 'melharucos' },
				faded: false,
				removedAt: '2026-12-10T12:00:00Z',
				removedComment: 'Apologized',
				removedChannel: { id: '20', login: 'forsen' }
			})
		],
		async set(_key, assignments) {
			this.assignments = assignments
			this.callback?.(assignments)
		},
		async update(key, updater) {
			const next = updater(this.assignments)

			await this.set(key, next)
			return next
		},
		subscribe(_key, callback) {
			this.callback = callback
			return () => {}
		}
	}

	const list = new AssignmentsList(element, storage, label, storage.assignments)

	// Counter splits active and removed
	assert.equal(element.querySelector('.count').textContent, '1, +1 removed')

	const rows = [...element.querySelectorAll('li')]

	// Row 0: ActiveUser (faded)
	assert.equal(rows[0].classList.contains('faded'), true)
	assert.equal(rows[0].classList.contains('removed'), false)
	assert.equal(rows[0].querySelector('.faded-status').hidden, false)
	assert.equal(rows[0].querySelector('.comment-status').hidden, false)
	assert.equal(rows[0].querySelector('.comment-status').title, 'Tentative')
	assert.equal(rows[0].querySelector('.removed-meta').hidden, true)
	assert.equal(rows[0].querySelector('input[name="faded"]').checked, true)
	assert.equal(rows[0].querySelector('input[name="removed"]').checked, false)
	assert.equal(rows[0].querySelector('.removal-comment-field').hidden, true)

	// Row 1: Amnestied (removed, not faded)
	assert.equal(rows[1].classList.contains('removed'), true)
	assert.equal(rows[1].classList.contains('faded'), false)
	assert.equal(rows[1].querySelector('.faded-status').hidden, true)
	assert.equal(rows[1].querySelector('.comment-status').hidden, false)
	assert.equal(rows[1].querySelector('.comment-status').title, 'Rude\nRemoved: Apologized')
	assert.equal(rows[1].querySelector('.removed-meta').hidden, false)
	assert.equal(rows[1].querySelector('.removed-channel strong').textContent, '@forsen')
	assert.equal(rows[1].querySelector('input[name="removed"]').checked, true)
	assert.equal(rows[1].querySelector('.removal-comment-field').hidden, false)
	assert.equal(rows[1].querySelector('input[name="removedComment"]').value, 'Apologized')

	// Toggling Removed on Row 0 resets Faded badge to false and reveals removal reason input
	const row0Removed = rows[0].querySelector('input[name="removed"]')

	row0Removed.checked = true
	row0Removed.dispatchEvent(new window.Event('change', { bubbles: true }))
	assert.equal(rows[0].querySelector('input[name="faded"]').checked, false)
	assert.equal(rows[0].querySelector('.faded-status').hidden, true)
	assert.equal(rows[0].classList.contains('faded'), false)
	assert.equal(rows[0].classList.contains('removed'), true)
	assert.equal(rows[0].querySelector('.removal-comment-field').hidden, false)

	// Removal reason input suggests past removal reasons for this label separately from assignment comments
	const row0RemovedComment = rows[0].querySelector('input[name="removedComment"]')

	row0RemovedComment.dispatchEvent(new window.Event('focus'))
	assert.deepEqual(
		Array.from(rows[0].querySelector('.removal-comment-suggestions').children, item => item.textContent),
		['Apologized']
	)

	row0RemovedComment.value = 'False positive'
	await flushPendingEdits(list, storage, label.id)
	await setImmediate()

	assert.equal(storage.assignments[0].removed, true)
	assert.equal(storage.assignments[0].faded, false)
	assert.equal(storage.assignments[0].removedComment, 'False positive')
	assert.equal(element.querySelector('.count').textContent, '0, +2 removed')

	// Reactivating Row 1 clears removal state and updates count back to '1, +1 removed' -> then reactivating Row 0 -> '2'
	rows[1].querySelector('input[name="removed"]').checked = false
	rows[1].querySelector('input[name="removed"]').dispatchEvent(new window.Event('change', { bubbles: true }))
	await flushPendingEdits(list, storage, label.id)
	await setImmediate()
	assert.equal(storage.assignments[1].removed, false)
	assert.equal(element.querySelector('.count').textContent, '1, +1 removed')

	rows[0].querySelector('input[name="removed"]').checked = false
	rows[0].querySelector('input[name="removed"]').dispatchEvent(new window.Event('change', { bubbles: true }))
	await flushPendingEdits(list, storage, label.id)
	await setImmediate()
	assert.equal(element.querySelector('.count').textContent, '2')

	// Commentless row with faded=true auto-opens details to show checkbox, and collapses once faded is cleared
	await storage.set('assignments', [
		new Assignment({
			user: new User({ id: '3', username: 'QuietFaded', login: 'quietfaded' }),
			label,
			assignedAt: '2026-12-03T10:00:00Z',
			faded: true
		})
	])
	const quietRow = element.querySelector('li')

	assert.equal(quietRow.querySelector('details').open, true)
	assert.equal(quietRow.querySelector('.comment-status').hidden, true)
	quietRow.querySelector('input[name="comment"]').value = 'Draft note'
	quietRow.querySelector('input[name="comment"]').dispatchEvent(new window.Event('input', { bubbles: true }))
	assert.equal(quietRow.querySelector('.comment-status').hidden, false)
	assert.equal(quietRow.querySelector('.comment-status').title, 'Draft note')
	quietRow.querySelector('input[name="comment"]').value = ''
	quietRow.querySelector('input[name="comment"]').dispatchEvent(new window.Event('input', { bubbles: true }))
	assert.equal(quietRow.querySelector('.comment-status').hidden, true)
	assert.equal(quietRow.querySelector('.comment-status').hasAttribute('title'), false)
	quietRow.querySelector('input[name="faded"]').checked = false
	quietRow.querySelector('input[name="faded"]').dispatchEvent(new window.Event('change', { bubbles: true }))
	assert.equal(quietRow.querySelector('.faded-status').hidden, true)
	await flushPendingEdits(list, storage, label.id)
	await setImmediate()
	assert.equal(quietRow.querySelector('details').open, false)
})
