import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
	ALL_BADGES_POSITION,
	BADGE_CATEGORIES,
	BADGE_LIMIT_ALL,
	DEFAULT_BADGE_LIMIT,
	DEFAULT_BADGE_ORDER,
	MAX_BADGE_LIMIT,
	MIN_BADGE_LIMIT,
	badgeLimitFromStored,
	badgeOrderFromStored,
	collapseIcons,
	formatLabelTitle,
	storedBadgeOrder,
	twitchBadgeCategory,
	twitchBadgeTitle
} from '../scripts/models/badge-collapse.js'
import { OptionsStorage } from '../scripts/storage/options.js'

const label = (id, name = id, comment = '') => ({ label: { id, name }, comment })
const badge = category => ({ category })

test('normalizes stored badge limit with default 3 and preserves All', () => {
	assert.equal(DEFAULT_BADGE_LIMIT, 3)
	assert.equal(ALL_BADGES_POSITION, 6)
	assert.equal(badgeLimitFromStored(undefined), 3)
	assert.equal(badgeLimitFromStored(null), 3)
	assert.equal(badgeLimitFromStored('invalid'), 3)
	assert.equal(badgeLimitFromStored(BADGE_LIMIT_ALL), BADGE_LIMIT_ALL)
	assert.equal(badgeLimitFromStored('0'), BADGE_LIMIT_ALL)
	assert.equal(badgeLimitFromStored(1), MIN_BADGE_LIMIT)
	assert.equal(badgeLimitFromStored(-5), MIN_BADGE_LIMIT)
	assert.equal(badgeLimitFromStored(4), 4)
	assert.equal(badgeLimitFromStored('5'), 5)
	assert.equal(badgeLimitFromStored(9), MAX_BADGE_LIMIT)
})

test('normalizes stored badge category order and inserts missing categories in place', () => {
	assert.deepEqual(
		DEFAULT_BADGE_ORDER,
		['Role', 'Prediction', 'Label', 'Subscription', 'OtherTwitch', 'ThirdParty']
	)
	assert.equal(BADGE_CATEGORIES.length, 6)
	assert.deepEqual(badgeOrderFromStored(null), DEFAULT_BADGE_ORDER)
	assert.deepEqual(badgeOrderFromStored(''), DEFAULT_BADGE_ORDER)

	const reversed = [...DEFAULT_BADGE_ORDER].reverse()

	assert.deepEqual(badgeOrderFromStored(storedBadgeOrder(reversed)), reversed)
	assert.deepEqual(badgeOrderFromStored(reversed), reversed)
	assert.deepEqual(
		badgeOrderFromStored('Subscription,Gone,Role,Subscription,ThirdParty,Label'),
		['Subscription', 'OtherTwitch', 'Role', 'Prediction', 'ThirdParty', 'Label']
	)
	assert.equal(badgeOrderFromStored('Label,Prediction')[0], 'Role')
})

test('classifies Twitch badge set IDs like CustomTV', () => {
	for (const setId of [
		'broadcaster',
		'moderator',
		'lead_moderator',
		'vip',
		'staff',
		'admin',
		'global_mod',
		'artist-badge'
	]) {
		assert.equal(twitchBadgeCategory(setId), 'Role', setId)
	}
	assert.equal(twitchBadgeCategory('predictions'), 'Prediction')
	assert.equal(twitchBadgeCategory('subscriber'), 'Subscription')
	assert.equal(twitchBadgeCategory('founder'), 'Subscription')
	for (const setId of ['bits', 'sub-gifter', 'premium', 'turbo', 'no_audio', 'glhf-pledge']) {
		assert.equal(twitchBadgeCategory(setId), 'OtherTwitch', setId)
	}
	assert.equal(twitchBadgeTitle('moderator'), 'Moderator')
	assert.equal(twitchBadgeTitle('subscriber'), 'Subscriber')
	assert.equal(twitchBadgeTitle('vip'), 'VIP')
	assert.equal(twitchBadgeTitle('campaign_26819117_8029daa4-4685-4373-83fe-3e1397d51227_mw'), undefined)
})

test('shows every icon when limit is All or count does not exceed limit', () => {
	const badges = [badge('Subscription'), badge('OtherTwitch')]
	const labels = [label('angry', 'Angry'), label('friend', 'Friend', 'Met on stream')]
	const unlimited = collapseIcons(badges, labels, { limit: BADGE_LIMIT_ALL })

	assert.deepEqual([...unlimited.shownBadgeIndices], [0, 1])
	assert.deepEqual(unlimited.shownLabels, labels)
	assert.equal(unlimited.hiddenCount, 0)

	const exact = collapseIcons(badges, [labels[0]], { limit: 3 })

	assert.deepEqual([...exact.shownBadgeIndices], [0, 1])
	assert.deepEqual(exact.shownLabels, [labels[0]])
	assert.equal(exact.hiddenCount, 0)
})

