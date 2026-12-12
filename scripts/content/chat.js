import { logger } from '../logger.js'
import {
	DEFAULT_BADGE_LIMIT,
	DEFAULT_BADGE_ORDER,
	badgeLimitFromStored,
	badgeOrderFromStored
} from '../models/badge-collapse.js'
import { TwitchAPI } from '../twitch/api.js'
import { ChatMessage } from './chat-message.js'
import { ChatterCard } from './chatter-card.js'

const ignoredMutationSelector = '.chatter-labels-icons, .video-chat__message-menu'

const isIconsNode = node => {
	return node.nodeType === Node.ELEMENT_NODE &&
		(node.matches(ignoredMutationSelector) || Boolean(node.closest(ignoredMutationSelector)))
}

export class Chat {
	static KINDS = [
		{
			name: 'live',
			containerSelector: '.chat-scrollable-area__message-container, .chat-input-tray__open',
			messageSelector: '.chat-line__message',
			usernameSelector: '.chat-line__username'
		},
		{
			name: 'vod',
			containerSelector: '.video-chat__message-list-wrapper',
			messageSelector: '.vod-message',
			usernameSelector: '.video-chat__message-author'
		},
		{
			name: 'whispers',
			containerSelector: '.whispers-inbox__list-items, .whispers-threads-box__scrollable-area',
			messageSelector: '.whispers-list-item',
			usernameSelector: '.whispers-list-item__user-name',
			resolveUserEachRender: true,
			userAttributes: ['data-a-target']
		},
		{
			name: 'whisper-dialog',
			containerSelector: '.whispers__thread, .whispers-thread',
			messageSelector: '.whispers__header, .thread-header, .thread-message__message',
			usernameSelector: '.tw-interactable p, [id^="whisper-thread-header-name-"], .thread-message__message--user-name',
			resolveUserEachRender: true
		},
		{
			name: 'mod-actions',
			containerSelector: '.moderation-actions-list-item',
			messageSelector: '.moderation-actions-list-item__clickable-name',
			resolveUserEachRender: true
		},
		{
			name: 'activity-feed',
			containerSelector: '.activity-base-list-item__subtitle',
			messageSelector: 'button.tw-link',
			resolveUserEachRender: true
		},
		{
			name: 'community',
			containerSelector: '[data-a-target="mod-view-context-bar-contents"] #community-tab-content',
			messageSelector: '.chatter-list-item--compact > button.tw-link',
			resolveUserEachRender: true
		},
		{
			name: 'history',
			containerSelector: '.message-list',
			messageSelector: '.vcml-message',
			usernameSelector: '.message-author__username'
		},
		{
			name: 'automod',
			containerSelector: '[role="list"]:has(.automod-queue-item)',
			messageSelector: '.automod-queue-item',
			usernameSelector: '.message-author__username--clickable'
		}
	]

	static async createAll(mainStorage, optionsStorage = null) {
		const [labels, assignments, badgeLimit, badgeOrder] = await Promise.all([
			mainStorage.get('labels'),
			mainStorage.get('assignments'),
			optionsStorage?.get('badgeLimit') ?? DEFAULT_BADGE_LIMIT,
			optionsStorage?.get('badgeOrder') ?? DEFAULT_BADGE_ORDER
		])

		return this.KINDS.map(
			kind => new this(mainStorage, labels, assignments, kind, optionsStorage, badgeLimit, badgeOrder)
		)
	}

	#mainStorage
	#optionsStorage
	#labels
	#assignments
	#kind
	#badgeLimit
	#badgeOrder
	#labelRank
	#subscriptions = []
	#messages = new Set()
	#messagesByElement = new WeakMap()
	#resolvedUserIds = new WeakMap()
	#containers = new Map()
	#communityIds = new Map()
	#communityLogins = new Set()

	constructor(
		mainStorage,
		labels,
		assignments,
		kind,
		optionsStorage = null,
		badgeLimit = DEFAULT_BADGE_LIMIT,
		badgeOrder = DEFAULT_BADGE_ORDER
	) {
		this.#mainStorage = mainStorage
		this.#optionsStorage = optionsStorage
		this.#labels = labels
		this.#assignments = assignments
		this.#kind = kind
		this.#badgeLimit = badgeLimitFromStored(badgeLimit)
		this.#badgeOrder = badgeOrderFromStored(badgeOrder)
		this.#labelRank = new Map(labels.map((label, index) => [String(label.id), index]))

		this.#subscribe()
	}

	get labels() {
		return this.#labels
	}

