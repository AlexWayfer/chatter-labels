import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { mountMessageUserIdBridge } from '../scripts/content/page/message-user-id.js'

const mountIn = (window, runtimeId = 'test-ext') => {
	window.eval(`(${mountMessageUserIdBridge})(${JSON.stringify(runtimeId)})`)
}

const resolveIn = (window, element, runtimeId = 'test-ext') => {
	const attr = `data-chatter-labels-user-id-${runtimeId}`

	element.dispatchEvent(new window.Event(`chatter-labels:resolve-user-id:${runtimeId}`))
	const value = element.getAttribute(attr) ?? undefined

	element.removeAttribute(attr)
	return value
}

test('resolves chat authors through React ancestors and skips the AutoMod user', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		mountIn(window)
		const element = window.document.createElement('div')

		element.__reactFiber$test = {
			memoizedProps: {},
			return: {
				memoizedProps: { message: { user: { login: 'automod', id: 'wrong' } } },
				return: { memoizedProps: { message: { sender: { login: 'author', id: 42 } } } }
			}
		}
		window.document.body.append(element)
		assert.equal(resolveIn(window, element), '42')
		assert.equal(element.dataset.userId, undefined)
	} finally {
		window.close()
	}
})

for (const [className, props, expected] of [
	['whispers-list-item', { user: { id: 'peer' } }, 'peer'],
	['thread-message__message', { message: { from: 'author' } }, 'author'],
	['thread-message__message', { message: { from: { id: 'author' } } }, 'author'],
	['whispers__header', {
		data: {
			currentUser: { id: 'self' },
			whisperThread: { participants: [{ id: 'self' }, { id: 'peer' }] }
		}
	}, 'peer']
]) {
	test(`resolves ${className} from its own React data`, () => {
		const { window } = new JSDOM('', { runScripts: 'outside-only' })

		try {
			mountIn(window)
			const element = window.document.createElement('div')

			element.className = className
			element.__reactFiber$test = { memoizedProps: props }
			window.document.body.append(element)
			assert.equal(resolveIn(window, element), expected)
		} finally {
			window.close()
		}
	})
}

test('resolves FFZ message replacements through the participant map on a React ancestor', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		mountIn(window)
		window.document.body.innerHTML = '<div><div class="thread-message__message"><span class="thread-message__message--user-name">名前</span></div></div>'
		const parent = window.document.body.firstElementChild

		parent.__reactFiber$test = {
			memoizedProps: {
				participantsByID: {
					self: { id: 'self', displayName: 'Self', login: 'self' },
					peer: { id: 'peer', displayName: '名前', login: 'peer' }
				}
			}
		}
		const message = parent.firstElementChild

		assert.equal(resolveIn(window, message), 'peer')
	} finally {
		window.close()
	}
})

test('reads committed React props and clears stale IDs when a whisper row is reused', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		mountIn(window)
		const element = window.document.createElement('div')
		const oldRoot = { stateNode: {} }
		const currentRoot = { stateNode: oldRoot.stateNode }

		oldRoot.stateNode.current = currentRoot
		element.className = 'whispers-list-item'
		element.dataset.userId = 'legacy-owned'
		element.__reactFiber$test = {
			memoizedProps: { user: { id: 'old' } },
			return: oldRoot,
			alternate: { memoizedProps: { user: { id: 'new' } }, return: currentRoot }
		}
		window.document.body.append(element)
		assert.equal(resolveIn(window, element), 'new')
		assert.equal(element.dataset.userId, 'legacy-owned', 'must not overwrite legacy dataset.userId')
		element.__reactFiber$test.alternate.memoizedProps = {}
		assert.equal(resolveIn(window, element), undefined)
		assert.equal(element.dataset.userId, 'legacy-owned')
	} finally {
		window.close()
	}
})

test('isolates multiple copies alongside a legacy global MessageUserId declaration and cleans up on teardown', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		window.eval('class MessageUserId {}')
		mountIn(window, 'first-copy')
		mountIn(window, 'first-copy')
		mountIn(window, 'second-copy')
		const element = window.document.createElement('div')

		element.__reactFiber$test = { memoizedProps: { message: { user: { login: 'author', id: '77' } } } }
		window.document.body.append(element)
		assert.equal(resolveIn(window, element, 'first-copy'), '77')
		assert.equal(resolveIn(window, element, 'second-copy'), '77')
		window.document.dispatchEvent(new window.Event('chatter-labels:teardown:first-copy'))
		assert.equal(resolveIn(window, element, 'first-copy'), undefined)
		assert.equal(resolveIn(window, element, 'second-copy'), '77')
	} finally {
		window.close()
	}
})

