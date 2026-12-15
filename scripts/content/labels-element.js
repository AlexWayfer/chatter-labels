import { CommentAutocomplete } from '../comment-autocomplete.js'
import { logger } from '../logger.js'
import { Assignment } from '../models/assignment.js'
import { getCommentSuggestions } from '../models/comment-suggestions.js'
import { UserScriptsNotice } from './user-scripts-notice.js'

const
	fetchResult = await fetch(chrome.runtime.getURL('pages/content/labels.html')),
	templatesHTML = await fetchResult.text(),
	parser = new DOMParser(),
	templatesDocument = parser.parseFromString(templatesHTML, 'text/html'),
	elementTemplate = templatesDocument.querySelector('template#chatter-labels'),
	labelElementTemplate = templatesDocument.querySelector('template#label-fieldset')

function mergeSameChannel(existingChannel, resolvedChannel) {
	if (!existingChannel || !resolvedChannel) return existingChannel

	if (
		existingChannel.id &&
		resolvedChannel.id &&
		String(existingChannel.id) === String(resolvedChannel.id) &&
		resolvedChannel.login &&
		existingChannel.login !== resolvedChannel.login
	) {
		return { id: existingChannel.id, login: resolvedChannel.login }
	}

	if (
		!existingChannel.id &&
		existingChannel.login &&
		existingChannel.login === resolvedChannel.login &&
		resolvedChannel.id
	) {
		return resolvedChannel
	}

	return existingChannel
}

export class LabelsElement {
	#user
	#source
	#channel = null
	#channelPromise = null
	#mainStorage
	#labels
	#assignments
	#subscriptions
	#formElement
	#submitButtonElement
	#formFieldsetsElement
	#saving = false
	#savedTimeoutId = null
	#checks = new Map()
	#commentAutocompletes = []
	#destroyed = false
	#scriptAccess
	#scriptAccessEnabled = null
	#scriptAccessRequested = false

	static async create(user, mainStorage, source = null, channel = null) {
		const
			labels = await mainStorage.get('labels'),
			assignments = await this.#syncUser(
				user,
				mainStorage,
				await mainStorage.get('assignments')
			)

