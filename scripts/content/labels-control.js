import { LabelsElement } from './labels-element.js'

const response = await fetch(chrome.runtime.getURL('pages/content/labels-control.html'))
const templates = new DOMParser().parseFromString(await response.text(), 'text/html')
const cloneTemplate = id => templates.getElementById(id).content.firstElementChild.cloneNode(true)
let nextId = 0

const DRAG_THRESHOLD = 4
const INTERACTIVE_SELECTOR = 'a, button, input, textarea, select, label, summary'

export class LabelsControl {
	#user
	#editor
	#summary
	#labels
	#assignments
	#subscriptions = []
	#onKeyDown
	#drag = null

	static async create(user, mainStorage, source = null, channel = null) {
		const editor = await LabelsElement.create(user, mainStorage, source, channel)

		try {
			const [labels, assignments] = await Promise.all([
				mainStorage.get('labels'), mainStorage.get('assignments')
			])

			return new this(user, mainStorage, editor, labels, assignments)
		} catch (error) {
			editor.unsubscribe()
			throw error
		}
	}

	constructor(user, mainStorage, editor, labels, assignments) {
		this.#user = user
		this.#editor = editor
		this.#labels = labels
		this.#assignments = assignments
		this.element = cloneTemplate('labels-control')
		this.#summary = this.element.querySelector('.chatter-labels-summary')
		this.popup = cloneTemplate('labels-popup')
		const runtimeId = chrome.runtime.id
		const trigger = this.element.querySelector('button')
		const popupId = `chatter-labels-${runtimeId}-${++nextId}`
		const anchorName = `--${popupId}`

		this.element.dataset.chatterLabelsExt = runtimeId
		this.popup.dataset.chatterLabelsExt = runtimeId

		trigger.setAttribute('popovertarget', popupId)
		trigger.style.anchorName = anchorName
		this.popup.id = popupId
		this.popup.setAttribute('aria-label', `Labels for ${user.formattedUsername}`)
		this.popup.style.positionAnchor = anchorName
		this.popup.querySelector('button').setAttribute('popovertarget', popupId)
		this.popup.append(editor.element)
		this.popup.addEventListener('toggle', event => {
			if (event.newState === 'open') {
				editor.refreshScriptAccess()
			} else if (event.newState === 'closed') {
				this.#resetDragState()
			}
		})
		this.#setupDrag()
		this.#onKeyDown = event => {
			if (event.key !== 'Escape' || !this.popup.matches(':popover-open')) return
			event.preventDefault()
			event.stopImmediatePropagation()
			this.popup.hidePopover()
			trigger.focus()
		}
		document.addEventListener('keydown', this.#onKeyDown, true)
		this.#subscriptions = [
			mainStorage.subscribe('labels', labels => {
				this.#labels = labels
				this.#renderSummary()
			}),
			mainStorage.subscribe('assignments', assignments => {
				this.#assignments = assignments
				this.#renderSummary()
			})
		]
		this.#renderSummary()
	}

	mountPopup(parent = document.body) {
		parent.append(this.popup)
	}

	get isConnected() {
		return this.element.isConnected && this.popup.isConnected
	}

	#renderSummary() {
		const byLabelId = new Map(this.#assignments
			.filter(assignment => assignment.user.id == this.#user.id)
			.map(assignment => [String(assignment.label.id), assignment]))
		const assigned = this.#labels.filter(label => byLabelId.has(String(label.id)))

		this.#summary.replaceChildren(...assigned.map(label => {
			const assignment = byLabelId.get(String(label.id))
			const element = cloneTemplate('label-summary')

			element.classList.toggle('faded', Boolean(assignment?.faded))
			element.classList.toggle('removed', Boolean(assignment?.removedAt))
			element.querySelector('img').src = label.icon
			element.querySelector('.name').textContent = label.name
			return element
		}))
		if (!assigned.length) this.#summary.textContent = 'No labels'
	}

	#setupDrag() {
		this.popup.addEventListener('pointerdown', event => {
			if (event.button !== 0 || !this.popup.isConnected) return
			if (event.target.closest(INTERACTIVE_SELECTOR)) return

			const isHandle = event.target.closest('.labels-heading') ||
				event.target === this.popup ||
				event.target === this.#editor.element

			if (!isHandle) return

			this.#drag = {
				pointerId: event.pointerId,
				startX: event.clientX,
				startY: event.clientY,
				originLeft: 0,
				originTop: 0,
				width: 0,
				height: 0,
				started: false
			}
			this.popup.setPointerCapture?.(event.pointerId)
		})

		this.popup.addEventListener('pointermove', event => {
			if (!this.#drag || event.pointerId !== this.#drag.pointerId) return

			const dx = event.clientX - this.#drag.startX
			const dy = event.clientY - this.#drag.startY

			if (!this.#drag.started) {
				if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return

				const rect = this.popup.getBoundingClientRect()

				this.#drag.originLeft = rect.left
				this.#drag.originTop = rect.top
				this.#drag.width = rect.width
				this.#drag.height = rect.height
				this.#drag.started = true
				this.popup.dataset.chatterLabelsDragged = ''
				this.popup.dataset.chatterLabelsDragging = ''
			}

			const maxLeft = Math.max(0, window.innerWidth - this.#drag.width)
			const maxTop = Math.max(0, window.innerHeight - this.#drag.height)
			const left = Math.min(Math.max(0, this.#drag.originLeft + dx), maxLeft)
			const top = Math.min(Math.max(0, this.#drag.originTop + dy), maxTop)

			this.popup.style.left = `${left}px`
			this.popup.style.top = `${top}px`
		})

		const endDrag = event => {
			if (!this.#drag || event.pointerId !== this.#drag.pointerId) return
			if (this.popup.hasPointerCapture?.(event.pointerId)) {
				this.popup.releasePointerCapture(event.pointerId)
			}
			delete this.popup.dataset.chatterLabelsDragging
			this.#drag = null
		}

		this.popup.addEventListener('pointerup', endDrag)
		this.popup.addEventListener('pointercancel', endDrag)
		this.popup.addEventListener('lostpointercapture', endDrag)
	}

	#resetDragState() {
		if (this.#drag && this.popup.hasPointerCapture?.(this.#drag.pointerId)) {
			this.popup.releasePointerCapture(this.#drag.pointerId)
		}
		this.#drag = null
		delete this.popup.dataset.chatterLabelsDragging
		delete this.popup.dataset.chatterLabelsDragged
		this.popup.style.left = ''
		this.popup.style.top = ''
	}

	destroy() {
		this.#resetDragState()
		document.removeEventListener('keydown', this.#onKeyDown, true)
		this.#editor.unsubscribe()
		for (const unsubscribe of this.#subscriptions) unsubscribe()
		this.#subscriptions = []
		this.element.remove()
		this.popup.remove()
	}
}
