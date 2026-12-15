import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import { afterEach, mock, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { Assignment } from '../scripts/models/assignment.js'
import { scriptExamples } from '../scripts/label-checks/examples.js'
import { TwitchAPI } from '../scripts/twitch/api.js'

const { window } = new JSDOM(await readFile(new URL('../pages/options.html', import.meta.url), 'utf8'))

globalThis.document = window.document
globalThis.window = window
const { LabelsForm } = await import('../scripts/options/labels-form.js')
const { default: Sortable } = await import('../vendor/sortablejs/sortable.js')

test('adds new labels at the top while preserving stored and saved order', async () => {
	const subscriptions = new Map()
	const storage = {
		data: {
			labels: ['First', 'Second'].map(name => ({
				id: name,
				name,
				icon: 'data:image/svg+xml,<svg/>',
				enabled: true,
				script: name === 'First' ? 'return true' : ' \n\t'
			})),
			assignments: []
		},
		async get(key) {
			return this.data[key]
		},
		async set(key, value) {
			this.data[key] = value
			for (const callback of subscriptions.get(key) ?? []) callback(value)
		},
		subscribe(key, callback) {
			const callbacks = subscriptions.get(key) ?? new Set()

			callbacks.add(callback)
			subscriptions.set(key, callbacks)
			return () => callbacks.delete(callback)
		}
	}
	const element = document.querySelector('.labels')
	const motion = new window.EventTarget()

	motion.matches = false
	window.matchMedia = query => {
		assert.equal(query, '(prefers-reduced-motion: reduce)')
		return motion
	}
	const form = new LabelsForm(element, storage, { subscribe() {} })
	const sortable = Sortable.get(element.querySelector('.fieldsets'))

	assert.ok(sortable.option('animation') > 0)
	motion.matches = true
	motion.dispatchEvent(new window.Event('change'))
	assert.equal(sortable.option('animation'), 0)
	motion.matches = false
	motion.dispatchEvent(new window.Event('change'))
	assert.ok(sortable.option('animation') > 0)

	await setImmediate()
	const fieldsets = () => [...element.querySelector('.fieldsets').children]
	const names = () => fieldsets().map(fieldset => fieldset.querySelector('[name="name"]').value)

	assert.deepEqual(names(), ['First', 'Second'])
	for (const [index, fieldset] of fieldsets().entries()) {
		assert.equal(fieldset.querySelector('.label-script').open, false, 'stored scripts start collapsed')
		assert.equal(fieldset.querySelector('.script-status').textContent, index === 0 ? 'Present' : 'Absent')
	}
	const originalFirst = fieldsets()[0]
	const add = element.querySelector('button.add')

	add.click()
	const draft = fieldsets()[0]

	assert.notEqual(draft, originalFirst)
	draft.querySelector('[name="name"]').value = 'New'
	assert.deepEqual(names(), ['New', 'First', 'Second'])
	const draftHandle = draft.querySelector('button.label-drag-handle')
	assert.equal(draftHandle.disabled, false)
	draftHandle.focus()
	draftHandle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End' }))
	assert.deepEqual(names(), ['First', 'Second', 'New'])
	assert.equal(document.activeElement, draftHandle)
	draftHandle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home' }))
	assert.deepEqual(names(), ['New', 'First', 'Second'])
	assert.equal(draft.querySelector('.assignments').hidden, true)
	assert.equal(draft.querySelector('.label-script').open, false)
	assert.equal(draft.querySelector('.script-status').textContent, 'Absent')

	add.click()
	const latest = fieldsets()[0]

	latest.querySelector('[name="name"]').value = 'Latest'
	assert.deepEqual(names(), ['Latest', 'New', 'First', 'Second'])
	latest.querySelector('button.label-drag-handle').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown' }))
	assert.deepEqual(names(), ['New', 'Latest', 'First', 'Second'])
	latest.querySelector('button.delete').click()
	await setImmediate()
	assert.deepEqual(names(), ['New', 'First', 'Second'])

	draft.querySelector('[name="icon"]').value = 'data:image/svg+xml,<svg/>'
	const script = draft.querySelector('textarea[name="script"]')

	assert.ok(script, 'labels have an optional script field')
	const details = draft.querySelector('.label-script')
	const status = draft.querySelector('.script-status')

	details.open = true
	for (const value of ['return false', '', ' \n\t', 'return null']) {
		script.value = value
		script.dispatchEvent(new window.Event('input', { bubbles: true }))
		assert.equal(status.hidden, false, 'both script states remain visible')
		assert.equal(status.textContent, value.trim() ? 'Present' : 'Absent')
		assert.equal(status.classList.contains('primary'), !!value.trim())
		assert.equal(status.classList.contains('surface-variant'), !value.trim())
		assert.equal(details.open, true, 'editing does not change the disclosure state')
	}
	const examples = [...draft.querySelectorAll('.script-example')]

	assert.equal(examples.length, scriptExamples.length)
	for (const [index, example] of examples.entries()) {
		script.value = ''
		script.dispatchEvent(new window.Event('input', { bubbles: true }))
		assert.equal(status.textContent, 'Absent')
		assert.equal(example.querySelector('code').textContent, scriptExamples[index].script)
		example.querySelector('button').click()
		assert.equal(script.value, scriptExamples[index].script)
		assert.equal(status.textContent, 'Present', 'inserting a snippet updates the status')
	}
	const dialog = document.querySelector('dialog.confirm')

	dialog.showModal = () => {
		dialog.open = true
	}
	dialog.close = () => {
		dialog.open = false
		dialog.dispatchEvent(new window.Event('close'))
	}
	const previousScript = script.value

	examples[0].querySelector('button').click()
	assert.equal(dialog.open, true)
	dialog.returnValue = 'cancel'
	dialog.close()
	await setImmediate()
	assert.equal(script.value, previousScript)
	examples[0].querySelector('button').click()
	dialog.returnValue = 'ok'
	dialog.close()
	await setImmediate()
	assert.equal(script.value, scriptExamples[0].script)
	assert.deepEqual(storage.data.labels.map(label => label.name), ['First', 'Second'])
	script.value = 'return await Promise.resolve(user.id === "42")'
	await form._save()
	assert.deepEqual(storage.data.labels.map(label => label.name), ['New', 'First', 'Second'])
	assert.equal(storage.data.labels[0].script, script.value)
	assert.equal(draft.querySelector('.assignments').hidden, false)
	for (const callback of subscriptions.get('labels')) callback(storage.data.labels)
	assert.deepEqual(names(), ['New', 'First', 'Second'])
	assert.equal(fieldsets()[0].querySelector('textarea[name="script"]').value, script.value)
	assert.equal(fieldsets()[0].querySelector('.label-script').open, false)
	assert.equal(fieldsets()[0].querySelector('.script-status').textContent, 'Present')

	for (const callback of subscriptions.get('labels')) callback(storage.data.labels.slice(0, 1))
	const onlyHandle = fieldsets()[0].querySelector('button.label-drag-handle')
	assert.equal(onlyHandle.disabled, true)
	assert.equal(onlyHandle.hidden, false)
	add.click()
	assert.equal(onlyHandle.disabled, false)
	const removing = fieldsets()[0]
	const exit = Promise.withResolvers()

	removing.getAnimations = () => [{ finished: exit.promise }]
	removing.querySelector('button.delete').click()
	await setImmediate()
	assert.equal(removing.isConnected, true)
	assert.equal(removing.inert, true)
	assert.equal(removing.disabled, true)
	assert.equal(onlyHandle.disabled, true)
	assert.equal(element.querySelector('form[name="labels"]').checkValidity(), true)

	exit.resolve()
	await setImmediate()
	assert.equal(removing.isConnected, false)
})

test('keeps unsaved label drafts on external label updates and preserves remote assignments when saving', async () => {
	globalThis.chrome = {
		runtime: { id: 'test' },
		storage: { onChanged: { addListener() {}, removeListener() {} }, local: { async set() {} } }
	}
	const { MainStorage } = await import('../scripts/storage/main.js')
	const remote = {
		labels: [{ id: 'first', name: 'First', icon: 'data:image/svg+xml,<svg/>', enabled: true, script: '' }],
		assignments: []
	}
	const storage = new MainStorage({
		async get() {
			return structuredClone(remote)
		},
		async set(key, value) {
			remote[key] = value
		}
	})
	const container = document.querySelector('.labels').cloneNode(true)
	const submitButton = container.querySelector('form[name="labels"] button[type="submit"]')

	submitButton.classList.remove('saved', 'saving')

	submitButton.disabled = false

	document.body.append(container)
	window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: true })
	const form = new LabelsForm(container, storage, { subscribe() {} })

	try {
		await setImmediate()
		container.querySelector('button.add').click()
		const draft = container.querySelector('.fieldsets fieldset')

		draft.querySelector('[name="name"]').value = 'Draft'
		draft.querySelector('[name="icon"]').value = 'data:image/svg+xml,<svg/>'

		remote.labels.push({ id: 'remote', name: 'Remote', icon: 'data:image/svg+xml,<svg/>', enabled: true, script: '' })
		remote.assignments.push({
			userId: 'tv-user',
			username: 'TVUser',
			login: 'tvuser',
			labelId: 'first',
			assignedAt: '2026-12-01T10:00:00.000Z',
			comment: 'From TV'
		})
		await storage.refresh()
		assert.deepEqual(
			[...container.querySelectorAll('.fieldsets fieldset [name="name"]')].map(input => input.value),
			['Draft', 'First']
		)

		await form._save()
		assert.equal(remote.assignments.some(item => item.userId === 'tv-user' && item.labelId === 'first'), true)
	} finally {
		container.remove()
		storage.destroy?.()
	}
})

