import {
	collapseIcons,
	formatLabelTitle,
	twitchBadgeCategory,
	twitchBadgeTitle
} from '../models/badge-collapse.js'

const ignoredAncestorSelector = [
	'.chatter-labels-icons',
	'.chat-line__icons',
	'.chat-line__message--mod-icons',
	'.ffz--mod-icons',
	'[data-a-target="chat-line-mod-icons"]',
	'.reply-context',
	'.vod-message__header',
	'.video-chat__message-menu',
	'time',
	'[class*="timestamp"]'
].join(', ')

const twitchBadgeLeafSelector = [
	'[data-a-target="chat-badge"]',
	'.chat-badge',
	'.ffz-badge',
	'.bttv-badge',
	'.bttv-chat-badge',
	'[data-bttv-badge]',
	'.seventv-badge',
	'.seventv-chat-badge',
	'[class*="seventv"][class*="badge"]',
	'[data-server="7tv"]',
	'[data-a-badge]',
	'[data-badge]',
	'.badge:not([hidden])',
	'img[src*="static-cdn.jtvnw.net/badges/"]',
	'img[src*="7tv.app/badge"]',
	'img[src*="betterttv.net/badge"]',
	'img[src*="frankerfacez.com/badge"]'
].join(', ')

const lurkologyBadgeLeafSelector = 'img:not(.chatter-labels-icon), [data-badge], [data-a-target="chat-badge"]'
const badgeContainerSelector = '.chat-line__message--badges, .seventv-badge-list, .seventv-chat-badge-list, [class*="message--badges"]'
const thirdPartySelector = '.bttv-badge, .bttv-chat-badge, [data-bttv-badge], .seventv-badge, .seventv-chat-badge, [class*="seventv"][class*="badge"], [data-server="7tv"]'
const thirdPartyUrlPattern = /7tv\.app|betterttv\.net|frankerfacez\.com|ffzap\.com|chatterino/iu
const roleTitlePattern = /\b(broadcaster|moderator|lead moderator|vip|staff|admin|global moderator|artist)\b|(ведущий|стример|модератор|персонал|администратор|художник)/iu
const predictionTitlePattern = /\bprediction|прогноз/iu
const subscriptionTitlePattern = /\b(subscriber|founder)\b|(подписчик|основатель)/iu
const giftTitlePattern = /gift|дарител/iu

function readBadgeTitle(slot, leaf) {
	const candidates = [
		leaf,
		slot,
		...slot.querySelectorAll('[title], [aria-label], [alt], [data-title], [data-tooltip], [data-original-title]')
	]

	for (const node of candidates) {
		const title = node.getAttribute?.('title')?.trim() ||
			node.getAttribute?.('data-title')?.trim() ||
			node.getAttribute?.('data-tooltip')?.trim() ||
			node.getAttribute?.('data-original-title')?.trim()

		if (title) return title

		const alt = node.getAttribute?.('alt')?.trim()

		if (alt) return alt
	}

	for (const node of candidates) {
		const aria = node.getAttribute?.('aria-label')?.trim()

		if (aria && aria !== 'Chat badge') return aria
	}

	return ''
}

function classifyBadge(slot, leaf, resolveBadgeInfo) {
	const nodes = [leaf, slot]

	for (const node of nodes) {
		const replaced = node.dataset?.replaced?.trim().toLowerCase()

		if (replaced) return { category: twitchBadgeCategory(replaced), setId: replaced }

		const provider = node.dataset?.provider?.trim().toLowerCase()

		if (provider) {
			if (provider === 'twitch') {
				const setId = (leaf.dataset?.badge || slot.dataset?.badge || '')
					.trim()
					.toLowerCase()

				return {
					category: setId ? twitchBadgeCategory(setId) : 'OtherTwitch',
					setId: setId || undefined
				}
			}
			return { category: 'ThirdParty' }
		}
	}

	if (nodes.some(node => node.classList?.contains('ffz-badge'))) return { category: 'ThirdParty' }
	if (nodes.some(node => node.matches?.(thirdPartySelector)) || slot.querySelector(thirdPartySelector)) {
		return { category: 'ThirdParty' }
	}

	const img = leaf.tagName === 'IMG' ? leaf : slot.querySelector('img')
	const url = `${img?.getAttribute('src') ?? ''} ${img?.getAttribute('srcset') ?? ''}`

	if (thirdPartyUrlPattern.test(url)) return { category: 'ThirdParty' }

	for (const node of nodes) {
		const explicitSetId = (
			node.dataset?.badgeSetId ||
			node.dataset?.setId ||
			node.dataset?.aBadge ||
			node.dataset?.badge ||
			''
		)
			.trim()
			.toLowerCase()

		if (explicitSetId) return { category: twitchBadgeCategory(explicitSetId), setId: explicitSetId }
	}

	const fiberInfo = resolveBadgeInfo?.(leaf) ?? (slot !== leaf ? resolveBadgeInfo?.(slot) : undefined)
	const fiberSetId = fiberInfo?.setId
		?.trim()
		.toLowerCase()
	const resolvedTitle = fiberInfo?.title?.trim() || undefined

	if (fiberSetId) {
		return {
			category: twitchBadgeCategory(fiberSetId),
			setId: fiberSetId,
			resolvedTitle
		}
	}

	const title = readBadgeTitle(slot, leaf) || resolvedTitle || ''

	if (roleTitlePattern.test(title)) return { category: 'Role', resolvedTitle }
	if (predictionTitlePattern.test(title)) return { category: 'Prediction', resolvedTitle }
	if (!giftTitlePattern.test(title) && subscriptionTitlePattern.test(title)) {
		return { category: 'Subscription', resolvedTitle }
	}
	return { category: 'OtherTwitch', resolvedTitle }
}

