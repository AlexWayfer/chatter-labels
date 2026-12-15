export const BADGE_LIMIT_ALL = 0
export const MIN_BADGE_LIMIT = 2
export const DEFAULT_BADGE_LIMIT = 3
export const MAX_BADGE_LIMIT = 5
export const ALL_BADGES_POSITION = MAX_BADGE_LIMIT + 1

export const BADGE_CATEGORIES = [
	{ id: 'Role', title: 'Channel role' },
	{ id: 'Prediction', title: 'Prediction' },
	{ id: 'Label', title: 'Chatter labels' },
	{ id: 'Subscription', title: 'Subscription' },
	{ id: 'OtherTwitch', title: 'Other Twitch badges' },
	{ id: 'ThirdParty', title: '7TV, FFZ, and BTTV' }
]

export const DEFAULT_BADGE_ORDER = BADGE_CATEGORIES.map(category => category.id)

const knownCategories = new Set(DEFAULT_BADGE_ORDER)

const roleBadgeSets = new Set([
	'broadcaster',
	'moderator',
	'lead_moderator',
	'vip',
	'staff',
	'admin',
	'global_mod',
	'artist-badge'
])

const twitchBadgeTitles = new Map([
	['broadcaster', 'Broadcaster'],
	['moderator', 'Moderator'],
	['lead_moderator', 'Lead Moderator'],
	['vip', 'VIP'],
	['staff', 'Twitch Staff'],
	['admin', 'Twitch Admin'],
	['global_mod', 'Global Moderator'],
	['artist-badge', 'Artist'],
	['ambassador', 'Twitch Ambassador'],
	['partner', 'Verified'],
	['predictions', 'Prediction'],
	['subscriber', 'Subscriber'],
	['founder', 'Founder'],
	['sub-gifter', 'Sub Gifter'],
	['bits', 'Cheer'],
	['bits-leader', 'Bits Leader'],
	['premium', 'Prime Gaming'],
	['turbo', 'Twitch Turbo'],
	['hype-train', 'Hype Train'],
	['moments', 'Moments'],
	['no_audio', 'Watching Without Audio'],
	['no_video', 'Listening Only']
])

export function badgeLimitFromStored(stored) {
	if (stored == null || stored === '') return DEFAULT_BADGE_LIMIT

	const numeric = Number(stored)

	if (!Number.isFinite(numeric)) return DEFAULT_BADGE_LIMIT

	const integer = Math.trunc(numeric)

	if (integer === BADGE_LIMIT_ALL) return BADGE_LIMIT_ALL
	return Math.min(MAX_BADGE_LIMIT, Math.max(MIN_BADGE_LIMIT, integer))
}

export function badgeOrderFromStored(stored) {
	let raw = []

	if (Array.isArray(stored)) raw = stored
	else if (typeof stored === 'string') raw = stored.split(',')

	const order = []

	for (const entry of raw) {
		const id = String(entry).trim()

		if (knownCategories.has(id) && !order.includes(id)) order.push(id)
	}

	for (const [index, category] of DEFAULT_BADGE_ORDER.entries()) {
		if (order.includes(category)) continue

		const previous = DEFAULT_BADGE_ORDER
			.slice(0, index)
			.findLast(candidate => order.includes(candidate))
		const insertAt = previous ? order.indexOf(previous) + 1 : 0

		order.splice(insertAt, 0, category)
	}

	return order
}

export function storedBadgeOrder(order) {
	return badgeOrderFromStored(order).join(',')
}

export function twitchBadgeCategory(setId) {
	if (roleBadgeSets.has(setId)) return 'Role'
	if (setId === 'predictions') return 'Prediction'
	if (setId === 'subscriber' || setId === 'founder') return 'Subscription'
	return 'OtherTwitch'
}

export function twitchBadgeTitle(setId) {
	if (typeof setId !== 'string') return undefined
	return twitchBadgeTitles.get(setId.trim().toLowerCase())
}

export function formatLabelTitle(label, comment, { removed = false, removedAt = '', removedComment = '' } = {}) {
	const trimmed = comment?.trim()
	const firstLine = trimmed ? `${label.name} (${trimmed})` : label.name

	if (!removed) return firstLine

	const trimmedRemovedAt = removedAt?.trim() ?? ''
	const trimmedRemovedComment = removedComment?.trim() ?? ''
	const prefix = trimmedRemovedAt ? `Removed ${trimmedRemovedAt}` : 'Removed'
	const secondLine = trimmedRemovedComment ? `${prefix}: ${trimmedRemovedComment}` : prefix

	return `${firstLine}\n${secondLine}`
}

export function collapseIcons(
	badges,
	labels,
	{ limit = DEFAULT_BADGE_LIMIT, order = DEFAULT_BADGE_ORDER, labelRank } = {}
) {
	const normalizedLimit = limit == null ? BADGE_LIMIT_ALL : badgeLimitFromStored(limit)
	const slots = [
		...badges.map((badge, index) => ({
			category: badge.category,
			rank: 0,
			index
		})),
		...labels.map((entry, offset) => ({
			category: 'Label',
			rank: labelRank?.get(String(entry.label.id)) ?? offset,
			index: badges.length + offset
		}))
	]

	if (normalizedLimit === BADGE_LIMIT_ALL || slots.length <= normalizedLimit) {
		return {
			shownBadgeIndices: new Set(badges.map((_, index) => index)),
			hiddenBadgeIndices: [],
			shownLabels: [...labels],
			hiddenLabels: [],
			hiddenCount: 0
		}
	}

	const kept = Math.max(1, normalizedLimit - 1)
	const normalizedOrder = badgeOrderFromStored(order)
	const priority = new Map(normalizedOrder.map((category, index) => [category, index]))
	const ranked = slots
		.map((_, index) => index)
		.sort((left, right) => {
			const leftPriority = priority.get(slots[left].category) ?? Number.MAX_SAFE_INTEGER
			const rightPriority = priority.get(slots[right].category) ?? Number.MAX_SAFE_INTEGER

			if (leftPriority !== rightPriority) return leftPriority - rightPriority
			if (slots[left].rank !== slots[right].rank) return slots[left].rank - slots[right].rank
			return left - right
		})

	const shown = new Set()
	let labelShown = false

	for (const index of ranked) {
		const isLabel = slots[index].category === 'Label'

		if (shown.size < kept && !(isLabel && labelShown)) {
			shown.add(index)
			labelShown = labelShown || isLabel
		}
	}

	for (const index of ranked) {
		if (shown.size >= kept) break
		if (!shown.has(index)) shown.add(index)
	}

	const shownBadgeIndices = new Set()
	const hiddenBadgeIndices = []
	const shownLabels = []
	const hiddenLabels = []

	for (const index of slots.keys()) {
		if (shown.has(index)) {
			if (index < badges.length) shownBadgeIndices.add(index)
			else shownLabels.push(labels[index - badges.length])
		} else if (index < badges.length) {
			hiddenBadgeIndices.push(index)
		} else {
			hiddenLabels.push(labels[index - badges.length])
		}
	}

	return {
		shownBadgeIndices,
		hiddenBadgeIndices,
		shownLabels,
		hiddenLabels,
		hiddenCount: slots.length - shown.size
	}
}
