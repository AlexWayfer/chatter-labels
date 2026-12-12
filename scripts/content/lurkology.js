import {
	DEFAULT_BADGE_LIMIT,
	DEFAULT_BADGE_ORDER,
	badgeLimitFromStored,
	badgeOrderFromStored
} from '../models/badge-collapse.js'
import { User } from '../models/user.js'
import { ChatMessage } from './chat-message.js'
import { resolveLurkologyChannel } from './channel-resolver.js'
import { LabelsControl } from './labels-control.js'
import { logger } from '../logger.js'

export class Lurkology {
	static CHAT_ROW_SELECTOR = 'span.row-start-3:has(> a[title="Permalink"])'
	static THREAD_ROW_SELECTOR = 'div.flex.items-start:has(> span.tabular-nums):has(span.font-bold)'
	static USERNAME_SELECTOR = 'button.font-bold, span.font-bold:has(+ span.font-bold)'

	#storage
	#badgeLimit
	#badgeOrder
	#labelRank
	#rows = new Map()
	#subscriptions = []
	#observer
	#onClick
	#onUsers
	#selectedUser
	#card
	#control
	#request
	#runtimeId = chrome.runtime.id
	#usersEvent = `chatter-labels:lurkology-users:${this.#runtimeId}`
	#destroyed = false

	kind = { usernameSelector: Lurkology.USERNAME_SELECTOR, site: 'lurkology' }

	static async create(storage, optionsStorage = null) {
		const [labels, assignments, badgeLimit, badgeOrder] = await Promise.all([
			storage.get('labels'),
			storage.get('assignments'),
			optionsStorage?.get('badgeLimit') ?? DEFAULT_BADGE_LIMIT,
			optionsStorage?.get('badgeOrder') ?? DEFAULT_BADGE_ORDER
		])

		return new this(storage, labels, assignments, optionsStorage, badgeLimit, badgeOrder)
	}