		return new this(user, mainStorage, labels, assignments, source, channel)
	}

	static async #syncUser(user, mainStorage, assignments) {
		if (!assignments.some(
			assignment => assignment.user.id == user.id && !assignment.user.equals(user)
		)) {
			return assignments
		}

		const applySync = currentAssignments => {
			if (!currentAssignments.some(
				assignment => assignment.user.id == user.id && !assignment.user.equals(user)
			)) {
				return undefined
			}

			return currentAssignments.map(assignment => {
				return assignment.user.id == user.id
					? new Assignment({ ...assignment, user })
					: assignment
			})
		}

		if (typeof mainStorage.update === 'function') {
			return mainStorage.update('assignments', applySync)
		}

		const updatedAssignments = applySync(assignments) ?? assignments

		await mainStorage.set('assignments', updatedAssignments)

		return updatedAssignments
	}

	constructor(user, mainStorage, labels, assignments, source = null, channel = null) {
		this.#user = user
		this.#source = source
		if (channel && typeof channel.then === 'function') {
			const pending = channel.then(
				value => {
					if (this.#channelPromise === pending) {
						this.#channel = value ?? null
						this.#channelPromise = null
					}
					return this.#channel
				},
				() => {
					if (this.#channelPromise === pending) this.#channelPromise = null
					return null
				}
			)

			this.#channelPromise = pending
		} else {
			this.#channel = channel ?? null
		}
		this.#mainStorage = mainStorage
		this.#labels = labels
		this.#assignments = assignments

		this.#createElement()
		this.#renderLabels()

		this.#subscribe()
	}

	#subscribe() {
		this.#subscriptions = [
			this.#mainStorage.subscribe('labels', labels => {
				this.#labels = labels
				this.#renderLabels()
			}),
			this.#mainStorage.subscribe('assignments', assignments => {
				this.#assignments = assignments
				this.#renderLabels()
			})
		]
	}

	unsubscribe() {
		this.#destroyed = true
		clearTimeout(this.#savedTimeoutId)
		this.#savedTimeoutId = null
		this.#scriptAccess.destroy()
		this.#destroyCommentAutocompletes()
		this.#checks.clear()
		this.#subscriptions.forEach(subscription => subscription())
	}

	#destroyCommentAutocompletes() {
		for (const autocomplete of this.#commentAutocompletes) autocomplete.destroy()
		this.#commentAutocompletes = []
	}

	#renderLabels() {
		for (const fieldset of this.#formFieldsetsElement.children) {
			const check = this.#checks.get(fieldset.querySelector('[name="label"]').value)

			if (check) check.messagesOpen = fieldset.querySelector('.check-messages').open
		}
		for (const [id, check] of this.#checks) {
			if (!this.#labels.some(label => label.id === id && label.script === check.script)) this.#checks.delete(id)
		}
		this.#destroyCommentAutocompletes()
		this.#formFieldsetsElement.replaceChildren()

		logger.debug('renderLabels this.#assignments = ', this.#assignments)

		this.#labels.forEach(label => {
			this.#createLabelElement(
				label,
				this.#assignments.find(
					assignment => assignment.user.id == this.#user.id && assignment.label.id == label.id
				)
			)
		})
		if (!this.#labels.some(label => label.script?.trim())) this.#scriptAccess.hide()
		else if (this.#scriptAccessRequested) this.refreshScriptAccess()
	}

	refreshScriptAccess() {
		this.#scriptAccessRequested = true
		if (this.#labels.some(label => label.script?.trim())) return this.#scriptAccess.refresh()
		this.#scriptAccess.hide()
		return Promise.resolve()
	}

	#createElement() {
		this.element = document.importNode(elementTemplate.content, true).firstElementChild
		if (chrome.runtime?.id) this.element.dataset.chatterLabelsExt = chrome.runtime.id

		this.#formElement = this.element.querySelector('form')
		this.#submitButtonElement = this.#formElement.querySelector('button[type="submit"]')
		this.#formElement.addEventListener('submit', event => {
			event.preventDefault()

			this.#save()
		})
		const resetSaved = () => this.#setSaved(false)
		this.#formElement.addEventListener('input', resetSaved)
		this.#formElement.addEventListener('change', resetSaved)

		this.#formFieldsetsElement = this.#formElement.querySelector('.fieldsets')
		this.#scriptAccess = new UserScriptsNotice(this.element.querySelector('.user-scripts-notice'), enabled => {
			this.#scriptAccessEnabled = enabled
			for (const fieldset of this.#formFieldsetsElement.children) {
				this.#renderCheck(fieldset, this.#checks.get(fieldset.querySelector('[name="label"]').value))
			}
		})
		this.element.querySelector('.configure').addEventListener('click', event => {
			event.preventDefault()
			chrome.runtime.sendMessage({ type: 'open-options' })
		})
	}

	#createLabelElement(label, assignment) {
		const
			labelElement = labelElementTemplate.content.cloneNode(true),
			checkboxElement = labelElement.querySelector('input[name="label"]'),
			detailsElement = labelElement.querySelector('.assignment-details'),
			commentElement = labelElement.querySelector('input[name="comment"]'),
			fadedElement = labelElement.querySelector('input[name="faded"]'),
			removedElement = labelElement.querySelector('input[name="removed"]'),
			removalDetailsElement = labelElement.querySelector('.removal-details'),
			removedCommentElement = labelElement.querySelector('input[name="removedComment"]'),
			iconElement = labelElement.querySelector('.icon'),
			nameElement = labelElement.querySelector('.name')

		checkboxElement.value = label.id
		checkboxElement.checked = !!assignment
		fadedElement.checked = Boolean(assignment?.faded)
		removedElement.checked = Boolean(assignment?.removedAt)
		commentElement.value = assignment?.comment ?? ''
		removedCommentElement.value = assignment?.removedComment ?? ''

		iconElement.src = label.icon
		nameElement.textContent = label.name

		const commentAutocomplete = new CommentAutocomplete(
			commentElement,
			labelElement.querySelector('.comment-suggestions'),
			query => getCommentSuggestions(this.#assignments, label.id, query)
		)
		const removedCommentAutocomplete = new CommentAutocomplete(
			removedCommentElement,
			labelElement.querySelector('.removal-comment-suggestions'),
			query => getCommentSuggestions(this.#assignments, label.id, query, { removed: true })
		)

		this.#commentAutocompletes.push(commentAutocomplete, removedCommentAutocomplete)

		const metaElement = labelElement.querySelector('.assignment-meta')
		const channelElement = labelElement.querySelector('.assigned-channel')
		const channel = assignment?.formattedChannel ?? ''

		labelElement.querySelector('.assigned-at').textContent = assignment?.formattedAssignedAt ?? ''
		channelElement.querySelector('strong').textContent = channel ? `@${channel}` : ''
		channelElement.hidden = !channel

		const removalMetaElement = labelElement.querySelector('.removal-meta')
		const removedChannelElement = labelElement.querySelector('.removed-channel')
		const removedChannel = assignment?.formattedRemovedChannel ?? ''

		labelElement.querySelector('.removed-at').textContent = assignment?.formattedRemovedAt ?? ''
		removedChannelElement.querySelector('strong').textContent = removedChannel ? `@${removedChannel}` : ''
		removedChannelElement.hidden = !removedChannel

		const syncState = () => {
			const checked = checkboxElement.checked
			const removed = checked && removedElement.checked

			checkboxElement.disabled = this.#saving
			metaElement.hidden = !(checked && assignment)
			detailsElement.hidden = !checked
			commentElement.parentElement.hidden = !checked
			commentElement.disabled = this.#saving || !checked
			fadedElement.disabled = this.#saving || !checked
			removedElement.disabled = this.#saving || !checked
			removalDetailsElement.hidden = !removed
			removalMetaElement.hidden = !(removed && assignment?.removedAt)
			removedCommentElement.disabled = this.#saving || !removed
			iconElement.classList.toggle('faded', checked && fadedElement.checked)
			nameElement.classList.toggle('removed', removed)

			if (!checked) commentAutocomplete.close()
			if (!removed) removedCommentAutocomplete.close()
		}

		syncState()
		checkboxElement.addEventListener('change', syncState)
		fadedElement.addEventListener('change', syncState)
		removedElement.addEventListener('change', () => {
			fadedElement.checked = false
			syncState()
		})

		const fieldset = labelElement.querySelector('fieldset')

		fieldset.querySelector('.chatter-labels-check').hidden = !label.script?.trim()
		fieldset.querySelector('.check-label').addEventListener('click', () => this.#check(label))
		fieldset.querySelector('.cancel-check').addEventListener('click', () => this.#cancelCheck(label))
		fieldset.querySelector('.check-messages').addEventListener('toggle', event => {
			const check = this.#checks.get(label.id)

			if (check && !event.currentTarget.hidden) check.messagesOpen = event.currentTarget.open
		})
		this.#renderCheck(fieldset, this.#checks.get(label.id))

		this.#formFieldsetsElement.append(labelElement)
	}

	#renderCheck(fieldset, check) {
		const button = fieldset.querySelector('.check-label')

		button.disabled = this.#saving || this.#scriptAccessEnabled === false || check?.running === true
		if (check?.running) {
			const { progress } = check

			button.textContent = progress
				? `${progress.request}/${progress.total}`
				: 'Checking...'
		} else {
			button.textContent = check?.completed || check?.error ? 'Retry' : 'Check'
		}
		button.title = check?.running && check.progress ? `Request ${check.progress.request}/${check.progress.total}` : ''
		button.setAttribute('aria-busy', String(check?.running === true))
		const cancel = fieldset.querySelector('.cancel-check')
		const counts = check?.running && check.progress
			? `${check.progress.count} of ${check.progress.checked} candidates`
			: ''

		cancel.hidden = !check?.running
		cancel.disabled = !!check?.cancelling
		cancel.textContent = check?.cancelling ? 'Stopping...' : 'Stop'
		const result = fieldset.querySelector('.check-result')

		result.hidden = !check?.cancelError && !counts && (!check?.completed && !check?.error && !check?.cancelled)
		const text = check?.cancelError ?? (counts || check?.text || '')

		if (result.textContent !== text) result.textContent = text
		result.classList.toggle('error', !!(check?.error || check?.cancelError))
		const details = fieldset.querySelector('.check-messages')
		const messages = check?.messages ?? []
		const list = details.querySelector('ol')

		details.hidden = messages.length === 0
		details.open = !details.hidden && !!check.messagesOpen
		details.querySelector('summary').textContent = `Messages (${messages.length})`
		list.replaceChildren(...messages.map(message => {
			const item = document.createElement('li')
			const text = document.createElement('p')
			const date = new Date(message.timestamp)

			if (!Number.isNaN(date.getTime())) {
				const time = document.createElement('time')

				time.dateTime = date.toISOString()
				time.textContent = date.toLocaleString()
				if (typeof message.id === 'string' && message.id && (/^\d+$/).test(message.channelId)) {
					const url = new URL('https://lurkology.com/logs')
					const link = document.createElement('a')

					url.search = new URLSearchParams({ c: 'id:' + message.channelId, d: date.toISOString().slice(0, 10) })
					url.hash = encodeURIComponent(message.id)
					link.href = url.href
					link.target = '_blank'
					link.rel = 'noopener noreferrer'
					link.title = 'Open in Lurkology chat'
					link.setAttribute('aria-label', time.textContent + ' — Open in Lurkology chat')
					link.append(time, ' ↗')
					item.append(link)
				} else {
					item.append(time)
				}
			}
			text.textContent = message.text
			item.append(text)
			return item
		}))
	}

	#updateCheck(label) {
		for (const fieldset of this.#formFieldsetsElement.children) {
			if (fieldset.querySelector('[name="label"]').value === label.id) {
				this.#renderCheck(fieldset, this.#checks.get(label.id))
			}
		}
	}

	async #check(label) {
		const previous = this.#checks.get(label.id)

		if (this.#saving || this.#scriptAccessEnabled === false || previous?.running) return
		const requestId = crypto.randomUUID()
		const check = { script: label.script, running: true, requestId }
		const onProgress = (message, sender) => {
			if (message?.type !== 'label-check-progress' || message.requestId !== requestId ||
				sender.id !== chrome.runtime.id || this.#checks.get(label.id) !== check) return
			if (message.sequence > (check.progress?.sequence ?? 0)) {
				check.progress = message
				this.#updateCheck(label)
			}
		}

		this.#checks.set(label.id, check)
		this.#updateCheck(label)
		chrome.runtime.onMessage.addListener(onProgress)
		try {
			const response = await chrome.runtime.sendMessage({
				type: 'run-label-check',
				requestId,
				labelId: label.id,
				user: this.#user,
				source: this.#source,
				pageUrl: this.element.ownerDocument.location.href
			})

			if (!response?.ok) {
				throw Object.assign(new Error(response?.error ?? 'Could not run the check. Reload this page and try again.'), {
					code: response?.code, partial: response?.partial
				})
			}
			const value = response.value

			if (value && typeof value === 'object') {
				check.text = value.text
				check.messages = value.messages
			} else {
				check.text = value === true ? 'Yes' : value === false ? 'No' : value == null ? 'Unknown' : String(value)
			}
			check.completed = true
		} catch (error) {
			if (error.code === 'label-check-cancelled') {
				check.text = error.partial?.text ?? 'Stopped.'
				check.messages = error.partial?.messages ?? []
				check.cancelled = true
			} else if (error.code === 'user-scripts-disabled' && !this.#destroyed && this.#checks.get(label.id) === check) {
				check.text = ''
				await this.refreshScriptAccess()
			} else {
				check.text = `Error: ${error.message}`
				check.error = true
			}
		} finally {
			chrome.runtime.onMessage.removeListener(onProgress)
			check.running = false
			delete check.cancelError
			if (!this.#destroyed && this.#checks.get(label.id) === check) this.#updateCheck(label)
		}
	}

	async #cancelCheck(label) {
		const check = this.#checks.get(label.id)

		if (!check?.running || check.cancelling) return
		check.cancelling = true
		delete check.cancelError
		this.#updateCheck(label)
		try {
			const response = await chrome.runtime.sendMessage({ type: 'cancel-label-check', requestId: check.requestId })

			if (!response?.ok) throw new Error(response?.error ?? 'The extension did not respond.')
		} catch (error) {
			if (!check.running || this.#checks.get(label.id) !== check) return
			check.cancelling = false
			check.cancelError = `Could not cancel the check: ${error.message}`
			this.#updateCheck(label)
		}
	}

	#setSaved(saved) {
		clearTimeout(this.#savedTimeoutId)
		this.#savedTimeoutId = null
		this.#submitButtonElement.classList.toggle('saved', saved)
		this.#submitButtonElement.disabled = this.#saving || saved
		if (saved) {
			this.#savedTimeoutId = setTimeout(() => {
				this.#setSaved(false)
			}, 1500)
		}
	}

	#setSaving(saving) {
		this.#saving = saving
		this.#submitButtonElement.disabled = saving || this.#submitButtonElement.classList.contains('saved')
		this.#submitButtonElement.setAttribute('aria-busy', String(saving))
		this.#formElement.querySelectorAll('input[name="label"]').forEach(checkbox => {
			const fieldset = checkbox.closest('fieldset')
			const removedCheckbox = fieldset.querySelector('input[name="removed"]')

			checkbox.disabled = saving
			fieldset.querySelector('input[name="comment"]').disabled = saving || !checkbox.checked
			fieldset.querySelector('input[name="faded"]').disabled = saving || !checkbox.checked
			removedCheckbox.disabled = saving || !checkbox.checked
			fieldset.querySelector('input[name="removedComment"]').disabled =
				saving || !checkbox.checked || !removedCheckbox.checked
			this.#renderCheck(fieldset, this.#checks.get(checkbox.value))
		})
	}

	async #save() {
		if (this.#saving) return
		this.#setSaved(false)
		this.#setSaving(true)

		try {
			const resolvedChannel = this.#channelPromise ? await this.#channelPromise : this.#channel
			const shownLabelIds = new Set(Array.from(
				this.#formFieldsetsElement.querySelectorAll('input[name="label"]'),
				checkbox => String(checkbox.value)
			))
			const selected = Array.from(
				this.#formElement.querySelectorAll('input[name="label"]:checked'),
				checkbox => {
					const fieldset = checkbox.closest('fieldset')

					return {
						labelId: checkbox.value,
						comment: fieldset.querySelector('input[name="comment"]').value,
						faded: fieldset.querySelector('input[name="faded"]').checked,
						removed: fieldset.querySelector('input[name="removed"]').checked,
						removedComment: fieldset.querySelector('input[name="removedComment"]').value
					}
				}
			)
			const now = new Date().toISOString()
			const mergeAssignments = (currentAssignments, currentLabels) => {
				const kept = currentAssignments.filter(assignment => {
					return assignment.user.id != this.#user.id || !shownLabelIds.has(String(assignment.label.id))
				})
				const newAssignments = []

				for (const { labelId, comment, faded, removed, removedComment } of selected) {
					const label = currentLabels.find(item => item.id == labelId)

					if (!label) continue

					const existing =
						currentAssignments.find(
							assignment => assignment.user.id == this.#user.id && assignment.label.id == labelId
						) ??
						this.#assignments.find(
							assignment => assignment.user.id == this.#user.id && assignment.label.id == labelId
						)
					const channel = existing
						? mergeSameChannel(existing.channel, resolvedChannel)
						: resolvedChannel
					const removedAt = removed
						? existing?.removedAt ?? now
						: null
					const removedChannel = removed
						? existing?.removedAt
							? mergeSameChannel(existing.removedChannel, resolvedChannel)
							: resolvedChannel
						: null

					newAssignments.push(new Assignment({
						user: this.#user,
						label,
						assignedAt: existing?.assignedAt ?? now,
						comment,
						channel,
						faded,
						removedAt,
						removedComment: removed ? removedComment : '',
						removedChannel
					}))
				}

				return [...kept, ...newAssignments]
			}

			if (typeof this.#mainStorage.update === 'function') {
				this.#assignments = await this.#mainStorage.update(
					'assignments',
					(assignments, { labels }) => mergeAssignments(assignments, labels)
				)
			} else {
				this.#assignments = mergeAssignments(this.#assignments, this.#labels)
				logger.debug('save this.#assignments = ', this.#assignments)
				await this.#mainStorage.set('assignments', this.#assignments)
			}
			if (!this.#destroyed) this.#setSaved(true)
		} finally {
			this.#setSaving(false)
		}
	}
}