test('resolves Twitch badge set IDs from badge fibers and message displayBadges', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		mountIn(window)
		window.document.body.innerHTML = `
			<div class="chat-line__message">
				<span class="chat-line__message--badges">
					<button data-a-target="chat-badge"><img class="chat-badge" alt="Модератор"></button>
					<button data-a-target="chat-badge"><img class="chat-badge" alt="Подписчик"></button>
				</span>
			</div>
		`
		const [modButton, subButton] = window.document.querySelectorAll('button')

		const resolveBadge = element => {
			const attr = 'data-chatter-labels-badge-test-ext'
			const titleAttr = 'data-chatter-labels-badge-title-test-ext'

			element.dispatchEvent(new window.Event('chatter-labels:resolve-badge:test-ext'))
			const setId = element.getAttribute(attr) ?? undefined
			const title = element.getAttribute(titleAttr) ?? undefined

			element.removeAttribute(attr)
			element.removeAttribute(titleAttr)
			return { setId, title }
		}

		modButton.__reactFiber$test = {
			memoizedProps: { badge: { setID: 'moderator', version: '1', title: 'Moderator' } }
		}
		subButton.querySelector('img').__reactFiber$test = {
			memoizedProps: {},
			return: { memoizedProps: { badge: { id: 'subscriber', version: '12', description: 'Subscriber (1-Year)' } } }
		}

		assert.deepEqual(resolveBadge(modButton.querySelector('img')), { setId: 'moderator', title: 'Moderator' })
		assert.deepEqual(
			resolveBadge(subButton.querySelector('img')),
			{ setId: 'subscriber', title: 'Subscriber (1-Year)' }
		)
		assert.equal(modButton.querySelector('img').hasAttribute('data-chatter-labels-badge-test-ext'), false)
	} finally {
		window.close()
	}
})

test('resolves FFZ and Twitch campaign badge titles from window.ffz, React message props, and FFZ tooltips', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		mountIn(window)
		window.document.body.innerHTML = `
			<div class="chat-line__message">
				<span class="chat-line__message--badges">
					<span class="ffz-tooltip ffz-badge" data-provider="twitch" data-badge="campaign_26819117_8029daa4-4685-4373-83fe-3e1397d51227_mw" data-version="1" data-tooltip-type="badge"></span>
					<span class="ffz-tooltip ffz-badge" data-badge="campaign_addon_no_provider" data-tooltip-type="badge"></span>
					<span class="ffz-tooltip ffz-badge" data-provider="twitch" data-badge="subscriber" data-version="6" data-tooltip-type="badge"></span>
					<span class="ffz-tooltip ffz-badge" data-provider="ffz" data-badge="tooltip-only" data-version="1" data-tooltip-type="badge"></span>
				</span>
			</div>
		`
		const line = window.document.querySelector('.chat-line__message')

		line.__reactFiber$test = {
			memoizedProps: {
				channelID: '777',
				channelLogin: 'streamer',
				message: { id: 'm1', user: { id: '1', login: 'one' } }
			}
		}

		const badgeService = {
			badges: {
				campaign_addon_no_provider: { versions: new Map([[1, { title: '7TV Subscriber' }]]) }
			},
			getTwitchBadge(badgeId, version) {
				if (badgeId === 'campaign_26819117_8029daa4-4685-4373-83fe-3e1397d51227_mw' && version === '1') {
					return { title: 'Polakofon 2026' }
				}
			}
		}
		const chatService = {
			rooms: new Map([
				[777, {
					badges: {
						subscriber: { versions: new Map([[6, { title: '6-Month Subscriber' }]]) }
					}
				}]
			])
		}
		const tooltipService = {
			types: {
				badge(target) {
					if (target.dataset.badge === 'tooltip-only') {
						const div = window.document.createElement('div')

						div.textContent = 'Custom Event Badge'
						return div
					}
				}
			}
		}

		window.ffz = {
			resolve(name) {
				if (name === 'chat.badges' || name === 'badges') return badgeService
				if (name === 'chat') return chatService
				if (name === 'tooltips' || name === 'site.tooltips') return tooltipService
			}
		}

		const resolveBadge = element => {
			const attr = 'data-chatter-labels-badge-test-ext'
			const titleAttr = 'data-chatter-labels-badge-title-test-ext'

			element.dispatchEvent(new window.Event('chatter-labels:resolve-badge:test-ext'))
			const setId = element.getAttribute(attr) ?? undefined
			const title = element.getAttribute(titleAttr) ?? undefined

			element.removeAttribute(attr)
			element.removeAttribute(titleAttr)
			return { setId, title }
		}

		const [campaignBadge, addonBadge, roomSubBadge, tipOnlyBadge] = window.document.querySelectorAll('.ffz-badge')

		assert.deepEqual(resolveBadge(campaignBadge), {
			setId: 'campaign_26819117_8029daa4-4685-4373-83fe-3e1397d51227_mw',
			title: 'Polakofon 2026'
		})
		assert.deepEqual(resolveBadge(addonBadge), {
			setId: undefined,
			title: '7TV Subscriber'
		})
		assert.deepEqual(resolveBadge(roomSubBadge), {
			setId: 'subscriber',
			title: '6-Month Subscriber'
		})
		assert.deepEqual(resolveBadge(tipOnlyBadge), {
			setId: undefined,
			title: 'Custom Event Badge'
		})
	} finally {
		window.close()
	}
})