	constructor(
		storage,
		labels,
		assignments,
		optionsStorage = null,
		badgeLimit = DEFAULT_BADGE_LIMIT,
		badgeOrder = DEFAULT_BADGE_ORDER
	) {
		this.#storage = storage
		this.labels = labels
		this.assignments = assignments
		this.#badgeLimit = badgeLimitFromStored(badgeLimit)
		this.#badgeOrder = badgeOrderFromStored(badgeOrder)
		this.#labelRank = new Map(labels.map((label, index) => [String(label.id), index]))
		this.#subscriptions = [
			storage.subscribe('labels', value => {
				this.labels = value
				this.#labelRank = new Map(value.map((label, index) => [String(label.id), index]))
				this.#refresh(true)
			}),
			storage.subscribe('assignments', value => {
				this.assignments = value
				this.#refresh(true)
			})
		]
		if (optionsStorage) {
			this.#subscriptions.push(
				optionsStorage.subscribe('badgeLimit', value => {
					this.#badgeLimit = badgeLimitFromStored(value)
					this.#refresh(true)
				}),
				optionsStorage.subscribe('badgeOrder', value => {
					this.#badgeOrder = badgeOrderFromStored(value)
					this.#refresh(true)
				})
			)
		}
		this.#onUsers = () => this.#refresh()
		this.#onClick = event => {
			const author = event.target.closest?.('button.font-bold')
			const row = author?.closest(this.constructor.CHAT_ROW_SELECTOR)

			if (row) {
				const resolved = this.#resolveUser(row)

				this.#selectedUser = resolved
					? new User(resolved)
					: null
				this.#clearCard()
			} else if (!event.target.closest?.('[data-dialog-content], .chatter-labels-popup')) {
				this.#selectedUser = null
				this.#clearCard()
			}
		}
		document.addEventListener('click', this.#onClick, true)
		document.addEventListener(this.#usersEvent, this.#onUsers)
		this.#observer = new MutationObserver(() => this.#refresh())
		this.#observer.observe(document.body, {
			childList: true,
			subtree: true,
			characterData: true,
			attributes: true,
			attributeFilter: ['href', 'data-state']
		})
		this.#refresh()
	}

	#messageRows() {
		const rows = [...document.querySelectorAll(this.constructor.CHAT_ROW_SELECTOR)]

		for (const dialog of document.querySelectorAll('[data-dialog-content]')) {
			if (dialog.dataset.state === 'closed') continue
			if (dialog.querySelector('[data-dialog-title]')?.textContent.trim() !== 'Reply thread') continue
			rows.push(...dialog.querySelectorAll(this.constructor.THREAD_ROW_SELECTOR))
		}
		return rows
	}

	#resolveUser(row) {
		const safeId = String(this.#runtimeId).replace(/[^a-zA-Z0-9_-]/gu, '_')
		const idAttribute = `data-chatter-labels-user-id-${safeId}`
		const nameAttribute = `data-chatter-labels-username-${safeId}`

		row.dispatchEvent(new Event(`chatter-labels:resolve-lurkology-user:${this.#runtimeId}`, { bubbles: true }))
		const id = row.getAttribute(idAttribute)
		const username = row.getAttribute(nameAttribute) ?? undefined

		row.removeAttribute(idAttribute)
		row.removeAttribute(nameAttribute)
		return id
			? { id, username }
			: null
	}

	get badgeCollapse() {
		return {
			limit: this.#badgeLimit,
			order: this.#badgeOrder,
			labelRank: this.#labelRank
		}
	}

	userIdFrom(row) {
		return this.#resolveUser(row)?.id
	}

	#refresh(force = false) {
		if (this.#destroyed) return
		const rows = new Set(this.#messageRows())
		const iconsSelector = ChatMessage.iconsSelectorFor(this.#runtimeId)

		for (const [row, entry] of this.#rows) {
			if (rows.has(row)) continue
			entry.message.destroy()
			row.querySelectorAll(iconsSelector).forEach(icons => icons.remove())
			this.#rows.delete(row)
		}
		for (const row of rows) {
			const author = row.querySelector(this.constructor.USERNAME_SELECTOR)
			const id = this.userIdFrom(row)
			const previous = this.#rows.get(row)
			const icons = row.querySelector(iconsSelector)
			const badgeCount = row.querySelectorAll('img:not(.chatter-labels-icon)').length

			if (!force && previous?.id === id && previous?.author === author &&
				previous?.badgeCount === badgeCount &&
				previous?.hasIcons === !!icons && (!icons || icons.nextElementSibling === author)) continue
			const message = previous?.message ?? new ChatMessage(row, this)

			if (previous) message.render()
			this.#rows.set(row, {
				id,
				author,
				badgeCount,
				message,
				hasIcons: !!row.querySelector(iconsSelector)
			})
		}
		this.#refreshCard()
	}

	#clearCard() {
		this.#request = null
		this.#control?.destroy()
		this.#control = null
		this.#card = null
	}

	#refreshCard() {
		const card = [...document.querySelectorAll('[data-dialog-content]')].find(element => {
			return element.dataset.state !== 'closed' &&
				element.querySelector('[data-dialog-title]')?.textContent.trim() === 'User card'
		})

		if (card !== this.#card) this.#clearCard()
		if (!card || !this.#selectedUser || this.#request) return
		this.#card = card
		const request = {}
		const user = this.assignments.find(assignment => assignment.user.id == this.#selectedUser.id)?.user ?? this.#selectedUser
		const channelPromise = resolveLurkologyChannel(card.ownerDocument.location?.href)

		this.#request = request
		LabelsControl.create(user, this.#storage, null, channelPromise).then(control => {
			if (this.#destroyed || this.#request !== request || !card.isConnected) {
				control.destroy()
				return
			}
			this.#control = control
			control.element.classList.add('chatter-labels-lurkology')
			control.popup.classList.add('chatter-labels-lurkology')
			card.append(control.element)
			control.mountPopup(card)
		})
			.catch(error => {
				if (this.#request === request) this.#request = null
				logger.debug('Could not create Lurkology labels control', error)
			})
	}

	destroy() {
		if (this.#destroyed) return
		this.#destroyed = true
		this.#observer.disconnect()
		document.removeEventListener('click', this.#onClick, true)
		document.removeEventListener(this.#usersEvent, this.#onUsers)
		for (const unsubscribe of this.#subscriptions) unsubscribe?.()
		const iconsSelector = ChatMessage.iconsSelectorFor(this.#runtimeId)

		for (const [row, entry] of this.#rows) {
			entry.message.destroy()
			row.querySelectorAll(iconsSelector).forEach(icons => icons.remove())
		}
		this.#rows.clear()
		this.#clearCard()
	}
}
