import { logger } from '../logger.js'
import { User } from '../models/user.js'
import { TwitchAPI } from '../twitch/api.js'
import { resolveTwitchChatChannel } from './channel-resolver.js'
import { LabelsControl } from './labels-control.js'

function loginFromHref(href) {
	if (!href) return null
	try {
		const { pathname } = new URL(href, 'https://www.twitch.tv')

		return pathname.match(/^\/([\w]+)\/?$/u)?.[1]?.toLowerCase() ?? null
	} catch {
		return null
	}
}

export class VodMessageMenu {
	static BALLOON_SELECTOR = '.video-chat__message-menu .tw-balloon'

	#mainStorage
	#vodChat
	#runtimeId = chrome.runtime.id
	#control = null
	#version = 0
	#destroyed = false

	constructor(mainStorage, vodChat = null) {
		this.#mainStorage = mainStorage
		this.#vodChat = vodChat
	}

	attachIfNeeded(node) {
		if (this.#destroyed) return
		for (const balloon of this.#balloonsIn(node)) this.#injectItem(balloon)
	}

	destroy() {
		this.#destroyed = true
		this.#closePopup()
		const selector = `.chatter-labels-vod-menu-item[data-chatter-labels-ext=${JSON.stringify(String(this.#runtimeId))}]`

		for (const item of document.querySelectorAll(selector)) item.remove()
	}

	#balloonsIn(node) {
		if (node?.nodeType !== Node.ELEMENT_NODE) return []
		if (node.closest('.chatter-labels-vod-menu-item')) return []
		const closest = node.closest(this.constructor.BALLOON_SELECTOR)

		if (closest) return [closest]
		return [...node.querySelectorAll(this.constructor.BALLOON_SELECTOR)]
	}

	#injectItem(balloon) {
		const ownSelector = `.chatter-labels-vod-menu-item[data-chatter-labels-ext=${JSON.stringify(String(this.#runtimeId))}]`
		const existing = balloon.querySelector(ownSelector)

		if (!balloon.querySelector('.tw-interactable')) {
			existing?.remove()
			return
		}
		if (existing) {
			if (existing.parentElement?.lastElementChild !== existing) existing.parentElement?.append(existing)
			return
		}
		const menu = balloon.closest('.video-chat__message-menu')
		const vodMessage = menu?.closest('.vod-message')

		if (!menu || !vodMessage) return
		const row = this.#findRow(menu, vodMessage)
		const author = row.querySelector('.video-chat__message-author') ??
			vodMessage.querySelector('.video-chat__message-author')
		const login = this.#loginFrom(author)

		if (!author && !login) return
		const firstChild = balloon.firstElementChild
		const list = firstChild && !firstChild.matches('button, .chatter-labels-vod-menu-item')
			? firstChild
			: balloon
		const item = document.createElement('div')
		const button = document.createElement('button')

		item.className = 'chatter-labels-vod-menu-item'
		item.dataset.chatterLabelsExt = this.#runtimeId
		button.type = 'button'
		button.textContent = 'Edit Labels'
		button.addEventListener('click', event => {
			event.preventDefault()
			event.stopPropagation()
			this.#openFromMenu(menu, row, vodMessage, author, login)
		})
		item.append(button)
		list.append(item)
	}

	#findRow(menu, vodMessage) {
		let current = menu.parentElement

		while (current && current !== vodMessage) {
			if (current.querySelector('.video-chat__message-author')) return current
			current = current.parentElement
		}
		return vodMessage
	}

	#loginFrom(author) {
		if (!author) return null
		const fromHref = loginFromHref(author.getAttribute('href'))

		if (fromHref) return fromHref
		const fromData = author.querySelector('[data-a-user]')?.dataset.aUser ??
			author.closest('[data-user]')?.dataset.user

		return fromData?.trim().toLowerCase() || null
	}

	#usernameFrom(author, login) {
		const display = author?.querySelector('.ffz-il-tooltip .chat-author__display-name') ??
			author?.querySelector('.chat-author__display-name')

		return display?.textContent.trim() || author?.textContent.trim() || login
	}

	#userIdFrom(row, vodMessage, author) {
		const holder = author?.closest('[data-user-id]')
		const innerId = holder && vodMessage.contains(holder)
			? holder.dataset.userId
			: undefined

		if (row.closest('.vod-message__reply')) return innerId
		return this.#vodChat?.userIdFrom(vodMessage) ?? innerId
	}

	#openFromMenu(menu, row, vodMessage, author, login) {
		const toggleButton = [...menu.querySelectorAll('button')].find(
			candidate => !candidate.closest('.tw-balloon')
		)
		const rect = (toggleButton ?? menu).getBoundingClientRect()
		const userId = this.#userIdFrom(row, vodMessage, author)
		const username = this.#usernameFrom(author, login)
		const isReply = Boolean(row.closest('.vod-message__reply'))

		toggleButton?.click()
		this.#closePopup()
		const version = ++this.#version

		this.#loadPopup({
			version,
			rect,
			toggleButton,
			vodMessage,
			isReply,
			userId,
			login,
			username
		}).catch(error => {
			logger.debug('Could not open VOD labels popup', error)
		})
	}

	async #loadPopup({ version, rect, toggleButton, vodMessage, isReply, userId, login, username }) {
		const channelPromise = resolveTwitchChatChannel(vodMessage.ownerDocument.location?.href)
		let user

		if (userId) {
			user = new User({
				id: String(userId),
				username,
				login: login ?? undefined
			})
		} else if (login) {
			const response = await TwitchAPI.fetchUser(login)

			if (version !== this.#version || this.#destroyed) return
			user = User.fromTwitch(response)
			if (!isReply && vodMessage.isConnected) {
				vodMessage.dataset.userId = user.id
				vodMessage.dispatchEvent(new Event('chatter-labels:user-id', { bubbles: true }))
			}
		} else {
			return
		}

		const control = await LabelsControl.create(user, this.#mainStorage, 'chat', channelPromise)

		if (version !== this.#version || this.#destroyed) {
			control.destroy()
			return
		}
		this.#control = control
		const anchor = control.element
		const trigger = anchor.querySelector('button')

		anchor.classList.add('chatter-labels-vod-anchor')
		anchor.setAttribute('aria-hidden', 'true')
		anchor.style.top = `${rect.top}px`
		anchor.style.left = `${rect.left}px`
		anchor.style.width = `${rect.width}px`
		anchor.style.height = `${rect.height}px`
		trigger.tabIndex = -1
		trigger.addEventListener('focus', () => {
			if (toggleButton?.isConnected) toggleButton.focus()
		})
		control.popup.classList.add('chatter-labels-vod-popup')
		control.popup.addEventListener('toggle', event => {
			if (event.newState === 'closed' && this.#control === control) this.#closePopup()
		})
		document.body.append(anchor)
		control.mountPopup()
		control.popup.showPopover?.()
	}

	#closePopup() {
		this.#version++
		this.#control?.destroy()
		this.#control = null
	}
}