test('resolves VOD chat authors from React messageContext and badges from schemaBadge, VOD badgeSets, and FFZ room data', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		mountIn(window)
		window.document.body.innerHTML = `
			<div class="vod-message">
				<div>
					<span>
						<div><img class="chat-badge" alt="Значок «Модератор»"></div>
						<div><img class="chat-badge"></div>
					</span>
					<a class="video-chat__message-author" href="/one"><span class="chat-author__display-name">One</span></a>
				</div>
			</div>
			<div class="vod-message">
				<div class="tw-flex-grow-1" data-room-id="26819117" data-room="melharucos" data-user-id="160858481" data-user="wir4uk">
					<span class="chat-line__message--badges">
						<span class="ffz-tooltip ffz-badge" data-provider="twitch" data-badge="subscriber" data-version="6" data-tooltip-type="badge"></span>
					</span>
					<a class="video-chat__message-author" href="https://www.twitch.tv/wir4uk"><span class="chat-author__display-name">wir4uk</span></a>
				</div>
			</div>
			<div class="vod-message" id="commenter-fallback"></div>
		`
		const [nativeVod, ffzVod, fallbackVod] = window.document.querySelectorAll('.vod-message')
		const badgeSets = {
			channelsBySet: new Map([
				['campaign-vod', new Map([['1', { title: 'VOD Campaign Badge' }]])]
			]),
			globalsBySet: new Map([
				['flameborn-sigil', { versions: new Map([['1', { title: 'Flameborn Sigil' }]]) }]
			])
		}

		nativeVod.__reactFiber$test = {
			memoizedProps: {},
			return: {
				memoizedProps: {
					badgeSets,
					messageContext: {
						author: { id: '1400559407', name: 'one', displayName: 'One' },
						comment: { channelId: '26819117', commenter: '1400559407' }
					}
				}
			}
		}
		fallbackVod.__reactFiber$test = {
			memoizedProps: {
				messageContext: {
					comment: { channelId: '26819117', commenter: '998877' }
				}
			}
		}

		const [modImg, campaignImg] = nativeVod.querySelectorAll('img.chat-badge')
		const badgeListFiber = {
			memoizedProps: {
				badgesToRender: { 'moderator': '1', 'campaign-vod': '1' },
				badgeSets
			},
			return: nativeVod.__reactFiber$test
		}

		modImg.__reactFiber$test = {
			memoizedProps: {},
			return: {
				memoizedProps: { label: 'Moderator' },
				return: {
					memoizedProps: {
						schemaBadge: { setID: 'moderator', version: '1', title: 'Moderator' }
					},
					return: badgeListFiber
				}
			}
		}
		campaignImg.__reactFiber$test = {
			memoizedProps: {},
			return: {
				memoizedProps: {
					schemaBadge: { setID: 'campaign-vod', version: '1' }
				},
				return: badgeListFiber
			}
		}

		window.ffz = {
			resolve(name) {
				if (name === 'chat') {
					return {
						rooms: new Map([
							[26819117, {
								badges: {
									subscriber: { versions: new Map([[6, { title: '6-Month Subscriber' }]]) }
								}
							}]
						])
					}
				}
			}
		}

		const resolveBadge = element => {
			const attr = 'data-chatter-labels-badge-test-ext'
			const titleAttr = 'data-chatter-labels-badge-title-test-ext'

			element.dispatchEvent(new window.Event('chatter-labels:resolve-badge:test-ext'))
			const setId = element.getAttribute(attr) ?? undefined
			const title = element.getAttribute(titleAttr) ?? undefined

			element.removeAttribute(attr)
			element.removeAttribute(titleAttr)
			return { setId, title }
		}

		assert.equal(resolveIn(window, nativeVod), '1400559407')
		assert.equal(resolveIn(window, fallbackVod), '998877')
		assert.deepEqual(resolveBadge(modImg), { setId: 'moderator', title: 'Moderator' })
		assert.deepEqual(resolveBadge(campaignImg), { setId: 'campaign-vod', title: 'VOD Campaign Badge' })
		assert.deepEqual(resolveBadge(ffzVod.querySelector('.ffz-badge')), {
			setId: 'subscriber',
			title: '6-Month Subscriber'
		})
	} finally {
		window.close()
	}
})

