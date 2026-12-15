import { CommentAutocomplete } from '../comment-autocomplete.js'
import { Assignment } from '../models/assignment.js'
import { getCommentSuggestions } from '../models/comment-suggestions.js'
import { User } from '../models/user.js'
import { TwitchAPI } from '../twitch/api.js'
import { confirm } from './confirm-dialog.js'
import { Toast } from './toast.js'

export function applyAssignmentEdit(
	existing,
	{ comment, faded, removed, removedComment },
	now = new Date().toISOString()
) {
	return new Assignment({
		...existing,
		comment,
		faded,
		removedAt: removed ? existing.removedAt ?? now : null,
		removedComment: removed ? removedComment : '',
		removedChannel: removed && existing.removedAt ? existing.removedChannel : null
	})
}

export class AssignmentsList {
	#mainStorage
	#element
	#label
	#assignments
	#unsubscribe
	#listElement
	#countElement
	#template
	#toggleAddButton
	#toggleRemoveButton
	#copyButton
	#sortSelect
	#form
	#textarea
	#comment
	#commentAutocomplete
	#toastError
	#copyTimeoutId
	#unknownNicknames = []
	#rows = new Map()

	constructor(element, mainStorage, label, assignments) {
		this.#element = element
		this.#mainStorage = mainStorage
		this.#assignments = assignments

		this.#listElement = element.querySelector('ul')
		this.#countElement = element.querySelector('.count')
		this.#template = element.querySelector('template#assignment')
		this.#toggleAddButton = element.querySelector('button.toggle-add-assignments')
		this.#toggleRemoveButton = element.querySelector('button.toggle-remove-assignments')
		this.#copyButton = element.querySelector('button.copy-assignments')
		this.#sortSelect = element.querySelector('select.sort-assignments')
		this.#form = element.querySelector('form.add-assignments')
		this.#textarea = this.#form.querySelector('textarea')
		this.#comment = this.#form.querySelector('input[name="comment"]')
		this.#commentAutocomplete = new CommentAutocomplete(
			this.#comment,
			this.#form.querySelector('menu.comment-suggestions'),
			query => this.#suggestComments(query)
		)
		this.toastAdded = new Toast(this.#form.querySelector('.added'))
		this.#toastError = new Toast(this.#form.querySelector('.error'))

		this.#toggleAddButton.addEventListener('click', _event => {
			this.#toggleAddButton.classList.toggle('active')
			this.#form.hidden = !this.#form.hidden

			if (this.#form.hidden) {
				this.#textarea.value = ''
				this.#comment.value = ''
				this.#commentAutocomplete.close()
			} else {
				this.#textarea.focus()
			}
		})

		this.#toggleRemoveButton.addEventListener('click', _event => {
			this.#removing = !this.#removing
		})

		this.#copyButton.addEventListener('click', _event => {
			this.#copy()
		})

		this.#sortSelect.addEventListener('change', _event => {
			this.#render()
		})

		this.#form.addEventListener('submit', event => {
			event.preventDefault()

			this.#add()
		})

		this.#unsubscribe = mainStorage.subscribe('assignments', assignments => {
			if (!this.#listElement.isConnected) {
				this.#commentAutocomplete.close()
				this.#unsubscribe()
				return
			}

			this.#assignments = assignments
			this.#render()
		})

		this.label = label
	}

	/** @param {import('../models/label.js').Label | null} newLabel */
	set label(newLabel) {
		if (this.#label?.id != newLabel?.id) {
			this.#rows.clear()
			this.#listElement.replaceChildren()
		}
		this.#label = newLabel
		this.#element.hidden = !newLabel
		this.#render()
	}

	async takePending() {
		this.#unknownNicknames = []

		if (!this.#label) return []

		const nicknames = this.#parseNicknames()

		if (!nicknames.length) return []

		const
			newAssignments = [],
			unknownNicknames = [],
			users = await TwitchAPI.fetchUsers(nicknames)

		for (const [index, nickname] of nicknames.entries()) {
			const user = users[index]

			if (!user) {
				unknownNicknames.push(nickname)
				continue
			}

			if (
				this.#assignments.some(assignment => {
					return assignment.label.id == this.#label.id && assignment.user.id == user.id
				})
			) {
				continue
			}

			newAssignments.push(
				new Assignment({
					user: User.fromTwitch(user),
					label: this.#label,
					assignedAt: new Date().toISOString(),
					comment: this.#comment.value
				})
			)
		}

		this.#unknownNicknames = unknownNicknames

		return newAssignments
	}

	hasPendingChanges() {
		return !!this.#textarea.value.trim() || this.takePendingEdits().size > 0
	}

	takePendingEdits() {
		const updates = new Map()

		for (const row of this.#rows.values()) {
			const edit = this.#readRowEdit(row.element)

			if (
				edit.comment === row.savedComment &&
				edit.faded === row.savedFaded &&
				edit.removed === row.savedRemoved &&
				(edit.removed ? edit.removedComment : '') === row.savedRemovedComment
			) {
				continue
			}
			updates.set(String(row.assignment.user.id), edit)
		}

		return updates
	}

	#readRowEdit(element) {
		return {
			comment: element.querySelector('input[name="comment"]').value,
			faded: element.querySelector('input[name="faded"]').checked,
			removed: element.querySelector('input[name="removed"]').checked,
			removedComment: element.querySelector('input[name="removedComment"]').value
		}
	}

	keepUnknownNicknames() {
		this.#textarea.value = this.#unknownNicknames.join('\n')
		if (!this.#unknownNicknames.length) this.#comment.value = ''

		if (this.#unknownNicknames.length) {
			this.#toastError.show(`Unknown nicknames: ${this.#unknownNicknames.join(', ')}`)
		}
		this.#notifyPendingChange()
	}

	#notifyPendingChange() {
		const EventClass = this.#element.ownerDocument.defaultView?.Event ?? Event

		this.#element.dispatchEvent(new EventClass('assignments-pending-change', { bubbles: true }))
	}

	get #removing() {
		return this.#toggleRemoveButton.classList.contains('active')
	}

	/** @param {boolean} removing */
	set #removing(removing) {
		this.#toggleRemoveButton.classList.toggle('active', removing)
		this.#listElement.querySelectorAll('button.delete-assignment').forEach(button => {
			button.classList.toggle('invisible', !removing)
		})
	}

	#render() {
		if (!this.#label) {
			this.#countElement.textContent = '0'
			this.#copyButton.hidden = true
			this.#sortSelect.hidden = true
			this.#toggleRemoveButton.hidden = true
			this.#removing = false
			return
		}

		const labelAssignments = this.#sort(
			this.#assignments.filter(assignment => assignment.label.id == this.#label.id)
		)
		const removedCount = labelAssignments.filter(assignment => Boolean(assignment.removedAt)).length
		const activeCount = labelAssignments.length - removedCount

		this.#countElement.textContent = removedCount
			? `${activeCount}, +${removedCount} removed`
			: String(activeCount)
		this.#copyButton.hidden = !activeCount
		this.#sortSelect.hidden = !labelAssignments.length
		this.#toggleRemoveButton.hidden = !labelAssignments.length

		const nextRows = new Map()

		for (const [index, assignment] of labelAssignments.entries()) {
			const key = String(assignment.user.id)
			const row = this.#rows.get(key) ?? this.#createRow(assignment)
			const comment = row.element.querySelector('input[name="comment"]')
			const fadedInput = row.element.querySelector('input[name="faded"]')
			const removedInput = row.element.querySelector('input[name="removed"]')
			const removalField = row.element.querySelector('.removal-comment-field')
			const removedComment = row.element.querySelector('input[name="removedComment"]')
			const removed = Boolean(assignment.removedAt)
			const faded = Boolean(assignment.faded)
			const assignmentComment = assignment.comment ?? ''
			const assignmentRemovedComment = assignment.removedComment ?? ''

			row.assignment = assignment
			row.element.querySelector('.username').textContent = assignment.user.formattedUsername
			row.element.querySelector('.assigned-at').textContent = assignment.formattedAssignedAt
			const channelElement = row.element.querySelector('.assigned-channel')
			const channel = assignment.formattedChannel

			channelElement.querySelector('strong').textContent = channel ? `@${channel}` : ''
			channelElement.hidden = !channel

			const removedChannelElement = row.element.querySelector('.removed-channel')
			const removedChannel = assignment.formattedRemovedChannel ?? ''

			row.element.querySelector('.removed-at').textContent = assignment.formattedRemovedAt ?? ''
			removedChannelElement.querySelector('strong').textContent = removedChannel ? `@${removedChannel}` : ''
			removedChannelElement.hidden = !removedChannel

			const shouldOpen = Boolean(assignmentComment || assignmentRemovedComment || faded || removed)
			const savedChanged =
				row.savedComment !== assignmentComment ||
				row.savedRemovedComment !== assignmentRemovedComment ||
				row.savedFaded !== faded ||
				row.savedRemoved !== removed

			if (comment.value === row.savedComment) comment.value = assignmentComment
			if (fadedInput.checked === row.savedFaded) fadedInput.checked = faded
			if (removedInput.checked === row.savedRemoved) {
				removedInput.checked = removed
				removalField.hidden = !removed
			}
			if (
				removedComment.value === row.savedRemovedComment ||
				!removed && !removedInput.checked
			) {
				removedComment.value = assignmentRemovedComment
			}
			row.syncStatus()
			if (
				savedChanged &&
				comment.value === assignmentComment &&
				removedComment.value === assignmentRemovedComment &&
				fadedInput.checked === faded &&
				removedInput.checked === removed
			) {
				row.element.querySelector('details').open = shouldOpen
			}

			row.savedComment = assignmentComment
			row.savedFaded = faded
			row.savedRemoved = removed
			row.savedRemovedComment = assignmentRemovedComment
			comment.setAttribute('aria-label', `Comment for ${assignment.user.formattedUsername} (optional)`)
			removedComment.setAttribute('aria-label', `Removal reason for ${assignment.user.formattedUsername} (optional)`)
			nextRows.set(key, row)
			const current = this.#listElement.children[index]

			if (current !== row.element) this.#listElement.insertBefore(row.element, current ?? null)
		}
		for (const [key, row] of this.#rows) {
			if (!nextRows.has(key)) row.element.remove()
		}
		this.#rows = nextRows

		this.#removing = !this.#toggleRemoveButton.hidden && this.#removing

		this.#listElement.classList.toggle(
			'scrollable',
			this.#listElement.scrollHeight > this.#listElement.clientHeight
		)
		this.#notifyPendingChange()
	}

	#createRow(assignment) {
		const element = document.importNode(this.#template.content, true).querySelector('li')
		const removed = Boolean(assignment.removedAt)
		const faded = Boolean(assignment.faded)
		const row = {
			element,
			assignment,
			savedComment: assignment.comment ?? '',
			savedFaded: faded,
			savedRemoved: removed,
			savedRemovedComment: assignment.removedComment ?? ''
		}
		const fields = element.querySelector('.assignment-fields')
		const commentInput = fields.querySelector('input[name="comment"]')
		const fadedInput = fields.querySelector('input[name="faded"]')
		const removedInput = fields.querySelector('input[name="removed"]')
		const removalField = fields.querySelector('.removal-comment-field')
		const removedCommentInput = fields.querySelector('input[name="removedComment"]')
		const fadedStatus = element.querySelector('.faded-status')
		const commentStatus = element.querySelector('.comment-status')
		const removedMeta = element.querySelector('.removed-meta')

		row.syncStatus = () => {
			const commentText = commentInput.value.trim()
			const removalText = removedInput.checked ? removedCommentInput.value.trim() : ''
			const tooltip = [commentText, removalText ? `Removed: ${removalText}` : '']
				.filter(Boolean)
				.join('\n')

			element.classList.toggle('faded', fadedInput.checked)
			element.classList.toggle('removed', removedInput.checked)
			fadedStatus.hidden = !fadedInput.checked
			commentStatus.hidden = !tooltip
			if (tooltip) {
				commentStatus.title = tooltip
			} else {
				commentStatus.removeAttribute('title')
			}
			removedMeta.hidden = !(removedInput.checked && Boolean(row.assignment.removedAt))
		}

		commentInput.value = row.savedComment
		fadedInput.checked = faded
		removedInput.checked = removed
		removalField.hidden = !removed
		removedCommentInput.value = row.savedRemovedComment
		row.syncStatus()

		new CommentAutocomplete(
			commentInput,
			fields.querySelector('menu.comment-suggestions'),
			query => this.#suggestComments(query)
		)
		const removedAutocomplete = new CommentAutocomplete(
			removedCommentInput,
			fields.querySelector('menu.removal-comment-suggestions'),
			query => this.#suggestComments(query, { removed: true })
		)

		element.querySelector('details').open = Boolean(
			row.savedComment || row.savedRemovedComment || faded || removed
		)
		removedInput.addEventListener('change', () => {
			fadedInput.checked = false
			removalField.hidden = !removedInput.checked
			if (!removedInput.checked) removedAutocomplete.close()
			row.syncStatus()
			this.#notifyPendingChange()
		})
		fadedInput.addEventListener('change', () => {
			row.syncStatus()
			this.#notifyPendingChange()
		})
		fields.addEventListener('input', () => {
			row.syncStatus()
			this.#notifyPendingChange()
		})
		fields.addEventListener('keydown', event => {
			if (
				event.defaultPrevented ||
				event.isComposing ||
				event.key !== 'Enter' ||
				event.target.type !== 'text'
			) return

			const labelsForm = this.#element.closest('.labels')?.querySelector('form[name="labels"]')
			const submitButton = labelsForm?.querySelector('button[type="submit"]')

			if (!labelsForm || submitButton?.disabled) return

			event.preventDefault()
			labelsForm.requestSubmit()
		})
		element.querySelector('button.delete-assignment').addEventListener('click', event => {
			this.#delete(event.currentTarget, row.assignment)
		})
		return row
	}

	#sort(assignments) {
		const sorted = [...assignments]

		switch (this.#sortSelect.value) {
			case 'alphabet': {
				const key = user => user.login || user.username

				sorted.sort((a, b) => key(a.user).localeCompare(
					key(b.user),
					undefined,
					{ sensitivity: 'base' }
				))
				break
			}
			case 'date':
				sorted.sort((a, b) => a.assignedAt.localeCompare(b.assignedAt))
				break
		}

		return sorted
	}

	async #copy() {
		const nicknames = this.#sort(
			this.#assignments.filter(assignment => assignment.label.id == this.#label.id && !assignment.removedAt)
		).map(assignment => assignment.user.login || assignment.user.username)

		try {
			await navigator.clipboard.writeText(nicknames.join('\n'))

			this.#copyButton.classList.add('copied')
			this.#copyButton.disabled = true

			clearTimeout(this.#copyTimeoutId)
			this.#copyTimeoutId = setTimeout(() => {
				this.#copyButton.classList.remove('copied')
				this.#copyButton.disabled = false
			}, 1500)
		} catch (error) {
			this.#toastError.show(error.message)
			throw error
		}
	}

	async #delete(deleteButton, assignment) {
		if (!await confirm(`Delete assignment "${assignment.user.formattedUsername}" from "${assignment.label.name}"?`)) return

		deleteButton.disabled = true
		const filterOut = assignments => assignments.filter(existing => {
			return existing.user.id != assignment.user.id || existing.label.id != assignment.label.id
		})

		try {
			if (typeof this.#mainStorage.update === 'function') {
				await this.#mainStorage.update('assignments', filterOut)
			} else {
				await this.#mainStorage.set('assignments', filterOut(this.#assignments))
			}
		} catch (error) {
			deleteButton.disabled = false
			this.#toastError.show(error)
			throw error
		}
	}

	async #add() {
		const saveButton = this.#form.querySelector('button[type="submit"]')

		saveButton.disabled = true

		try {
			const newAssignments = await this.takePending()

			if (!newAssignments.length) {
				this.keepUnknownNicknames()
				return
			}

			const appendNew = assignments => {
				const additions = newAssignments.filter(candidate => !assignments.some(existing => {
					return existing.label.id == candidate.label.id && existing.user.id == candidate.user.id
				}))

				return [...assignments, ...additions]
			}

			if (typeof this.#mainStorage.update === 'function') {
				this.#assignments = await this.#mainStorage.update('assignments', appendNew)
			} else {
				this.#assignments = appendNew(this.#assignments)
				await this.#mainStorage.set('assignments', this.#assignments)
			}
			this.keepUnknownNicknames()
			this.toastAdded.show()
		} catch (error) {
			this.#toastError.show(error)
			throw error
		} finally {
			saveButton.disabled = false
		}
	}

	#suggestComments(query, options) {
		return this.#label ? getCommentSuggestions(this.#assignments, this.#label.id, query, options) : []
	}

	#parseNicknames() {
		const nicknames = []

		for (const line of this.#textarea.value.split('\n')) {
			const nickname = line.trim().replace(/^@/, '')

			if (!nickname) continue
			if (nicknames.some(existing => existing.toLowerCase() == nickname.toLowerCase())) continue

			nicknames.push(nickname)
		}

		return nicknames
	}
}