export class ChatMessage {
	static ICONS_SELECTOR = `.chatter-labels-icons[data-chatter-labels-ext="${chrome.runtime.id}"]`

	static iconsSelectorFor(runtimeId = chrome.runtime.id) {
		return `.chatter-labels-icons[data-chatter-labels-ext=${JSON.stringify(String(runtimeId))}]`
	}

	#element
	#chat
	#iconsElement
	#moreElement
	#hiddenBadges = new Set()
	#expandingElements = new Set()
	#labelElements = new Map()
	#shownLabelIds = new Set()
	#expanded = false
	#userId
	#lastLimit
	#runtimeId = chrome.runtime.id
	#safeId = String(this.#runtimeId).replace(/[^a-zA-Z0-9_-]/gu, '_')
	#hiddenAttribute = `data-chatter-labels-hidden-${this.#safeId}`
	#expandingAttribute = `data-chatter-labels-expanding-${this.#safeId}`

	constructor(element, chat) {
		this.#element = element
		this.#chat = chat

		this.render()
	}

	render({ animateExpansion = false } = {}) {
		const
			usernameElement = this.#chat.kind.usernameSelector
				? this.#element.querySelector(this.#chat.kind.usernameSelector)
				: this.#element,
			userId = this.#chat.userIdFrom(this.#element),
			labels = this.#assignedLabels(userId),
			collapse = this.#chat.badgeCollapse

		if (this.#userId !== undefined && userId !== this.#userId) {
			this.#expanded = false
			this.#clearExpanding()
		}
		this.#userId = userId

		if (this.#lastLimit !== undefined && collapse.limit !== this.#lastLimit) {
			this.#expanded = false
		}
		this.#lastLimit = collapse.limit

		if (!usernameElement) {
			this.#clearExpanding()
			this.#unhideBadges()
			this.#labelElements.clear()
			this.#shownLabelIds.clear()
			this.#moreElement = null
			for (const icons of this.#existingIcons()) icons.remove()
			this.#iconsElement = null
			return
		}

		const badges = this.#discoverBadges(usernameElement)
		const effectiveCollapse = this.#expanded
			? { ...collapse, limit: 0 }
			: collapse
		const {
			shownBadgeIndices,
			hiddenBadgeIndices,
			shownLabels,
			hiddenLabels,
			hiddenCount
		} = collapseIcons(badges, labels, effectiveCollapse)
		const previouslyShownLabelIds = animateExpansion
			? new Set(this.#shownLabelIds)
			: null
		const revealedBadges = animateExpansion
			? badges
				.filter((badge, index) => shownBadgeIndices.has(index) && this.#hiddenBadges.has(badge.slot))
				.map(badge => badge.slot)
			: []

		this.#applyHiddenBadges(badges, shownBadgeIndices)
		this.#shownLabelIds = new Set(shownLabels.map(({ label }) => String(label.id)))

		for (const slot of revealedBadges) this.#markExpanding(slot)

		if (!shownLabels.length && hiddenCount === 0) {
			for (const element of this.#labelElements.values()) this.#unmarkExpanding(element)
			this.#labelElements.clear()
			this.#moreElement = null
			for (const icons of this.#existingIcons()) icons.remove()
			this.#iconsElement = null
			return
		}

		const existingIcons = this.#existingIcons()

		this.#iconsElement = existingIcons[0]

		if (!this.#iconsElement) {
			this.#iconsElement = document.createElement('span')
			this.#iconsElement.classList.add('chatter-labels-icons')
			this.#iconsElement.dataset.chatterLabelsExt = this.#runtimeId
			if (this.#chat.kind.site) this.#iconsElement.dataset.chatterLabelsSite = this.#chat.kind.site
		}

		for (const extra of existingIcons) {
			if (extra != this.#iconsElement) extra.remove()
		}

		if ((this.#chat.kind.usernameSelector || !existingIcons.length) &&
			this.#iconsElement.nextElementSibling !== usernameElement) {
			usernameElement.before(this.#iconsElement)
		}

		const activeLabelIds = new Set()
		const children = shownLabels.map(({ label, comment, faded, removed, removedAt, removedComment }) => {
			const id = String(label.id)
			let iconElement = this.#labelElements.get(id)

			activeLabelIds.add(id)
			if (!iconElement) {
				iconElement = document.createElement('img')
				iconElement.classList.add('chatter-labels-icon')
				this.#labelElements.set(id, iconElement)
			}
			iconElement.src = label.icon
			iconElement.alt = label.name
			iconElement.classList.toggle('faded', Boolean(faded))
			iconElement.title = formatLabelTitle(label, comment, { removed, removedAt, removedComment })
			if (previouslyShownLabelIds && !previouslyShownLabelIds.has(id)) {
				this.#markExpanding(iconElement)
			}

			return iconElement
		})

		for (const [id, element] of this.#labelElements) {
			if (!activeLabelIds.has(id)) {
				this.#unmarkExpanding(element)
				this.#labelElements.delete(id)
			}
		}

		if (hiddenCount > 0) {
			const hiddenTitles = [
				...hiddenBadgeIndices.map(index => this.#badgeTitle(badges[index])),
				...hiddenLabels.map(({ label, comment, removed, removedAt, removedComment }) => {
					return formatLabelTitle(label, comment, { removed, removedAt, removedComment })
				})
			]

			children.push(this.#updateMoreElement(hiddenCount, hiddenTitles))
		} else {
			this.#moreElement = null
		}

		const current = this.#iconsElement.children
		const unchanged = current.length === children.length &&
			children.every((child, index) => current[index] === child)

		if (!unchanged) this.#iconsElement.replaceChildren(...children)
	}

	#updateMoreElement(hiddenCount, hiddenTitles) {
		if (!this.#moreElement) {
			const moreElement = document.createElement('span')
			const expand = event => {
				event.preventDefault()
				event.stopPropagation()
				this.#expanded = true
				this.render({ animateExpansion: true })
			}

			moreElement.classList.add('chatter-labels-more')
			moreElement.setAttribute('role', 'button')
			moreElement.tabIndex = 0
			moreElement.addEventListener('click', expand)
			moreElement.addEventListener('keydown', event => {
				if (event.key === 'Enter' || event.key === ' ') expand(event)
			})
			this.#moreElement = moreElement
		}

		const titles = hiddenTitles.filter(Boolean)
		const actionLabel = `Show ${hiddenCount} more`
		const text = `+${hiddenCount}`
		const title = titles.length
			? titles.join('\n')
			: actionLabel
		const ariaLabel = titles.length
			? `${actionLabel}: ${titles.map(entry => entry.replaceAll('\n', ' — ')).join(', ')}`
			: actionLabel

		if (this.#moreElement.textContent !== text) this.#moreElement.textContent = text
		if (this.#moreElement.title !== title) this.#moreElement.title = title
		if (this.#moreElement.getAttribute('aria-label') !== ariaLabel) {
			this.#moreElement.setAttribute('aria-label', ariaLabel)
		}

		return this.#moreElement
	}

	#badgeTitle(badge) {
		const domTitle = readBadgeTitle(badge.slot, badge.leaf)

		if (domTitle) return domTitle
		if (badge.resolvedTitle) return badge.resolvedTitle

		const info = this.#chat.badgeInfoFrom?.(badge.leaf) ??
			(badge.slot !== badge.leaf ? this.#chat.badgeInfoFrom?.(badge.slot) : undefined)
		const resolvedTitle = info?.title?.trim()

		if (resolvedTitle) return resolvedTitle

		return twitchBadgeTitle(badge.setId ?? info?.setId) ?? 'Chat badge'
	}

	#discoverBadges(usernameElement) {
		if (!this.#chat.kind.usernameSelector ||
			this.#chat.kind.name === 'whispers' ||
			this.#chat.kind.name === 'whisper-dialog') {
			return []
		}

		const selector = this.#chat.kind.site === 'lurkology'
			? lurkologyBadgeLeafSelector
			: twitchBadgeLeafSelector
		const matches = [...this.#element.querySelectorAll(selector)].filter(node => {
			if (node.hidden || node.closest('[hidden]')) return false
			if (node.closest(ignoredAncestorSelector)) return false
			return Boolean(node.compareDocumentPosition(usernameElement) & Node.DOCUMENT_POSITION_FOLLOWING)
		})

		if (!matches.length) return []

		const leaves = matches.filter(node => !matches.some(other => other !== node && node.contains(other)))
		const slots = new Map()

		for (const leaf of leaves) {
			const slot = this.#slotForLeaf(leaf, leaves, usernameElement)

			if (!slots.has(slot)) slots.set(slot, leaf)
		}

		const resolveBadgeInfo = element => {
			if (this.#chat.badgeInfoFrom) return this.#chat.badgeInfoFrom(element)
			const setId = this.#chat.badgeSetIdFrom?.(element)

			return setId ? { setId } : undefined
		}

		return [...slots.entries()].map(([slot, leaf]) => ({
			slot,
			leaf,
			...classifyBadge(slot, leaf, resolveBadgeInfo)
		}))
	}

	#slotForLeaf(leaf, leaves, usernameElement) {
		const container = leaf.closest(badgeContainerSelector)

		if (container && this.#element.contains(container) && !container.contains(usernameElement)) {
			let slot = leaf

			while (slot.parentElement && slot.parentElement !== container) {
				slot = slot.parentElement
			}
			return slot
		}

		let slot = leaf

		while (
			slot.parentElement &&
			slot.parentElement !== this.#element &&
			!slot.parentElement.contains(usernameElement) &&
			!leaves.some(other => other !== leaf && slot.parentElement.contains(other))
		) {
			slot = slot.parentElement
		}
		return slot
	}

	#applyHiddenBadges(badges, shownBadgeIndices) {
		const nextHidden = new Set()

		for (const [index, badge] of badges.entries()) {
			if (shownBadgeIndices.has(index)) {
				badge.slot.removeAttribute(this.#hiddenAttribute)
			} else {
				this.#unmarkExpanding(badge.slot)
				badge.slot.setAttribute(this.#hiddenAttribute, '')
				nextHidden.add(badge.slot)
			}
		}

		for (const stale of this.#hiddenBadges) {
			if (!nextHidden.has(stale)) stale.removeAttribute(this.#hiddenAttribute)
		}

		this.#hiddenBadges = nextHidden
	}

	#unhideBadges() {
		for (const badge of this.#hiddenBadges) {
			badge.removeAttribute(this.#hiddenAttribute)
		}
		this.#hiddenBadges.clear()
	}

	#existingIcons() {
		const selector = this.constructor.iconsSelectorFor(this.#runtimeId)

		if (this.#chat.kind.usernameSelector) {
			return [...this.#element.querySelectorAll(selector)]
		}
		const icons = []

		for (let previous = this.#element.previousElementSibling;
			previous?.matches('.chatter-labels-icons');
			previous = previous.previousElementSibling) {
			if (previous.matches(selector)) icons.push(previous)
		}
		return icons
	}

	#markExpanding(element) {
		element.setAttribute(this.#expandingAttribute, '')
		this.#expandingElements.add(element)

		const finish = () => this.#unmarkExpanding(element)

		element.addEventListener('animationend', finish, { once: true })
		element.addEventListener('animationcancel', finish, { once: true })
	}

	#unmarkExpanding(element) {
		element.removeAttribute(this.#expandingAttribute)
		this.#expandingElements.delete(element)
	}

	#clearExpanding() {
		for (const element of this.#expandingElements) {
			element.removeAttribute(this.#expandingAttribute)
		}
		this.#expandingElements.clear()
	}

	destroy() {
		this.#clearExpanding()
		this.#unhideBadges()
		this.#labelElements.clear()
		this.#shownLabelIds.clear()
		this.#moreElement = null
		if (!this.#chat.kind.usernameSelector) this.#iconsElement?.remove()
	}

	#assignedLabels(userId) {
		if (!userId) return []

		const userAssignments = this.#chat.assignments.filter(assignment => assignment.user.id == userId)

		if (!userAssignments.length) return []

		return this.#chat.labels.flatMap(label => {
			if (!label.enabled) return []

			const assignment = userAssignments.find(assignment => assignment.label?.id == label.id)

			if (!assignment) return []

			const removed = Boolean(assignment.removedAt)
			const faded = Boolean(assignment.faded)

			if (removed && !faded) return []

			return [{
				label,
				comment: assignment.comment?.trim(),
				faded,
				removed,
				removedAt: assignment.formattedRemovedAt ?? '',
				removedComment: assignment.removedComment?.trim() ?? ''
			}]
		})
	}
}