afterEach(() => {
	mock.restoreAll()
})

test('saves labels, pending assignments, and edited assignment comments on Ctrl-S', async () => {
	const subscriptions = new Map()
	const storage = {
		data: {
			labels: [{
				id: 'friend',
				name: 'Friend',
				icon: 'data:image/svg+xml,<svg/>',
				enabled: true,
				script: ''
			}],
			assignments: [new Assignment({
				user: { id: 'existing', username: 'Existing', login: 'existing' },
				label: { id: 'friend', name: 'Friend' },
				assignedAt: '2026-12-01T10:00:00.000Z',
				comment: 'Old comment'
			})]
		},
		async get(key) {
			return structuredClone(this.data[key])
		},
		async set(key, value) {
			this.data[key] = value
			for (const callback of subscriptions.get(key) ?? []) callback(value)
		},
		async update(key, updater) {
			const next = updater(await this.get(key))

			await this.set(key, next)
			return next
		},
		subscribe(key, callback) {
			const callbacks = subscriptions.get(key) ?? new Set()

			callbacks.add(callback)
			subscriptions.set(key, callbacks)
			return () => callbacks.delete(callback)
		}
	}
	const container = document.querySelector('.labels').cloneNode(true)
	const submitButton = container.querySelector('form[name="labels"] button[type="submit"]')

	submitButton.classList.remove('saved', 'saving')

	submitButton.disabled = false

	document.body.append(container)
	window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: true })
	mock.method(TwitchAPI, 'fetchUsers', async nicknames => nicknames.map(nickname => ({
		id: nickname,
		login: nickname.toLowerCase(),
		displayName: nickname
	})))

	new LabelsForm(container, storage, { subscribe() {} })

	try {
		await setImmediate()
		const fieldset = container.querySelector('.fieldsets fieldset')

		fieldset.querySelector('input[name="name"]').value = 'Close Friend'
		fieldset.querySelector('input[name="name"]').dispatchEvent(new window.Event('input', { bubbles: true }))
		fieldset.querySelector('.add-assignments textarea').value = 'NewChatter'
		fieldset.querySelector('.add-assignments textarea').dispatchEvent(new window.Event('input', { bubbles: true }))
		fieldset.querySelector('.assignment-comment input[name="comment"]').value = 'Updated comment'
		fieldset.querySelector('.assignment-comment input[name="comment"]').dispatchEvent(new window.Event('input', { bubbles: true }))

		const blockedDialog = document.querySelector('dialog.confirm')

		blockedDialog.open = true
		const blockedEvent = new window.KeyboardEvent('keydown', {
			key: 's',
			code: 'KeyS',
			ctrlKey: true,
			bubbles: true,
			cancelable: true
		})

		document.dispatchEvent(blockedEvent)
		assert.equal(blockedEvent.defaultPrevented, true)
		await setImmediate()
		assert.equal(storage.data.labels[0].name, 'Friend')
		blockedDialog.open = false

		const saveEvent = new window.KeyboardEvent('keydown', {
			key: 'ы',
			code: 'KeyS',
			ctrlKey: true,
			bubbles: true,
			cancelable: true
		})

		document.dispatchEvent(saveEvent)
		assert.equal(saveEvent.defaultPrevented, true)
		await setImmediate()
		await setImmediate()

		assert.equal(storage.data.labels[0].name, 'Close Friend')
		assert.equal(storage.data.assignments.length, 2)
		assert.equal(storage.data.assignments[0].comment, 'Updated comment')
		assert.equal(storage.data.assignments[1].user.login, 'newchatter')
	} finally {
		container.remove()
	}
})

