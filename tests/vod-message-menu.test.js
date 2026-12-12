import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import { afterEach, mock, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { mountMessageUserIdBridge } from '../scripts/content/page/message-user-id.js'

const { window } = new JSDOM('', { url: 'https://www.twitch.tv/videos/2955440855' })

for (const name of ['document', 'Node', 'Element', 'Event', 'MutationObserver', 'DOMParser']) {
	globalThis[name] = window[name]
}
globalThis.chrome = {
	runtime: {
		id: 'test',
		getURL: path => new URL(`../${path}`, import.meta.url),
		onMessage: { addListener() {}, removeListener() {} },
		sendMessage: async () => ({ enabled: true })
	}
}
mountMessageUserIdBridge('test')

const fetchMock = mock.method(globalThis, 'fetch', async url => new Response(await readFile(url)))
const { Chat } = await import('../scripts/content/chat.js')
const { clearChannelCache } = await import('../scripts/content/channel-resolver.js')
const { TwitchAPI } = await import('../scripts/twitch/api.js')
const { VodMessageMenu } = await import('../scripts/content/vod-message-menu.js')

fetchMock.mock.restore()

const vodKind = Chat.KINDS.find(kind => kind.name === 'vod')
let chat
let vodMenu

afterEach(() => {
	vodMenu?.destroy()
	vodMenu = null
	chat?.destroy()
	chat = null
	document.body.replaceChildren()
	clearChannelCache()
	mock.restoreAll()
})

const createStorage = () => {
	const subscriptions = new Map()
	const storage = {
		labels: [{ id: 'friend', name: 'Friend', icon: 'https://example.com/friend.png', enabled: true }],
		assignments: [],
		get(key) {
			return this[key]
		},
		async set(key, value) {
			this[key] = value
			for (const callback of subscriptions.get(key) ?? []) callback(value)
		},
		subscribe(key, callback) {
			if (!subscriptions.has(key)) subscriptions.set(key, new Set())
			subscriptions.get(key).add(callback)
			return () => subscriptions.get(key).delete(callback)
		}
	}

	return { storage, subscriptions }
}

test('adds Edit Labels to the VOD message actions menu, opens an anchored popup, and survives message removal', async () => {
	const { storage, subscriptions } = createStorage()
	mock.method(TwitchAPI, 'fetchVideoChannel', async () => ({ id: '26819117', login: 'vod_owner' }))
	const lookup = mock.method(TwitchAPI, 'fetchUser', async () => {
		throw new Error('fetchUser should not be called when fiber provides user ID')
	})

	document.body.innerHTML = `
		<div class="video-chat__message-list-wrapper">
			<ul>
				<li>
					<div class="vod-message">
						<div class="vod-message__header"><button type="button"><p>4:31:23</p></button></div>
						<div>
							<div>
								<div>
									<span></span>
									<a class="tw-link video-chat__message-author" href="/max_meller" target="_blank">
										<span><span class="chat-author__display-name" data-a-user="max_meller">Max_meller</span></span>
									</a>
									<div class="video-chat__message"><span>:</span><span>frfr</span></div>
								</div>
								<div class="video-chat__message-menu video-chat__message-menu--force-visible">
									<div>
										<div>
											<button type="button" class="toggle-menu" aria-label="Message Actions Menu">⋮</button>
											<div>
												<div direction="bottom-right" role="dialog">
													<div class="tw-balloon">
														<div class="menu-list">
															<div><button type="button" class="tw-interactable"><div>Delete</div></button></div>
															<div><button type="button" class="tw-interactable"><div>Ban User</div></button></div>
															<div><button type="button" class="tw-interactable"><div>Report Max_meller</div></button></div>
														</div>
													</div>
												</div>
											</div>
										</div>
									</div>
								</div>
							</div>
						</div>
					</div>
				</li>
			</ul>
		</div>
	`
	const vodMessage = document.querySelector('.vod-message')
	const toggleButton = vodMessage.querySelector('button.toggle-menu')
	const balloon = vodMessage.querySelector('.tw-balloon')
	let authorClicks = 0
	let toggleClicks = 0

	vodMessage.__reactFiber$vod = {
		memoizedProps: {},
		return: {
			memoizedProps: {
				messageContext: {
					author: { id: '777', name: 'max_meller', displayName: 'Max_meller' },
					comment: { channelId: '26819117', commenter: '777', userBadges: {} }
				}
			}
		}
	}
	toggleButton.getBoundingClientRect = () => ({
		top: 120, left: 610, width: 28, height: 28, right: 638, bottom: 148
	})
	toggleButton.addEventListener('click', () => {
		toggleClicks++
		balloon.closest('[role="dialog"]').parentElement.remove()
	})
	vodMessage.querySelector('.video-chat__message-author').addEventListener('click', event => {
		event.preventDefault()
		authorClicks++
	})

	chat = new Chat(storage, storage.labels, storage.assignments, vodKind)
	chat.attachIfNeeded(document.body)
	const baselineSubscriptions = subscriptions.get('assignments')?.size ?? 0

	vodMenu = new VodMessageMenu(storage, chat)
	vodMenu.attachIfNeeded(document.body)
	vodMenu.attachIfNeeded(document.body)

	const items = balloon.querySelectorAll('.chatter-labels-vod-menu-item[data-chatter-labels-ext="test"]')

	assert.equal(items.length, 1)
	assert.equal(items[0].parentElement, balloon.querySelector('.menu-list'))
	const editButton = items[0].querySelector('button[type="button"]')

	assert.equal(editButton.textContent, 'Edit Labels')

	let shownPopovers = 0
	const originalAppend = document.body.append.bind(document.body)

	mock.method(document.body, 'append', (...nodes) => {
		for (const node of nodes) {
			if (node?.classList?.contains('chatter-labels-popup')) {
				node.showPopover = () => {
					shownPopovers++
				}
			}
		}
		return originalAppend(...nodes)
	})

	editButton.click()
	await setImmediate()

	assert.equal(toggleClicks, 1, 'clicking Edit Labels closes the Twitch message menu')
	assert.equal(authorClicks, 0)
	assert.equal(lookup.mock.callCount(), 0)
	assert.equal(shownPopovers, 1)

	const anchor = document.querySelector('.chatter-labels-vod-anchor[data-chatter-labels-ext="test"]')
	const popup = document.querySelector('.chatter-labels-popup.chatter-labels-vod-popup[data-chatter-labels-ext="test"]')

	assert.ok(anchor)
	assert.ok(popup)
	assert.equal(anchor.getAttribute('aria-hidden'), 'true')
	assert.equal(anchor.querySelector('button').tabIndex, -1)
	assert.equal(anchor.style.top, '120px')
	assert.equal(anchor.style.left, '610px')
	assert.equal(anchor.style.width, '28px')
	assert.equal(anchor.style.height, '28px')
	assert.equal(popup.getAttribute('aria-label'), 'Labels for Max_meller')

	// Assign a label while the message is still visible and verify VOD chat updates immediately
	popup.querySelector('input[name="label"]').checked = true
	popup.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
	await setImmediate()

	assert.equal(storage.assignments.length, 1)
	assert.equal(storage.assignments[0].user.id, '777')
	assert.equal(storage.assignments[0].user.login, 'max_meller')
	assert.equal(storage.assignments[0].user.username, 'Max_meller')
	assert.equal(vodMessage.querySelectorAll('img.chatter-labels-icon').length, 1)

	// Escape while open restores focus to the message menu toggle button
	mock.method(popup, 'matches', selector => selector === ':popover-open')
	popup.hidePopover = () => {}
	popup.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
	assert.equal(document.activeElement, toggleButton)

	// Removing the VOD message row during seek/playback must not destroy an open popup mid-edit
	vodMessage.closest('li').remove()
	await setImmediate()
	assert.equal(popup.isConnected, true)
	assert.equal(anchor.isConnected, true)

	// Closing the popover cleans up DOM and storage subscriptions
	const closeEvent = new Event('toggle')

	closeEvent.newState = 'closed'
	popup.dispatchEvent(closeEvent)
	assert.equal(popup.isConnected, false)
	assert.equal(anchor.isConnected, false)
	assert.equal(subscriptions.get('assignments').size, baselineSubscriptions)
})

test('resolves FrankerFaceZ reply rows and nickname overrides, and coexists with other extension copies', async () => {
	const { storage } = createStorage()
	mock.method(TwitchAPI, 'fetchVideoChannel', async () => ({ id: '26819117', login: 'vod_owner' }))

	document.body.innerHTML = `
		<div class="video-chat__message-list-wrapper">
			<div class="vod-message">
				<div class="tw-full-width">
					<div class="tw-flex">
						<div class="tw-flex-grow-1" data-user-id="111" data-user="parent_author">
							<a class="video-chat__message-author" href="/parent_author" target="_blank">
								<span class="chat-author__display-name">ParentAuthor</span>
							</a>
						</div>
						<div class="video-chat__message-menu"><button type="button">⋮</button></div>
					</div>
					<div class="vod-message__reply">
						<ul>
							<li>
								<div class="tw-flex">
									<div class="tw-flex-grow-1" data-user-id="222" data-user="reply_login">
										<a class="video-chat__message-author ffz--name-override" href="https://www.twitch.tv/reply_login" target="_blank">
											<span class="chat-author__display-name">Local Nickname</span>
											<div class="ffz-il-tooltip"><span class="chat-author__display-name">ReplyDisplay</span></div>
										</a>
									</div>
									<div class="video-chat__message-menu">
										<button type="button" class="reply-toggle">⋮</button>
										<div role="dialog">
											<div class="tw-balloon">
												<div class="menu-list">
													<div class="chatter-labels-vod-menu-item" data-chatter-labels-ext="other-copy">
														<button type="button">Edit Labels</button>
													</div>
													<div><button type="button" class="tw-interactable"><div>Report ReplyDisplay</div></button></div>
												</div>
											</div>
										</div>
									</div>
								</div>
							</li>
						</ul>
					</div>
				</div>
			</div>
		</div>
	`
	const vodMessage = document.querySelector('.vod-message')

	vodMessage.__reactFiber$vod = {
		memoizedProps: {
			messageContext: {
				author: { id: '111', name: 'parent_author', displayName: 'ParentAuthor' },
				comment: { commenter: '111', userBadges: {} }
			}
		}
	}

	chat = new Chat(storage, storage.labels, storage.assignments, vodKind)
	vodMenu = new VodMessageMenu(storage, chat)
	vodMenu.attachIfNeeded(document.body)

	const ownItems = document.querySelectorAll('.chatter-labels-vod-menu-item[data-chatter-labels-ext="test"]')

	assert.equal(ownItems.length, 1)
	ownItems[0].querySelector('button').click()
	await setImmediate()

	const popup = document.querySelector('.chatter-labels-popup[data-chatter-labels-ext="test"]')

	assert.ok(popup)
	assert.equal(popup.getAttribute('aria-label'), 'Labels for ReplyDisplay (reply_login)')
	popup.querySelector('input[name="label"]').checked = true
	popup.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
	await setImmediate()
	assert.equal(storage.assignments[0].user.id, '222')
	assert.equal(storage.assignments[0].user.login, 'reply_login')
	assert.equal(storage.assignments[0].user.username, 'ReplyDisplay')
	assert.deepEqual(storage.assignments[0].channel, { id: '26819117', login: 'vod_owner' })

	vodMenu.destroy()
	assert.equal(document.querySelectorAll('[data-chatter-labels-ext="test"]').length, 0)
	assert.equal(document.querySelectorAll('[data-chatter-labels-ext="other-copy"]').length, 1)
})

test('falls back to TwitchAPI.fetchUser when user ID is unavailable and ignores stale lookups on destroy', async () => {
	const { storage } = createStorage()
	let resolveLookup

	mock.method(TwitchAPI, 'fetchUser', login => new Promise(resolve => {
		resolveLookup = data => resolve({ login, ...data })
	}))

	document.body.innerHTML = `
		<div class="video-chat__message-list-wrapper">
			<div class="vod-message">
				<div>
					<a class="video-chat__message-author" href="/fallback_user" target="_blank">
						<span class="chat-author__display-name">FallbackUser</span>
					</a>
					<div class="video-chat__message-menu">
						<button type="button">⋮</button>
						<div role="dialog"><div class="tw-balloon"><div><div><button type="button" class="tw-interactable">Report</button></div></div></div></div>
					</div>
				</div>
			</div>
		</div>
	`
	const vodMessage = document.querySelector('.vod-message')

	chat = new Chat(storage, storage.labels, storage.assignments, vodKind)
	chat.attachIfNeeded(document.body)
	vodMenu = new VodMessageMenu(storage, chat)
	vodMenu.attachIfNeeded(document.body)

	document.querySelector('.chatter-labels-vod-menu-item button').click()
	resolveLookup({ id: '909', displayName: 'FallbackUser' })
	await setImmediate()
	await setImmediate()

	assert.equal(vodMessage.dataset.userId, '909')
	const firstPopup = document.querySelector('.chatter-labels-popup[data-chatter-labels-ext="test"]')

	assert.ok(firstPopup)

	// Re-attach balloon, click again, and destroy before lookup finishes
	document.querySelector('.video-chat__message-menu').insertAdjacentHTML(
		'beforeend',
		'<div role="dialog"><div class="tw-balloon"><div><div><button type="button" class="tw-interactable">Report</button></div></div></div></div>'
	)
	vodMenu.attachIfNeeded(document.body)
	document.querySelectorAll('.chatter-labels-vod-menu-item button')[1].click()
	vodMenu.destroy()
	resolveLookup({ id: '910', displayName: 'LateUser' })
	await setImmediate()
	await setImmediate()

	assert.equal(document.querySelectorAll('.chatter-labels-popup').length, 0)
})

test('hides Edit Labels during moderation confirmation prompts and inherits menu typography', async () => {
	const { storage } = createStorage()
	const css = await readFile(new URL('../styles/content.css', import.meta.url), 'utf8')
	const menuRule = css.slice(
		css.indexOf('.chatter-labels-vod-menu-item[data-chatter-labels-ext]'),
		css.indexOf('.chatter-labels-lurkology[data-chatter-labels-ext]')
	)

	assert.match(menuRule, /font:\s*inherit;/u)
	assert.doesNotMatch(menuRule, /font-size:/u)
	assert.doesNotMatch(menuRule, /line-height:/u)

	document.body.innerHTML = `
		<div class="video-chat__message-list-wrapper">
			<div class="vod-message">
				<div>
					<a class="video-chat__message-author" href="/nightbot" target="_blank">
						<span class="chat-author__display-name">Nightbot</span>
					</a>
					<div class="video-chat__message-menu">
						<button type="button">⋮</button>
						<div role="dialog">
							<div class="tw-balloon">
								<div class="menu-list">
									<div><button type="button" class="tw-interactable"><div>Delete</div></button></div>
									<div><button type="button" class="tw-interactable"><div>Ban User</div></button></div>
								</div>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>
	`
	const list = document.querySelector('.menu-list')

	vodMenu = new VodMessageMenu(storage)
	vodMenu.attachIfNeeded(document.body)
	assert.equal(list.querySelectorAll('.chatter-labels-vod-menu-item').length, 1)

	// Switching the balloon to Twitch's Delete/Ban confirmation view removes Edit Labels
	for (const child of [...list.children]) {
		if (!child.classList.contains('chatter-labels-vod-menu-item')) child.remove()
	}
	const confirmRow = document.createElement('div')

	confirmRow.innerHTML = '<span>Are you sure?</span><button type="button">Yes</button><button type="button">No</button>'
	list.prepend(confirmRow)
	vodMenu.attachIfNeeded(confirmRow)
	assert.equal(list.querySelectorAll('.chatter-labels-vod-menu-item').length, 0)

	// Cancelling confirmation restores action buttons and places Edit Labels at the end
	confirmRow.remove()
	const restoredRow = document.createElement('div')

	restoredRow.innerHTML = '<button type="button" class="tw-interactable"><div>Delete</div></button>'
	list.append(restoredRow)
	vodMenu.attachIfNeeded(restoredRow)
	const items = list.querySelectorAll('.chatter-labels-vod-menu-item')

	assert.equal(items.length, 1)
	assert.equal(list.lastElementChild, items[0])
})