test('resolves committed message and badge props after an in-place update followed by an ancestor bailout', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		mountIn(window)
		window.document.body.innerHTML = `
			<div class="chat-input-tray__open">
				<div class="chat-line__message">
					<span class="chat-line__message--badges">
						<button data-a-target="chat-badge"><img class="chat-badge"></button>
					</span>
					<span class="chat-line__username">User 1</span>
				</div>
			</div>
		`
		const line = window.document.querySelector('.chat-line__message')
		const badge = window.document.querySelector('img.chat-badge')
		const resolveBadge = element => {
			const attr = 'data-chatter-labels-badge-test-ext'
			const titleAttr = 'data-chatter-labels-badge-title-test-ext'

			element.dispatchEvent(new window.Event('chatter-labels:resolve-badge:test-ext'))
			const setId = element.getAttribute(attr) ?? undefined
			const title = element.getAttribute(titleAttr) ?? undefined

			element.removeAttribute(attr)
			element.removeAttribute(titleAttr)
			return { setId, title }
		}

		const fiberRoot = {}
		const rootA = { stateNode: fiberRoot }
		const trayA = { memoizedProps: {}, return: rootA }
		const cardA = {
			memoizedProps: { message: { id: 'm1', user: { id: '1', login: 'labeled' } } },
			return: trayA
		}
		const lineA = {
			memoizedProps: { message: { id: 'm1', user: { id: '1', login: 'labeled' } } },
			return: cardA
		}
		const divA = { memoizedProps: {}, return: lineA }
		const badgeA = {
			memoizedProps: { badge: { setID: 'vip', version: '1', title: 'VIP' } },
			return: divA
		}

		rootA.child = trayA
		trayA.child = cardA
		cardA.child = lineA
		lineA.child = divA
		divA.child = badgeA
		fiberRoot.current = rootA
		line.__reactFiber$test = divA
		badge.__reactFiber$test = badgeA

		assert.equal(resolveIn(window, line), '1')
		assert.deepEqual(resolveBadge(badge), { setId: 'vip', title: 'VIP' })

		// Render 2: tray switches reply target in place without replacing DOM nodes.
		const rootB = { stateNode: fiberRoot, alternate: rootA }
		const trayB = { memoizedProps: {}, return: rootB, alternate: trayA }
		const cardB = {
			memoizedProps: { message: { id: 'm2', user: { id: '2', login: 'ivan_kulagin' } } },
			return: trayB,
			alternate: cardA
		}
		const lineB = {
			memoizedProps: { message: { id: 'm2', user: { id: '2', login: 'ivan_kulagin' } } },
			return: cardB,
			alternate: lineA
		}
		const divB = { memoizedProps: {}, return: lineB, alternate: divA }
		const badgeB = {
			memoizedProps: { badge: { setID: 'moderator', version: '1', title: 'Moderator' } },
			return: divB,
			alternate: badgeA
		}

		rootA.alternate = rootB
		trayA.alternate = trayB
		cardA.alternate = cardB
		lineA.alternate = lineB
		divA.alternate = divB
		badgeA.alternate = badgeB
		rootB.child = trayB
		trayB.child = cardB
		cardB.child = lineB
		lineB.child = divB
		divB.child = badgeB
		fiberRoot.current = rootB

		assert.equal(resolveIn(window, line), '2')
		assert.deepEqual(resolveBadge(badge), { setId: 'moderator', title: 'Moderator' })

		// Render 3: typing in chat input flips fiberRoot.current back to rootA while trayA bails out.
		rootA.child = trayA
		trayA.child = cardB
		fiberRoot.current = rootA

		assert.equal(resolveIn(window, line), '2')
		assert.deepEqual(resolveBadge(badge), { setId: 'moderator', title: 'Moderator' })
	} finally {
		window.close()
	}
})

test('does not inherit a thread parent author from ancestors above a message list container', () => {
	const { window } = new JSDOM('', { runScripts: 'outside-only' })

	try {
		mountIn(window)
		window.document.body.innerHTML = `
			<div class="chat-input-tray__open">
				<div class="base-chat-replies-list">
					<div class="reply-list-item">
						<div class="chat-line__message">
							<span class="chat-line__username">Unknown</span>
						</div>
					</div>
				</div>
			</div>
		`
		const repliesList = window.document.querySelector('.base-chat-replies-list')
		const replyLine = window.document.querySelector('.chat-line__message')
		const trayFiber = {
			memoizedProps: { message: { id: 'parent', user: { id: '1', login: 'thread_op' } } }
		}
		const listFiber = {
			stateNode: repliesList,
			memoizedProps: {},
			return: trayFiber
		}

		replyLine.__reactFiber$test = {
			memoizedProps: { message: { id: 'deleted-reply' } },
			return: listFiber
		}

		assert.equal(resolveIn(window, replyLine), undefined)
	} finally {
		window.close()
	}
})