	get assignments() {
		return this.#assignments
	}

	get kind() {
		return this.#kind
	}

	get badgeCollapse() {
		return {
			limit: this.#badgeLimit,
			order: this.#badgeOrder,
			labelRank: this.#labelRank
		}
	}

	badgeInfoFrom(element) {
		const runtimeId = chrome.runtime.id
		const safeId = String(runtimeId).replace(/[^a-zA-Z0-9_-]/gu, '_')
		const setIdAttribute = `data-chatter-labels-badge-${safeId}`
		const titleAttribute = `data-chatter-labels-badge-title-${safeId}`

		element.dispatchEvent(new Event(`chatter-labels:resolve-badge:${runtimeId}`))
		const setId = element.getAttribute(setIdAttribute) ?? undefined
		const title = element.getAttribute(titleAttribute) ?? undefined

		element.removeAttribute(setIdAttribute)
		element.removeAttribute(titleAttribute)
		return setId || title ? { setId, title } : undefined
	}

	badgeSetIdFrom(element) {
		return this.badgeInfoFrom(element)?.setId
	}

	userIdFrom(element) {
		if (this.#kind.name === 'community') return this.#communityUserId(element)

		const target = this.#kind.resolveUserEachRender
			? element
			: element.querySelector('.chat-line__message--alert .message') ??
				element.querySelector(':scope > [id]') ??
				element

		if (!this.#kind.resolveUserEachRender && this.#resolvedUserIds.has(target)) {
			return this.#resolvedUserIds.get(target)
		}

		const runtimeId = chrome.runtime.id
		const safeId = String(runtimeId).replace(/[^a-zA-Z0-9_-]/gu, '_')
		const attribute = `data-chatter-labels-user-id-${safeId}`

		target.dispatchEvent(new Event(`chatter-labels:resolve-user-id:${runtimeId}`))
		const resolved = target.getAttribute(attribute)

		target.removeAttribute(attribute)
		if (resolved !== null) {
			if (!this.#kind.resolveUserEachRender) this.#resolvedUserIds.set(target, resolved)
			return resolved
		}
		if (this.#kind.resolveUserEachRender) return undefined
		const username = this.#kind.usernameSelector
			? element.querySelector(this.#kind.usernameSelector)
			: null
		const userHolder = username?.closest('[data-user-id]')
		const innerUserId = userHolder && element.contains(userHolder)
			? userHolder.dataset.userId
			: undefined
		const cardUserId = this.#kind.usernameSelector
			? element.closest(ChatterCard.CARD_SELECTOR)?.dataset.userId
			: undefined
		const fallback = target.dataset.userId ?? innerUserId ?? cardUserId

		if (fallback) this.#resolvedUserIds.set(target, fallback)
		return fallback
	}

	#communityUserId(element) {
		const login = element.querySelector(':scope > span')?.textContent.trim().toLowerCase()

		if (!login || this.#communityIds.has(login)) return this.#communityIds.get(login)
		if (!this.#assignments.length) return
		this.#communityIds.set(login, null)
		if (!this.#communityLogins.size) queueMicrotask(() => this.#fetchCommunityIds())
		this.#communityLogins.add(login)
	}

	#fetchCommunityIds() {
		const logins = [...this.#communityLogins]

		this.#communityLogins.clear()
		for (let offset = 0; offset < logins.length; offset += 100) {
			const batch = logins.slice(offset, offset + 100)

			TwitchAPI.fetchUsers(batch)
				.then(users => {
					for (const user of users) {
						if (user?.login && user.id) this.#communityIds.set(user.login.toLowerCase(), user.id)
					}
					this.#renderMessages()
				})
				.catch(error => {
					for (const login of batch) this.#communityIds.delete(login)
					logger.debug('Could not resolve Community users', error)
				})
		}
	}

	attachIfNeeded(node) {
		for (const container of this.#containersIn(node)) {
			this.#watchContainer(container)
		}

		if (node.nodeType !== Node.ELEMENT_NODE) return

		const closest = node.closest(this.#kind.containerSelector)

		if (closest) this.#watchContainer(closest)
	}

	detachIfNeeded(node) {
		for (const container of this.#containersIn(node)) {
			this.#unwatchContainer(container)
		}
	}

	#containersIn(node) {
		if (node.nodeType !== Node.ELEMENT_NODE) return []

		return node.matches(this.#kind.containerSelector)
			? [node]
			: [...node.querySelectorAll(this.#kind.containerSelector)]
	}

	#watchContainer(container) {
		logger.debug(`Chat watch ${this.#kind.name} container`)

		if (this.#containers.has(container)) return

		const observer = new MutationObserver(mutations => {
			for (const mutation of mutations) {
				if (mutation.target.nodeType === Node.ELEMENT_NODE &&
					mutation.target.closest(ignoredMutationSelector)) {
					continue
				}
				if (mutation.type !== 'childList') {
					this.#createMessagesIfNeeded(mutation.target)
					continue
				}
				if (this.#kind.name === 'community' && !mutation.addedNodes.length &&
					mutation.target.closest(this.#kind.messageSelector)) {
					this.#createMessagesIfNeeded(mutation.target)
				}

				for (const addedNode of mutation.addedNodes) {
					if (!isIconsNode(addedNode)) this.#createMessagesIfNeeded(addedNode)
				}

				let removedInsideMessage = false

				for (const removedNode of mutation.removedNodes) {
					if (isIconsNode(removedNode)) continue
					this.#forgetMessagesIn(removedNode)
					removedInsideMessage = true
				}

				if (removedInsideMessage && mutation.target.nodeType === Node.ELEMENT_NODE &&
					mutation.target.closest(this.#kind.messageSelector)) {
					this.#createMessagesIfNeeded(mutation.target)
				}
			}
		})

		observer.observe(container, {
			childList: true,
			subtree: true,
			characterData: !!this.#kind.resolveUserEachRender,
			...this.#kind.userAttributes && {
				attributes: true,
				attributeFilter: this.#kind.userAttributes
			}
		})
		this.#containers.set(container, observer)
		this.#createMessagesIfNeeded(container)
	}

	#unwatchContainer(container) {
		logger.debug(`Chat unwatch ${this.#kind.name} container`)

		this.#containers.get(container)?.disconnect()
		this.#containers.delete(container)
		this.#forgetMessagesIn(container)
	}

	destroy() {
		for (const unsubscribe of this.#subscriptions) unsubscribe?.()
		this.#subscriptions = []
		for (const container of [...this.#containers.keys()]) this.#unwatchContainer(container)
	}

	#createMessagesIfNeeded(node) {
		if (node.nodeType === Node.TEXT_NODE && this.#kind.resolveUserEachRender) {
			node = node.parentElement
		}
		if (!node || node.nodeType !== Node.ELEMENT_NODE) return

		const messages = this.#messageElementsIn(node)
		const closest = node.closest(this.#kind.messageSelector)

		if (closest && !messages.includes(closest)) messages.push(closest)

		for (const element of messages) {
			const existing = this.#messagesByElement.get(element)

			if (existing) {
				if (!isIconsNode(node)) existing.render()
				continue
			}
			if (this.#kind.usernameSelector && !element.querySelector(this.#kind.usernameSelector)) continue

			const message = new ChatMessage(element, this)

			this.#messages.add(message)
			this.#messagesByElement.set(element, message)
		}
	}

	#forgetMessagesIn(node) {
		if (node.nodeType !== Node.ELEMENT_NODE) return

		for (const element of this.#messageElementsIn(node)) {
			const message = this.#messagesByElement.get(element)

			if (!message) continue

			message.destroy()
			this.#messages.delete(message)
			this.#messagesByElement.delete(element)
		}
	}

	#messageElementsIn(node) {
		return node.matches(this.#kind.messageSelector)
			? [node]
			: [...node.querySelectorAll(this.#kind.messageSelector)]
	}

	#subscribe() {
		this.#subscriptions.push(
			this.#mainStorage.subscribe('labels', labels => {
				this.#labels = labels
				this.#labelRank = new Map(labels.map((label, index) => [String(label.id), index]))
				this.refresh()
			}),
			this.#mainStorage.subscribe('assignments', assignments => {
				this.#assignments = assignments
				this.refresh()
			})
		)

		if (this.#optionsStorage) {
			this.#subscriptions.push(
				this.#optionsStorage.subscribe('badgeLimit', badgeLimit => {
					this.#badgeLimit = badgeLimitFromStored(badgeLimit)
					this.refresh()
				}),
				this.#optionsStorage.subscribe('badgeOrder', badgeOrder => {
					this.#badgeOrder = badgeOrderFromStored(badgeOrder)
					this.refresh()
				})
			)
		}
	}

	refresh() {
		for (const container of this.#containers.keys()) this.#createMessagesIfNeeded(container)

		this.#renderMessages()
	}

	#renderMessages() {
		for (const message of this.#messages) message.render()
	}
}