test('disables Save when there are no unsaved changes and enables it on edits', async t => {
	t.mock.timers.enable({ apis: ['setTimeout'] })
	const subscriptions = new Map()
	const storage = {
		data: {
			labels: [{
				id: 'friend',
				name: 'Friend',
				icon: 'data:image/svg+xml,<svg/>',
				enabled: true,
				script: ''
			}],
			assignments: [new Assignment({
				user: { id: 'existing', username: 'Existing', login: 'existing' },
				label: { id: 'friend', name: 'Friend' },
				assignedAt: '2026-12-01T10:00:00.000Z',
				comment: 'Old'
			})]
		},
		async get(key) {
			return structuredClone(this.data[key])
		},
		async set(key, value) {
			this.data[key] = value
			for (const callback of subscriptions.get(key) ?? []) callback(value)
		},
		async update(key, updater) {
			const next = updater(await this.get(key))

			await this.set(key, next)
			return next
		},
		subscribe(key, callback) {
			const callbacks = subscriptions.get(key) ?? new Set()

			callbacks.add(callback)
			subscriptions.set(key, callbacks)
			return () => callbacks.delete(callback)
		}
	}
	const container = document.querySelector('.labels').cloneNode(true)
	const submitButton = container.querySelector('form[name="labels"] button[type="submit"]')

	submitButton.classList.remove('saved', 'saving')

	document.body.append(container)
	window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: true })
	const form = new LabelsForm(container, storage, { subscribe() {} })

	try {
		assert.equal(submitButton.disabled, true)
		await setImmediate()
		assert.equal(submitButton.disabled, true, 'Save stays disabled right after loading')

		const fieldset = container.querySelector('.fieldsets fieldset')
		const nameInput = fieldset.querySelector('input[name="name"]')
		const commentInput = fieldset.querySelector('.assignment-comment input[name="comment"]')

		nameInput.value = 'Edited'
		nameInput.dispatchEvent(new window.Event('input', { bubbles: true }))
		assert.equal(submitButton.disabled, false, 'editing a label field enables Save')

		nameInput.value = 'Friend'
		nameInput.dispatchEvent(new window.Event('input', { bubbles: true }))
		assert.equal(submitButton.disabled, true, 'reverting the edit disables Save again')

		commentInput.value = 'New comment'
		commentInput.dispatchEvent(new window.Event('input', { bubbles: true }))
		assert.equal(submitButton.disabled, false, 'editing an assignment comment enables Save')

		commentInput.value = 'Old'
		commentInput.dispatchEvent(new window.Event('input', { bubbles: true }))
		assert.equal(submitButton.disabled, true, 'reverting the comment disables Save again')

		commentInput.value = 'Saved comment'
		commentInput.dispatchEvent(new window.Event('input', { bubbles: true }))
		assert.equal(submitButton.disabled, false)
		await form._save()
		assert.equal(submitButton.classList.contains('saved'), true)
		assert.equal(submitButton.disabled, true)
		t.mock.timers.tick(1500)
		assert.equal(submitButton.classList.contains('saved'), false)
		assert.equal(submitButton.disabled, true, 'Save stays disabled after Saved! fades when nothing changed')

		container.querySelector('button.add').click()
		assert.equal(submitButton.disabled, false, 'adding a draft label enables Save')
		container.querySelector('.fieldsets fieldset button.delete').click()
		await setImmediate()
		assert.equal(submitButton.disabled, true, 'removing the unsaved draft disables Save again')

		// Toggling assignment faded/removed checkboxes also enables top-level Save and persists via LabelsForm._save()
		const removedCheckbox = fieldset.querySelector('.assignment-comment input[name="removed"]')
		const removedCommentInput = fieldset.querySelector('.assignment-comment input[name="removedComment"]')

		removedCheckbox.checked = true
		removedCheckbox.dispatchEvent(new window.Event('change', { bubbles: true }))
		assert.equal(submitButton.disabled, false, 'toggling assignment Removed enables Save')

		removedCheckbox.checked = false
		removedCheckbox.dispatchEvent(new window.Event('change', { bubbles: true }))
		assert.equal(submitButton.disabled, true, 'reverting assignment Removed disables Save')

		removedCheckbox.checked = true
		removedCheckbox.dispatchEvent(new window.Event('change', { bubbles: true }))
		fieldset.querySelector('.assignment-comment input[name="faded"]').checked = true
		fieldset.querySelector('.assignment-comment input[name="faded"]').dispatchEvent(new window.Event('change', { bubbles: true }))
		removedCommentInput.value = 'Resolved in settings'
		removedCommentInput.dispatchEvent(new window.Event('input', { bubbles: true }))
		await form._save()

		assert.equal(storage.data.assignments[0].removed, true)
		assert.equal(storage.data.assignments[0].faded, true)
		assert.equal(storage.data.assignments[0].removedComment, 'Resolved in settings')
		assert.equal(submitButton.disabled, true)

		t.mock.timers.tick(1500)
		removedCommentInput.value = 'Saved via Enter'
		removedCommentInput.dispatchEvent(new window.Event('input', { bubbles: true }))
		assert.equal(submitButton.disabled, false)
		const enterEvent = new window.KeyboardEvent('keydown', {
			key: 'Enter',
			bubbles: true,
			cancelable: true
		})

		removedCommentInput.dispatchEvent(enterEvent)
		assert.equal(enterEvent.defaultPrevented, true)
		await setImmediate()
		await setImmediate()
		assert.equal(storage.data.assignments[0].removedComment, 'Saved via Enter')
		assert.equal(submitButton.disabled, true)
	} finally {
		container.remove()
	}
})