test('counts the hidden counter as the last place when icon count exceeds limit', () => {
	const badges = [
		badge('Role'),
		badge('Subscription'),
		badge('OtherTwitch')
	]
	const labels = [label('friend', 'Friend', 'Trusted chatter')]
	const result = collapseIcons(badges, labels, { limit: 3 })

	assert.deepEqual([...result.shownBadgeIndices], [0])
	assert.deepEqual(result.hiddenBadgeIndices, [1, 2])
	assert.deepEqual(result.shownLabels, labels)
	assert.deepEqual(result.hiddenLabels, [])
	assert.equal(result.hiddenCount, 2)
})

test('keeps only the highest-ranked label in the first pass and fills leftover places with extra labels', () => {
	const ignore = label('ignore', 'Ignore', 'Spam')
	const friend = label('friend', 'Friend')
	const angry = label('angry', 'Angry')
	const labelRank = new Map([['ignore', 0], ['friend', 1], ['angry', 2]])

	const withRoleAndSub = collapseIcons(
		[badge('Role'), badge('Subscription'), badge('Prediction')],
		[friend, ignore],
		{ limit: 4, labelRank }
	)

	assert.deepEqual([...withRoleAndSub.shownBadgeIndices], [0, 2])
	assert.deepEqual(withRoleAndSub.shownLabels, [ignore])
	assert.equal(withRoleAndSub.hiddenCount, 2)

	const extraLabelsAfterOtherTwitch = collapseIcons(
		[badge('OtherTwitch')],
		[angry, friend, ignore, label('unranked', 'Unranked')],
		{ limit: 4, labelRank }
	)

	assert.deepEqual([...extraLabelsAfterOtherTwitch.shownBadgeIndices], [0])
	assert.deepEqual(extraLabelsAfterOtherTwitch.shownLabels, [friend, ignore])
	assert.equal(extraLabelsAfterOtherTwitch.hiddenCount, 2)

	const labelsOnly = collapseIcons(
		[],
		[ignore, friend, angry, label('fourth', 'Fourth', 'Note')],
		{ limit: 3, labelRank }
	)

	assert.deepEqual(labelsOnly.shownLabels, [ignore, friend])
	assert.deepEqual(labelsOnly.hiddenLabels.map(entry => entry.label.id), ['angry', 'fourth'])
	assert.equal(labelsOnly.hiddenCount, 2)
})

test('applies custom category order while keeping left-to-right badge order', () => {
	const badges = [
		badge('Role'),
		badge('Subscription'),
		badge('OtherTwitch'),
		badge('Prediction')
	]
	const result = collapseIcons(badges, [], {
		limit: 3,
		order: ['OtherTwitch', 'Subscription', 'Role', 'Prediction', 'Label', 'ThirdParty']
	})

	assert.deepEqual([...result.shownBadgeIndices], [1, 2])
	assert.equal(result.hiddenCount, 2)
})

test('OptionsStorage loads defaults and persists badgeLimit and badgeOrder', async () => {
	const saved = {}
	const originalChrome = globalThis.chrome

	globalThis.chrome = {
		storage: {
			onChanged: { addListener() {}, removeListener() {} },
			local: { async set() {} },
			sync: {
				async get() {
					return { ...saved }
				},
				async set(values) {
					Object.assign(saved, values)
				}
			}
		}
	}

	try {
		const options = await OptionsStorage.create()

		assert.equal(await options.get('badgeLimit'), 3)
		assert.deepEqual(await options.get('badgeOrder'), DEFAULT_BADGE_ORDER)

		const customOrder = ['Label', 'Role', 'Prediction', 'Subscription', 'OtherTwitch', 'ThirdParty']

		await options.set('badgeLimit', 0)
		await options.set('badgeOrder', storedBadgeOrder(customOrder))
		assert.equal(saved.badgeLimit, 0)
		assert.equal(saved.badgeOrder, 'Label,Role,Prediction,Subscription,OtherTwitch,ThirdParty')
		assert.equal(await options.get('badgeLimit'), 0)
		assert.deepEqual(await options.get('badgeOrder'), customOrder)
		options.destroy()
	} finally {
		globalThis.chrome = originalChrome
	}
})

test('formats label tooltip with assignment comment and optional removal date and reason', () => {
	const item = { id: 'offensive', name: 'Offensive' }

	assert.equal(formatLabelTitle(item, ''), 'Offensive')
	assert.equal(formatLabelTitle(item, 'Rude'), 'Offensive (Rude)')
	assert.equal(
		formatLabelTitle(item, 'Rude', { removed: true, removedAt: '12/13/2026, 01:15 PM', removedComment: 'Apologized' }),
		'Offensive (Rude)\nRemoved 12/13/2026, 01:15 PM: Apologized'
	)
	assert.equal(
		formatLabelTitle(item, '', { removed: true, removedAt: '12/13/2026, 01:15 PM', removedComment: '' }),
		'Offensive\nRemoved 12/13/2026, 01:15 PM'
	)
	assert.equal(
		formatLabelTitle(item, 'Rude', { removed: true, removedAt: '', removedComment: 'Mistake' }),
		'Offensive (Rude)\nRemoved: Mistake'
	)
})
