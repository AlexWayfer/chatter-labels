import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import { mock, test, beforeEach, afterEach } from 'node:test'
import { transform } from 'esbuild'
import { JSDOM } from 'jsdom'
import { mountMessageUserIdBridge } from '../scripts/content/page/message-user-id.js'

const { window } = new JSDOM('', { runScripts: 'outside-only' })

window.eval(`(${mountMessageUserIdBridge})("test-extension")`)

for (const name of ['document', 'Node', 'Element', 'Event', 'MutationObserver', 'DOMParser']) {
	globalThis[name] = window[name]
}

globalThis.chrome = {
	runtime: {
		id: 'test-extension',
		getURL: path => new URL(`../${path}`, import.meta.url)
	}
}

const fetchMock = mock.method(globalThis, 'fetch', async url => new Response(await readFile(url)))
const { Chat } = await import('../scripts/content/chat.js')
const { mountContentStyles } = await import('../scripts/content/styles.js')
const { TwitchAPI } = await import('../scripts/twitch/api.js')

fetchMock.mock.restore()

let chats, storage, subscriptions

const messageHTML = userId => `
	<div class="chat-line__message" data-user-id="${userId}">
		<div class="chat-line__message-container">
			<span class="chat-line__message--badges"></span>
			<span class="chat-line__username" role="button">User ${userId}</span>
			<span class="message">Hello</span>
		</div>
	</div>
`

const attach = (html, prepare = () => {}) => {
	const wrapper = document.createElement('div')

	wrapper.innerHTML = html
	prepare(wrapper)
	document.body.append(wrapper)
	for (const chat of chats) chat.attachIfNeeded(wrapper)
	return wrapper
}

beforeEach(async () => {
	subscriptions = new Map()
	storage = {
		labels: [{ id: 'label', enabled: true, name: 'Label', icon: 'https://example.com/icon.png' }],
		assignments: [{ user: { id: '1' }, label: { id: 'label' } }],
		get(key) {
			return this[key]
		},
		subscribe(key, callback) {
			if (!subscriptions.has(key)) subscriptions.set(key, [])
			subscriptions.get(key).push(callback)
		}
	}
	chats = await Chat.createAll(storage)
})

afterEach(() => {
	for (const chat of chats) chat.destroy()
	document.body.replaceChildren()
	mock.restoreAll()
})

test('renders labels in an already open thread and the main chat without duplicates', () => {
	document.body.innerHTML = `
		<div class="chat-scrollable-area__message-container">${messageHTML('1')}</div>
		<div class="chat-input-tray__open">${messageHTML('1')}</div>
	`
	for (const chat of chats) {
		chat.attachIfNeeded(document.body)
		chat.attachIfNeeded(document.body)
		chat.refresh()
	}

	for (const message of document.querySelectorAll('.chat-line__message')) {
		assert.equal(message.querySelectorAll('.chatter-labels-icon').length, 1)
		assert.equal(message.querySelector('.chat-line__username').previousElementSibling
			.className, 'chatter-labels-icons')
	}
})

test('observes replies, switching threads, and reopening the reply tray', async () => {
	const wrapper = attach(`<div class="chat-input-tray__open">${messageHTML('1')}</div>`)
	const tray = wrapper.firstElementChild

	tray.insertAdjacentHTML('beforeend', messageHTML('1'))
	await setImmediate()
	assert.equal(tray.querySelectorAll('.chatter-labels-icon').length, 2)

	tray.innerHTML = messageHTML('2')
	await setImmediate()
	assert.equal(tray.querySelectorAll('.chatter-labels-icon').length, 0)

	tray.innerHTML = messageHTML('1')
	await setImmediate()
	assert.equal(tray.querySelectorAll('.chatter-labels-icon').length, 1)

	wrapper.remove()
	for (const chat of chats) chat.detachIfNeeded(wrapper)
	const reopened = attach(`<div class="chat-input-tray__open">${messageHTML('1')}</div>`)

	assert.equal(reopened.querySelectorAll('.chatter-labels-icon').length, 1)
})

test('renders each author independently in the thread parent and reply list', () => {
	const wrapper = attach(`
		<div class="chat-input-tray__open">
			<div class="font-scale--default">
				<div data-test-selector="parent">${messageHTML('1')}</div>
			</div>
			<div class="base-chat-replies-list chat-replies-list">
				<div class="scrollable-area">
					<div class="chat-replies-border" data-test-selector="replies">
						<div class="reply-list-item">${messageHTML('2')}</div>
						<div class="reply-list-item">${messageHTML('1')}</div>
					</div>
				</div>
			</div>
		</div>
	`)

	assert.equal(wrapper.querySelector('[data-test-selector="parent"] img').alt, 'Label')
	const replies = wrapper.querySelectorAll('.reply-list-item')

	assert.equal(replies[0].querySelector('.chatter-labels-icons'), null)
	assert.equal(replies[1].querySelector('img').alt, 'Label')
	for (const callback of subscriptions.get('assignments')) {
		callback([{ user: { id: '2' }, label: { id: 'label' }, comment: 'Recognized in chat' }])
	}
	assert.equal(wrapper.querySelector('[data-test-selector="parent"] img'), null)
	assert.equal(replies[0].querySelector('img').alt, 'Label')
	assert.equal(replies[0].querySelector('img').title, 'Label (Recognized in chat)')
	assert.equal(replies[1].querySelector('.chatter-labels-icons'), null)
})

test('clears previous author labels and collapsed badges when React reuses thread and reply tray rows in place', async () => {
	const hiddenAttr = 'data-chatter-labels-hidden-test-extension'
	const fiberRoot = {}
	const rootA = { stateNode: fiberRoot }
	const trayA = { memoizedProps: {}, return: rootA }
	const parentCardA = {
		memoizedProps: { message: { id: 'm1', user: { id: '1', login: 'labeled' } } },
		return: trayA
	}
	const parentDivA = { memoizedProps: {}, return: parentCardA }
	const replyCardA = {
		memoizedProps: { message: { id: 'r1', user: { id: '1', login: 'labeled' } } },
		return: trayA
	}
	const replyDivA = { memoizedProps: {}, return: replyCardA }

	rootA.child = trayA
	trayA.child = parentCardA
	parentCardA.sibling = replyCardA
	parentCardA.child = parentDivA
	replyCardA.child = replyDivA
	fiberRoot.current = rootA

	const wrapper = attach(`
		<div class="chat-input-tray__open">
			<div class="font-scale--default">
				<div class="chat-line__message" data-test-selector="parent" data-user-id="1">
					<span class="chat-line__message--badges">
						<span class="ffz-badge" data-provider="twitch" data-badge="subscriber" title="Subscriber"></span>
					</span>
					<span class="chat-line__username" role="button">LabeledUser</span>
					<span class="message">First thread message</span>
				</div>
			</div>
			<div class="base-chat-replies-list chat-replies-list">
				<div class="reply-list-item">
					<div class="chat-line__message" data-test-selector="reply">
						<span class="chat-line__message--badges"></span>
						<span class="chat-line__username" role="button">LabeledUser</span>
						<span class="message">Plain text reply</span>
					</div>
				</div>
			</div>
		</div>
	`, root => {
		root.querySelector('[data-test-selector="parent"]').__reactFiber$test = parentDivA
		root.querySelector('[data-test-selector="reply"]').__reactFiber$test = replyDivA
	})

	const parentMessage = wrapper.querySelector('[data-test-selector="parent"]')
	const replyMessage = wrapper.querySelector('[data-test-selector="reply"]')

	assert.equal(parentMessage.querySelectorAll('.chatter-labels-icon').length, 1)
	assert.equal(replyMessage.querySelectorAll('.chatter-labels-icon').length, 1)

	// Switch the tray in place to an unlabeled moderator with 3 badges, followed by a sibling bailout render.
	const rootB = { stateNode: fiberRoot, alternate: rootA }
	const trayB = { memoizedProps: {}, return: rootB, alternate: trayA }
	const parentCardB = {
		memoizedProps: { message: { id: 'm2', user: { id: '2', login: 'ivan_kulagin' } } },
		return: trayB,
		alternate: parentCardA
	}
	const parentDivB = { memoizedProps: {}, return: parentCardB, alternate: parentDivA }
	const replyCardB = {
		memoizedProps: { message: { id: 'r2', user: { id: '3', login: 'other_user' } } },
		return: trayB,
		alternate: replyCardA
	}
	const replyDivB = { memoizedProps: {}, return: replyCardB, alternate: replyDivA }

	rootA.alternate = rootB
	trayA.alternate = trayB
	parentCardA.alternate = parentCardB
	parentDivA.alternate = parentDivB
	replyCardA.alternate = replyCardB
	replyDivA.alternate = replyDivB
	parentCardB.sibling = replyCardB
	parentCardB.child = parentDivB
	replyCardB.child = replyDivB
	rootA.child = trayA
	trayA.child = parentCardB
	fiberRoot.current = rootA

	parentMessage.dataset.userId = '2'
	parentMessage.querySelector('.chat-line__message--badges').innerHTML = `
		<span class="ffz-badge" data-provider="twitch" data-badge="moderator" title="Moderator"></span>
		<span class="ffz-badge" data-provider="twitch" data-badge="subscriber" title="Subscriber"></span>
		<span class="ffz-badge" data-provider="ffz" data-badge="custom" title="Custom"></span>
	`
	parentMessage.querySelector('.chat-line__username').firstChild.data = 'Ivan_Kulagin'
	parentMessage.querySelector('.message').firstChild.data = 'Чел 10 лет назад зафоловился'

	// Reply row updates in place via characterData only (no childList or data-user-id attribute).
	replyMessage.querySelector('.chat-line__username').firstChild.data = 'OtherUser'
	replyMessage.querySelector('.message').firstChild.data = 'Another plain text reply'

	await setImmediate()

	assert.equal(parentMessage.querySelector('.chatter-labels-icons'), null)
	assert.equal(parentMessage.querySelector('.chatter-labels-more'), null)
	assert.equal(parentMessage.querySelectorAll(`[${hiddenAttr}]`).length, 0)
	assert.equal(replyMessage.querySelector('.chatter-labels-icons'), null)
})

test('updates thread labels when labels or assignments change', () => {
	const wrapper = attach(`<div class="chat-input-tray__open">${messageHTML('1')}</div>`)
	const update = (key, value) => {
		for (const callback of subscriptions.get(key)) callback(value)
	}

	assert.equal(wrapper.querySelectorAll('.chatter-labels-icon').length, 1)
	assert.equal(wrapper.querySelector('img').title, 'Label')
	update('assignments', [{ ...storage.assignments[0], comment: ' Reason <plain text> ' }])
	assert.equal(wrapper.querySelector('img').title, 'Label (Reason <plain text>)')
	assert.equal(wrapper.querySelector('img').alt, 'Label')
	update('labels', [{ ...storage.labels[0], name: 'Renamed' }])
	assert.equal(wrapper.querySelector('img').title, 'Renamed (Reason <plain text>)')
	update('assignments', [{ ...storage.assignments[0], comment: 'Updated reason' }])
	assert.equal(wrapper.querySelector('img').title, 'Renamed (Updated reason)')
	update('assignments', [{ ...storage.assignments[0], comment: '  ' }])
	assert.equal(wrapper.querySelector('img').title, 'Renamed')
	update('labels', [{ ...storage.labels[0], enabled: false }])
	assert.equal(wrapper.querySelector('.chatter-labels-icons'), null)
	update('labels', storage.labels)
	assert.equal(wrapper.querySelectorAll('.chatter-labels-icon').length, 1)
	update('assignments', [])
	assert.equal(wrapper.querySelector('.chatter-labels-icons'), null)
	update('assignments', storage.assignments)
	assert.equal(wrapper.querySelectorAll('.chatter-labels-icon').length, 1)
	update('labels', [])
	assert.equal(wrapper.querySelector('.chatter-labels-icons'), null)
})

test('labels Community users by Twitch ID and follows filtering and reused rows', async () => {
	const responses = []
	const lookup = mock.method(TwitchAPI, 'fetchUsers', () => new Promise(resolve => responses.push(resolve)))
	const row = name => `<div class="chatter-list-item--compact"><button aria-label="Open details for ${name}" class="tw-link"><span>${name}</span></button></div>`
	const wrapper = attach(`
		<div data-a-target="mod-view-context-bar-contents"><div id="community-tab-content">
			<button aria-expanded="true">Moderators</button>
			${row('NewName')}${row('Other')}${row('NewName')}
		</div></div>
	`)
	const panel = wrapper.querySelector('#community-tab-content')
	const [first, second, third] = panel.querySelectorAll('.tw-link')

	await setImmediate()
	assert.equal(lookup.mock.callCount(), 1)
	assert.deepEqual(lookup.mock.calls[0].arguments, [['newname', 'other']])
	first.querySelector('span').firstChild.data = 'Next'
	await setImmediate()
	assert.equal(lookup.mock.callCount(), 2)
	responses[0]([{ id: '1', login: 'newname' }, { id: '2', login: 'other' }])
	responses[1]([{ id: '3', login: 'next' }])
	await setImmediate()
	assert.equal(first.previousElementSibling, null)
	assert.equal(second.previousElementSibling, null)
	assert.equal(third.previousElementSibling?.querySelector('img')?.alt, 'Label')
	assert.equal(third.textContent, 'NewName')

	for (const callback of subscriptions.get('assignments')) callback([
		{ user: { id: '3', username: 'OldName' }, label: { id: 'label' } }
	])
	assert.equal(third.previousElementSibling, null)
	assert.equal(first.previousElementSibling?.querySelector('img')?.alt, 'Label')

	panel.innerHTML = row('Next') + row('NewArrival')
	const filtered = panel.querySelector('button')

	await setImmediate()
	assert.equal(filtered.previousElementSibling?.querySelector('img')?.alt, 'Label')
	assert.equal(lookup.mock.callCount(), 3)
	assert.deepEqual(lookup.mock.calls[2].arguments, [['newarrival']])
	filtered.firstElementChild.textContent = ''
	await setImmediate()
	assert.equal(filtered.previousElementSibling, null)

	filtered.firstElementChild.textContent = 'NEXT'
	await setImmediate()
	assert.equal(filtered.previousElementSibling?.querySelector('img')?.alt, 'Label')

	for (const chat of chats) chat.destroy()
	responses[2]([{ id: '3', login: 'newarrival' }])
	await setImmediate()
	assert.equal(panel.querySelector('.chatter-labels-icons'), null)
})

const whisperHTML = login => `
	<div class="whispers-list-item">
		<button role="listitem" data-a-target="whisper-with-${login}">
			<div><strong class="whispers-list-item__user-name">${login}</strong>
				<div class="whispers-list-item__last-message">Preview</div>
			</div>
		</button>
		<button class="whispers-list-item__archive-button">Archive Thread</button>
	</div>
`

for (const [container, usernameClass] of [
	['moderation-actions-list-item', 'moderation-actions-list-item__clickable-name'],
	['activity-base-list-item__subtitle', 'tw-link']
]) {
	test(`keeps separate extension icons stable across ${container} refreshes`, async () => {
		const wrapper = attach(`
			<div class="${container}">
				<button class="${usernameClass}">One</button>
				<button class="${usernameClass}">Two</button>
			</div>
		`, wrapper => {
			const mod = container === 'moderation-actions-list-item'
			const owner = { memoizedProps: { [mod ? 'event' : 'activity']: {
				title: { [mod ? 'localizedStringFragments' : 'fragments']: [
					{ token: { id: '1', login: 'one' } },
					{ token: { id: '2', login: 'two' } }
				] }
			} } }

			for (const button of wrapper.querySelectorAll('button')) {
				button.__reactFiber$test = { memoizedProps: {}, return: owner }
			}
		})
		const buttons = wrapper.querySelectorAll('button')
		const ownIcons = buttons[0].previousElementSibling
		const otherIcons = ownIcons.cloneNode(true)

		otherIcons.dataset.chatterLabelsExt = 'other-extension'
		buttons[0].before(otherIcons)
		for (let i = 0; i < 5; i++) {
			for (const chat of chats) chat.refresh()
			await setImmediate()
			assert.equal(wrapper.querySelectorAll('[data-chatter-labels-ext="test-extension"]').length, 1)
			assert.equal(otherIcons.isConnected, true)
			assert.equal(buttons[0].previousElementSibling, otherIcons)
		}

		// Clean up duplicates left by earlier refreshes, even with another copy between them.
		buttons[0].before(ownIcons.cloneNode(true), otherIcons)
		for (const chat of chats) chat.refresh()
		assert.equal(wrapper.querySelectorAll('[data-chatter-labels-ext="test-extension"]').length, 1)
		assert.equal(buttons[1].previousElementSibling, buttons[0])
		for (const callback of subscriptions.get('assignments')) callback([])
		assert.equal(wrapper.querySelector('[data-chatter-labels-ext="test-extension"]'), null)
		assert.equal(otherIcons.isConnected, true)
		for (const callback of subscriptions.get('assignments')) callback(storage.assignments)
		assert.equal(wrapper.querySelectorAll('[data-chatter-labels-ext="test-extension"]').length, 1)
		buttons[0].remove()
		await setImmediate()
		assert.equal(wrapper.querySelector('[data-chatter-labels-ext="test-extension"]'), null)
		assert.equal(otherIcons.isConnected, true)
	})

	test(`labels each user in ${container} and follows reused buttons`, async () => {
		const lookup = mock.method(TwitchAPI, 'fetchUsers', () => assert.fail('Unexpected user lookup'))
		const wrapper = attach(`
			<div class="${container}">
				<span><button class="${usernameClass}">One</button></span>
				<button class="${usernameClass}">Two</button>
				<button aria-label="Menu">Menu</button>
			</div>
		`, wrapper => {
			const mod = container === 'moderation-actions-list-item'
			const fragments = mod ? 'localizedStringFragments' : 'fragments'
			const id = mod ? 'id' : 'userID'
			const owner = { memoizedProps: { [mod ? 'event' : 'activity']: {
				user: { id: '2', login: 'two' },
				title: { [fragments]: [{ token: { [id]: '1', login: 'one', displayName: '名前' } }] },
				content: { [fragments]: [{ token: { [id]: '2', login: 'two', displayName: 'Two' } }] }
			} } }

			for (const button of wrapper.querySelectorAll(`.${usernameClass}`)) {
				button.__reactFiber$test = { memoizedProps: {}, return: owner }
			}
		})
		const buttons = wrapper.querySelectorAll(`.${usernameClass}`)

		assert.equal(buttons[0].previousElementSibling?.querySelector('img')?.alt, 'Label')
		assert.equal(buttons[1].previousElementSibling?.matches('.chatter-labels-icons'), false)
		buttons[0].textContent = 'Two'
		buttons[1].textContent = '名前 (one)'
		await setImmediate()
		assert.equal(buttons[0].previousElementSibling, null)
		assert.equal(buttons[1].previousElementSibling?.querySelector('img')?.alt, 'Label')
		for (const chat of chats) chat.refresh()
		assert.equal(wrapper.querySelectorAll('.chatter-labels-icons').length, 1)
		buttons[1].textContent = 'Unknown'
		await setImmediate()
		assert.equal(buttons[1].dataset.userId, undefined)
		assert.equal(wrapper.querySelector('.chatter-labels-icons'), null)
		buttons[1].textContent = '名前'
		await setImmediate()
		assert.equal(wrapper.querySelectorAll('.chatter-labels-icons').length, 1)
		for (const callback of subscriptions.get('assignments')) callback([])
		assert.equal(wrapper.querySelector('.chatter-labels-icons'), null)
		for (const callback of subscriptions.get('assignments')) callback(storage.assignments)
		assert.equal(wrapper.querySelectorAll('.chatter-labels-icons').length, 1)
		buttons[1].remove()
		await setImmediate()
		assert.equal(wrapper.querySelector('.chatter-labels-icons'), null)
		assert.equal(lookup.mock.callCount(), 0)
	})
}

test('renders whisper labels synchronously from React without user lookups', () => {
	const lookup = mock.method(TwitchAPI, 'fetchUsers', () => assert.fail('Unexpected user lookup'))
	const wrapper = attach(`
		<div class="whispers-inbox__list-items">${whisperHTML('one')}${whisperHTML('two')}</div>
	`, wrapper => {
		for (const [index, row] of wrapper.querySelectorAll('.whispers-list-item').entries()) {
			row.__reactFiber$test = { memoizedProps: { user: { id: String(index + 1) } } }
		}
	})

	const rows = wrapper.querySelectorAll('.whispers-list-item')

	assert.equal(lookup.mock.callCount(), 0)
	assert.equal(rows[0].querySelector('.whispers-list-item__user-name')
		.previousElementSibling.className, 'chatter-labels-icons')
	assert.equal(rows[0].querySelector('.whispers-list-item__last-message').textContent, 'Preview')
	assert.equal(rows[1].querySelector('.chatter-labels-icons'), null)
	for (const callback of subscriptions.get('assignments')) {
		callback([{ user: { id: '2' }, label: { id: 'label' } }])
	}
	assert.equal(rows[0].querySelector('.chatter-labels-icons'), null)
	assert.equal(rows[1].querySelector('img').alt, 'Label')
	assert.equal(lookup.mock.callCount(), 0)
})

test('refreshes React IDs when a whisper row is reused or receives delayed user data', async () => {
	const wrapper = attach(`<div class="whispers-inbox__list-items">${whisperHTML('one')}</div>`, wrapper => {
		wrapper.querySelector('.whispers-list-item').__reactFiber$test = {
			memoizedProps: { user: { id: '1' } }
		}
	})
	const list = wrapper.firstElementChild
	const row = list.firstElementChild

	assert.equal(row.querySelectorAll('.chatter-labels-icon').length, 1)
	row.__reactFiber$test.memoizedProps = { user: { id: '2' } }
	row.querySelector('[role="listitem"]').dataset.aTarget = 'whisper-with-two'
	await setImmediate()
	assert.equal(row.querySelector('.chatter-labels-icons'), null)
	row.__reactFiber$test.memoizedProps = {}
	row.querySelector('.whispers-list-item__user-name').textContent = 'Pending'
	await setImmediate()
	assert.equal(row.dataset.userId, undefined)
	row.__reactFiber$test.memoizedProps = { user: { id: '1' } }
	row.querySelector('.whispers-list-item__user-name').textContent = '名前'
	await setImmediate()
	assert.equal(row.querySelectorAll('.chatter-labels-icon').length, 1)
})

const whisperMessageHTML = username => `
	<div class="thread-message__message"><div>
		<span class="thread-message__message--user-name">${username}</span>
		<span>: </span><span class="message">Hello</span>
	</div></div>
`

test('clears event IDs when props disappear and rejects conflicting tokens or unrelated ancestors', () => {
	const token = { userID: '1', login: 'one', displayName: 'One' }
	const wrapper = attach('<div class="activity-base-list-item__subtitle"><button class="tw-link">One</button></div>', wrapper => {
		wrapper.querySelector('button').__reactFiber$test = { memoizedProps: {
			activity: { title: { fragments: [{ token }] } }
		} }
	})
	const button = wrapper.querySelector('button')
	const fiber = button.__reactFiber$test

	const activityChat = chats.find(chat => chat.kind.name === 'activity-feed')

	assert.equal(activityChat.userIdFrom(button), '1')
	assert.equal(wrapper.querySelectorAll('.chatter-labels-icon').length, 1)
	assert.equal(button.dataset.userId, undefined)
	fiber.return = { memoizedProps: {
		user: { id: '1' }, activity: { title: { fragments: [{ token }] } }
	} }
	fiber.memoizedProps.activity = {}
	for (const chat of chats) chat.refresh()
	assert.equal(activityChat.userIdFrom(button), undefined)
	assert.equal(wrapper.querySelector('.chatter-labels-icons'), null)
	fiber.memoizedProps.activity = null
	for (const chat of chats) chat.refresh()
	assert.equal(activityChat.userIdFrom(button), undefined)
	fiber.memoizedProps.activity = { title: { fragments: [
		{ token }, { token: { ...token, userID: '2' } }
	] } }
	for (const chat of chats) chat.refresh()
	assert.equal(activityChat.userIdFrom(button), undefined)
	assert.equal(wrapper.querySelector('.chatter-labels-icons'), null)
	fiber.memoizedProps.activity = { title: { fragments: [null, { token }, { token }] } }
	for (const chat of chats) chat.refresh()
	assert.equal(activityChat.userIdFrom(button), '1')
	assert.equal(wrapper.querySelectorAll('.chatter-labels-icon').length, 1)
})

test('labels the whisper header and each message author independently', async () => {
	const lookup = mock.method(TwitchAPI, 'fetchUsers', () => assert.fail('Unexpected user lookup'))
	const wrapper = attach(`
		<div class="whispers__thread">
			<div class="whispers__header"><button class="tw-interactable"><div>
				<p>One</p><svg></svg>
			</div></button></div>
			<div class="whispers__messages">
				${whisperMessageHTML('One')}${whisperMessageHTML('Self')}
			</div>
		</div>
	`, wrapper => {
		wrapper.querySelector('.whispers__header').__reactFiber$test = {
			memoizedProps: { data: {
				currentUser: { id: '2' },
				whisperThread: { participants: [{ id: '1' }, { id: '2' }] }
			} }
		}
		for (const [index, message] of wrapper.querySelectorAll('.thread-message__message').entries()) {
			message.__reactFiber$test = { memoizedProps: { message: { from: String(index + 1) } } }
		}
	})

	assert.equal(lookup.mock.callCount(), 0)
	assert.equal(wrapper.querySelector('.whispers__header p').previousElementSibling
		.className, 'chatter-labels-icons')
	const messages = wrapper.querySelectorAll('.thread-message__message')

	assert.equal(messages[0].querySelectorAll('.chatter-labels-icon').length, 1)
	assert.equal(messages[1].querySelector('.chatter-labels-icons'), null)
	wrapper.querySelector('.whispers__messages').insertAdjacentHTML('beforeend', whisperMessageHTML('One'))
	wrapper.querySelector('.thread-message__message:last-child').__reactFiber$test = {
		memoizedProps: { message: { from: '1' } }
	}
	await setImmediate()
	assert.equal(wrapper.querySelectorAll('.chatter-labels-icon').length, 3)
	const headerName = wrapper.querySelector('.whispers__header p')

	wrapper.querySelector('.whispers__header').__reactFiber$test.memoizedProps = {
		data: { currentUser: { id: '2' }, whisperThread: { participants: [{ id: '2' }, { id: '3' }] } }
	}
	headerName.firstChild.data = 'Self'
	await setImmediate()
	assert.equal(wrapper.querySelector('.whispers__header .chatter-labels-icons'), null)
	assert.equal(lookup.mock.callCount(), 0)
})

test('labels the regular whispers inbox and multiple floating dialogs independently', () => {
	const wrapper = attach(`
		<div class="whispers-threads-box__scrollable-area">${whisperHTML('One')}</div>
		${['One', 'Other'].map(name => `
			<div class="whispers-thread">
				<div class="thread-header"><button><span id="whisper-thread-header-name-${name}">${name}</span></button></div>
				${whisperMessageHTML(name)}${whisperMessageHTML('Self')}
			</div>
		`).join('')}
	`, wrapper => {
		wrapper.querySelector('.whispers-list-item').__reactFiber$test = {
			memoizedProps: { user: { id: '1' } }
		}
		for (const [index, dialog] of wrapper.querySelectorAll('.whispers-thread').entries()) {
			const id = index === 0 ? '1' : '3'

			dialog.querySelector('.thread-header').__reactFiber$test = { memoizedProps: {
				currentUser: { id: '2', displayName: 'Self' },
				interlocutor: { id, displayName: index === 0 ? 'One' : 'Other' }
			} }
			for (const message of dialog.querySelectorAll('.thread-message__message')) {
				message.__reactFiber$test = { memoizedProps: { participantsByID: {
					[id]: { id, displayName: index === 0 ? 'One' : 'Other' },
					self: { id: '2', displayName: 'Self' }
				} } }
			}
		}
	})

	assert.equal(wrapper.querySelector('.whispers-list-item img')?.alt, 'Label')
	const dialogs = wrapper.querySelectorAll('.whispers-thread')

	assert.equal(dialogs[0].querySelector('.thread-header img')?.alt, 'Label')
	assert.equal(dialogs[0].querySelectorAll('.thread-message__message img').length, 1)
	assert.equal(dialogs[1].querySelector('.chatter-labels-icons'), null)
})

test('collapses Twitch, FFZ, and async third-party badges with labels, expands inline on +N, and updates live', async () => {
	for (const chat of chats) chat.destroy()

	const optionCallbacks = new Map()
	const optionsStorage = {
		badgeLimit: 3,
		badgeOrder: ['Role', 'Prediction', 'Label', 'Subscription', 'OtherTwitch', 'ThirdParty'],
		get(key) {
			return this[key]
		},
		subscribe(key, callback) {
			if (!optionCallbacks.has(key)) optionCallbacks.set(key, [])
			optionCallbacks.get(key).push(callback)
			return () => {}
		}
	}

	storage.labels = [
		{ id: 'bot', enabled: true, name: 'Bot', icon: 'https://example.com/bot.png' },
		{ id: 'friend', enabled: true, name: 'Friend', icon: 'https://example.com/friend.png' },
		{ id: 'vip-note', enabled: true, name: 'Regular', icon: 'https://example.com/reg.png' }
	]
	storage.assignments = [
		{ user: { id: '1' }, label: { id: 'bot' }, comment: 'Auto responder' },
		{ user: { id: '1' }, label: { id: 'friend' }, comment: 'Known mod' },
		{ user: { id: '1' }, label: { id: 'vip-note' } }
	]
	chats = await Chat.createAll(storage, optionsStorage)

	const wrapper = attach(`
		<div class="chat-scrollable-area__message-container">
			<div class="chat-line__message" data-user-id="1">
				<span class="chat-line__icons"><button class="mod-icon">Ban</button></span>
				<span class="chat-line__timestamp">12:00</span>
				<span class="chat-line__message--badges">
					<span class="inject-layout"><button data-a-target="chat-badge"><img class="chat-badge" alt="Модератор" src="https://static-cdn.jtvnw.net/badges/v1/mod/1"></button></span>
					<span class="inject-layout"><button data-a-target="chat-badge" aria-label="Подписчик (6 мес.) badge"><img class="chat-badge" alt="Подписчик (6 мес.)" src="https://static-cdn.jtvnw.net/badges/v1/sub/1"></button></span>
					<span class="ffz-tooltip ffz-badge" data-provider="twitch" data-badge="campaign_26819117_8029daa4-4685-4373-83fe-3e1397d51227_mw" data-version="1" data-tooltip-type="badge"></span>
					<span class="ffz-tooltip ffz-badge" data-provider="ffz" data-badge="unknown_uuid_badge" data-version="1"></span>
				</span>
				<span class="chat-line__username" role="button">User 1</span>
				<span class="message">Hello</span>
			</div>
			<div class="chat-line__message" data-user-id="2">
				<span class="chat-line__message--badges">
					<span class="ffz-badge" data-provider="twitch" data-replaced="moderator" data-badge="bot" title="Bot"></span>
					<span class="ffz-badge" data-provider="twitch" data-badge="predictions" title="Blue"></span>
					<span class="ffz-badge" data-provider="twitch" data-badge="subscriber" title="Subscriber"></span>
				</span>
				<span class="chat-line__username" role="button">User 2</span>
			</div>
		</div>
	`, root => {
		window.ffz = {
			resolve(name) {
				if (name === 'chat.badges' || name === 'badges') {
					return {
						getTwitchBadge(badgeId) {
							if (badgeId === 'campaign_26819117_8029daa4-4685-4373-83fe-3e1397d51227_mw') {
								return { title: 'Polakofon 2026' }
							}
						}
					}
				}
			}
		}
		const [modImg, subImg] = root.querySelectorAll('img.chat-badge')

		modImg.__reactFiber$test = { memoizedProps: { badge: { setID: 'moderator' } } }
		subImg.__reactFiber$test = { memoizedProps: { badge: { setID: 'subscriber' } } }
	})

	const [firstMsg, secondMsg] = wrapper.querySelectorAll('.chat-line__message')
	const hiddenAttr = 'data-chatter-labels-hidden-test-extension'
	const expandingAttr = 'data-chatter-labels-expanding-test-extension'

	// User 1 has 4 badges (Role, Subscription, OtherTwitch campaign, ThirdParty unknown) + 3 labels = 7 > 3: keeps Role + highest Label + "+5".
	assert.equal(firstMsg.querySelector('.mod-icon').hasAttribute(hiddenAttr), false, 'mod action icons are never hidden')
	const firstBadgeSlots = [...firstMsg.querySelector('.chat-line__message--badges').children]

	assert.equal(firstBadgeSlots[0].hasAttribute(hiddenAttr), false)
	assert.equal(firstBadgeSlots[1].hasAttribute(hiddenAttr), true)
	assert.equal(firstBadgeSlots[2].hasAttribute(hiddenAttr), true)
	assert.equal(firstBadgeSlots[3].hasAttribute(hiddenAttr), true)
	assert.deepEqual(
		[...firstMsg.querySelectorAll('.chatter-labels-icon')].map(img => img.alt),
		['Bot']
	)
	const more = firstMsg.querySelector('.chatter-labels-more')

	assert.ok(more)
	assert.equal(more.textContent, '+5')
	assert.equal(more.getAttribute('role'), 'button')
	assert.equal(more.tabIndex, 0)
	assert.equal(
		more.title,
		'Подписчик (6 мес.)\nPolakofon 2026\nChat badge\nFriend (Known mod)\nRegular'
	)
	assert.equal(
		more.getAttribute('aria-label'),
		'Show 5 more: Подписчик (6 мес.), Polakofon 2026, Chat badge, Friend (Known mod), Regular'
	)
	for (const chat of chats) chat.refresh()
	assert.equal(firstMsg.querySelector('.chatter-labels-more'), more, 'preserves +N element across refreshes')

	let authorClicks = 0

	firstMsg.querySelector('.chat-line__username').addEventListener('click', () => authorClicks++)
	more.click()
	assert.equal(authorClicks, 0, 'clicking +N expands inline instead of opening the chatter card')
	assert.equal(firstMsg.querySelector('.chatter-labels-more'), null)
	assert.equal(firstMsg.querySelectorAll(`[${hiddenAttr}]`).length, 0)
	assert.deepEqual(
		[...firstMsg.querySelectorAll('.chatter-labels-icon')].map(img => img.alt),
		['Bot', 'Friend', 'Regular']
	)
	assert.equal(firstBadgeSlots[0].hasAttribute(expandingAttr), false)
	assert.equal(firstBadgeSlots[1].hasAttribute(expandingAttr), true)
	assert.equal(firstBadgeSlots[2].hasAttribute(expandingAttr), true)
	assert.equal(firstBadgeSlots[3].hasAttribute(expandingAttr), true)
	const expandedIcons = [...firstMsg.querySelectorAll('.chatter-labels-icon')]

	assert.equal(expandedIcons[0].hasAttribute(expandingAttr), false)
	assert.equal(expandedIcons[1].hasAttribute(expandingAttr), true)
	assert.equal(expandedIcons[2].hasAttribute(expandingAttr), true)

	firstBadgeSlots[1].dispatchEvent(new Event('animationend'))
	assert.equal(firstBadgeSlots[1].hasAttribute(expandingAttr), false)

	// Refreshing assignments keeps the expanded message expanded until badgeLimit changes.
	for (const chat of chats) chat.refresh()
	assert.equal(firstMsg.querySelector('.chatter-labels-more'), null)
	assert.equal(firstMsg.querySelectorAll('.chatter-labels-icon').length, 3)

	// User 2 has 3 badges and 0 labels: exact limit 3 shows all 3 without +N.
	assert.equal(secondMsg.querySelector('.chatter-labels-icons'), null)
	assert.equal(secondMsg.querySelectorAll(`[${hiddenAttr}]`).length, 0)

	// Async 7TV badge injected into User 2 pushes total to 4 > 3 -> 2 badges stay + "+2" even with 0 labels.
	secondMsg.querySelector('.chat-line__message--badges').insertAdjacentHTML(
		'beforeend',
		'<span class="seventv-chat-badge" title="7TV Subscriber"><img src="https://cdn.7tv.app/badge/1/1x.webp" alt="7TV Subscriber"></span>'
	)
	await setImmediate()
	const secondSlots = [...secondMsg.querySelector('.chat-line__message--badges').children]

	assert.equal(secondSlots[0].hasAttribute(hiddenAttr), false, 'FFZ replaced moderator stays as Role')
	assert.equal(secondSlots[1].hasAttribute(hiddenAttr), false, 'Prediction stays second')
	assert.equal(secondSlots[2].hasAttribute(hiddenAttr), true)
	assert.equal(secondSlots[3].hasAttribute(hiddenAttr), true)
	const secondMore = secondMsg.querySelector('.chatter-labels-more')

	assert.equal(secondMore?.textContent, '+2')
	assert.equal(secondMore?.title, 'Subscriber\n7TV Subscriber')
	assert.equal(secondMore?.getAttribute('aria-label'), 'Show 2 more: Subscriber, 7TV Subscriber')
	secondMore.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
	assert.equal(secondMsg.querySelector('.chatter-labels-icons'), null)
	assert.equal(secondMsg.querySelectorAll(`[${hiddenAttr}]`).length, 0)
	assert.equal(secondSlots[2].hasAttribute(expandingAttr), true)
	assert.equal(secondSlots[3].hasAttribute(expandingAttr), true)

	// Changing badgeLimit re-applies the new limit across messages, and All (0) shows everything.
	for (const callback of optionCallbacks.get('badgeLimit')) callback(2)
	assert.equal(firstMsg.querySelector('.chatter-labels-more')?.textContent, '+6')
	assert.equal(secondMsg.querySelector('.chatter-labels-more')?.textContent, '+3')

	for (const callback of optionCallbacks.get('badgeLimit')) callback(0)
	assert.equal(wrapper.querySelectorAll(`[${hiddenAttr}]`).length, 0)
	assert.equal(firstMsg.querySelectorAll('.chatter-labels-icon').length, 3)
	assert.equal(firstMsg.querySelector('.chatter-labels-more'), null)
	assert.equal(secondMsg.querySelector('.chatter-labels-icons'), null)

	// Collapsing and inline expansion also work on non-badge surfaces (mod-actions, whispers) without clicking parent buttons.
	for (const callback of optionCallbacks.get('badgeLimit')) callback(2)
	assert.equal(firstMsg.querySelector('.chatter-labels-more')?.textContent, '+6')

	const modWrapper = attach(
		'<div class="moderation-actions-list-item"><button class="moderation-actions-list-item__clickable-name">One</button></div>',
		root => {
			root.querySelector('button').__reactFiber$test = {
				memoizedProps: { event: { title: { localizedStringFragments: [{ token: { id: '1', login: 'one' } }] } } }
			}
		}
	)
	let modButtonClicks = 0

	modWrapper.querySelector('button').addEventListener('click', () => modButtonClicks++)
	assert.equal(modWrapper.querySelectorAll('.chatter-labels-icon').length, 1)
	assert.equal(modWrapper.querySelector('.chatter-labels-more')?.textContent, '+2')
	modWrapper.querySelector('.chatter-labels-more').click()
	assert.equal(modButtonClicks, 0)
	assert.equal(modWrapper.querySelectorAll('.chatter-labels-icon').length, 3)
	assert.equal(modWrapper.querySelector('.chatter-labels-more'), null)

	for (const chat of chats) chat.destroy()
	delete window.ffz
	assert.equal(firstMsg.querySelectorAll(`[${hiddenAttr}]`).length, 0)
	assert.equal(wrapper.querySelectorAll(`[${expandingAttr}]`).length, 0)
})

test('keeps label icons non-wrapping and joined to adjacent usernames across surfaces', async () => {
	const unmountStyles = mountContentStyles('test-extension')
	const styleElement = document.head.querySelector('style[data-chatter-labels-ext="test-extension"]')
	const { code: flattenedCss } = await transform(styleElement.textContent, {
		loader: 'css',
		target: 'chrome110'
	})

	// JSDOM's CSS parser rejects modern selectors (:popover-open, :has()), so keep flat icon rules.
	styleElement.textContent = flattenedCss
		.match(/^\.chatter-labels-icons\[[^\n{]+\{[^}]+\}/gmu)
		?.join('\n') ?? ''

	try {
		mock.method(TwitchAPI, 'fetchUsers', async () => [{ id: '1', login: 'one' }])
		const wrapper = attach(`
			<div class="activity-base-list-item__subtitle">
				<span>АТАКА ГИГАНТОВ</span><span> • </span><button class="tw-link">phlatline_459</button>
			</div>
			<div class="moderation-actions-list-item">
				<button class="moderation-actions-list-item__clickable-name">phlatline_459</button>
			</div>
			<div class="chat-scrollable-area__message-container">${messageHTML('1')}</div>
			<div data-a-target="mod-view-context-bar-contents">
				<div id="community-tab-content">
					<div class="chatter-list-item--compact">
						<button class="tw-link"><span>one</span></button>
					</div>
				</div>
			</div>
		`, root => {
			root.querySelector('.activity-base-list-item__subtitle button').__reactFiber$test = {
				memoizedProps: {
					activity: {
						title: { fragments: [{ token: { userID: '1', login: 'phlatline_459' } }] }
					}
				}
			}
			root.querySelector('.moderation-actions-list-item button').__reactFiber$test = {
				memoizedProps: {
					event: {
						title: { localizedStringFragments: [{ token: { id: '1', login: 'phlatline_459' } }] }
					}
				}
			}
		})

		await setImmediate()

		for (const selector of [
			'.activity-base-list-item__subtitle .chatter-labels-icons',
			'.moderation-actions-list-item .chatter-labels-icons',
			'.chat-line__message .chatter-labels-icons'
		]) {
			const icons = wrapper.querySelector(selector)
			const style = window.getComputedStyle(icons)

			assert.ok(icons, `missing icons for ${selector}`)
			assert.equal(style.whiteSpace, 'nowrap')
			assert.equal(style.flexShrink, '0')
		}

		assert.match(
			flattenedCss,
			/\.chatter-labels-icons\[data-chatter-labels-ext="?test-extension"?\]::after\s*\{\s*content:\s*"(\\2060|\u2060)";\s*\}/u
		)
		assert.match(
			flattenedCss,
			/#community-tab-content[\s\S]*?>\s*\.chatter-labels-icons\[data-chatter-labels-ext="?test-extension"?\]::after\s*\{\s*content:\s*none;\s*\}/u
		)
	} finally {
		unmountStyles()
	}
})

test('labels VOD chat messages across native Twitch and FrankerFaceZ DOM, collapses badges, and survives seek and FFZ rerenders', async () => {
	for (const chat of chats) chat.destroy()

	const optionsStorage = {
		badgeLimit: 3,
		badgeOrder: ['Role', 'Prediction', 'Label', 'Subscription', 'OtherTwitch', 'ThirdParty'],
		get(key) {
			return this[key]
		},
		subscribe() {
			return () => {}
		}
	}

	storage.labels = [
		{ id: 'bot', enabled: true, name: 'Bot', icon: 'https://example.com/bot.png' },
		{ id: 'friend', enabled: true, name: 'Friend', icon: 'https://example.com/friend.png' }
	]
	storage.assignments = [
		{ user: { id: '1' }, label: { id: 'bot' }, comment: 'VOD chatter' },
		{ user: { id: '1' }, label: { id: 'friend' } }
	]
	chats = await Chat.createAll(storage, optionsStorage)

	const wrapper = attach(`
		<div class="video-chat">
			<div class="video-chat__message-list-wrapper" tabindex="-1">
				<div>
					<ul>
						<li>
							<div class="vod-message" id="native-vod">
								<div class="vod-message__header"><button><p>14:57</p></button></div>
								<div>
									<div>
										<span>
											<div><img class="chat-badge" alt="Значок «Модератор»" src="https://static-cdn.jtvnw.net/badges/v1/mod/1"></div>
											<div><img class="chat-badge" alt="Значок «Flameborn Sigil»" src="https://static-cdn.jtvnw.net/badges/v1/flame/1"></div>
										</span>
										<a class="tw-link video-chat__message-author" href="/one" target="_blank">
											<span><span class="chat-author__display-name">One</span></span>
										</a>
										<div class="video-chat__message"><span>:</span><span>Hello VOD</span></div>
									</div>
								</div>
							</div>
						</li>
						<li>
							<div class="vod-message" id="ffz-vod">
								<div data-test-selector="message-timestamp" class="vod-message__header"><p>13:41:18</p></div>
								<div class="tw-full-width">
									<div>
										<div class="tw-flex-grow-1" data-room-id="26819117" data-room="melharucos" data-user-id="1" data-user="one">
											<span class="chat-line__message--badges">
												<span data-provider="twitch" data-badge="subscriber" data-version="6" class="ffz-tooltip ffz-badge" data-tooltip-type="badge"></span>
												<span data-provider="twitch" data-badge="golden-iguana" data-version="1" class="ffz-tooltip ffz-badge" data-tooltip-type="badge"></span>
											</span>
											<a class="video-chat__message-author notranslate" href="https://www.twitch.tv/one" target="_blank">
												<span class="chat-author__display-name">One</span>
											</a>
											<div class="tw-inline video-chat__message"><span>: </span><span class="message">С Юлей?</span></div>
										</div>
									</div>
								</div>
							</div>
						</li>
					</ul>
				</div>
			</div>
		</div>
	`, root => {
		const nativeVod = root.querySelector('#native-vod')
		const [modImg, flameImg] = nativeVod.querySelectorAll('img.chat-badge')

		nativeVod.__reactFiber$test = {
			memoizedProps: {
				messageContext: {
					author: { id: '1', name: 'one', displayName: 'One' },
					comment: { channelId: '26819117', commenter: '1' }
				}
			}
		}
		modImg.__reactFiber$test = {
			memoizedProps: { schemaBadge: { setID: 'moderator', version: '1', title: 'Moderator' } }
		}
		flameImg.__reactFiber$test = {
			memoizedProps: { schemaBadge: { setID: 'flameborn-sigil', version: '1', title: 'Flameborn Sigil' } }
		}
	})

	const nativeVod = wrapper.querySelector('#native-vod')
	const ffzVod = wrapper.querySelector('#ffz-vod')
	const hiddenAttr = 'data-chatter-labels-hidden-test-extension'

	// Native VOD: 2 badges (Role + OtherTwitch) + 2 labels = 4 > 3 -> Role + Bot + "+2" before .video-chat__message-author.
	const nativeAuthor = nativeVod.querySelector('.video-chat__message-author')

	assert.equal(nativeAuthor.previousElementSibling?.className, 'chatter-labels-icons')
	assert.deepEqual(
		[...nativeVod.querySelectorAll('.chatter-labels-icon')].map(img => img.title),
		['Bot (VOD chatter)']
	)
	assert.equal(nativeVod.querySelector('.chatter-labels-more')?.textContent, '+2')
	assert.equal(nativeVod.querySelectorAll(`[${hiddenAttr}]`).length, 1)

	let linkClicks = 0

	nativeAuthor.addEventListener('click', event => {
		event.preventDefault()
		linkClicks++
	})
	nativeVod.querySelector('.chatter-labels-more').click()
	assert.equal(linkClicks, 0, 'expanding +N must not click the VOD author link')
	assert.equal(nativeVod.querySelectorAll('.chatter-labels-icon').length, 2)
	assert.equal(nativeVod.querySelectorAll(`[${hiddenAttr}]`).length, 0)

	// FFZ VOD without React fiber on .vod-message: resolves userId from inner data-user-id wrapper.
	const ffzAuthor = ffzVod.querySelector('.video-chat__message-author')

	assert.equal(ffzAuthor.previousElementSibling?.className, 'chatter-labels-icons')
	assert.deepEqual(
		[...ffzVod.querySelectorAll('.chatter-labels-icon')].map(img => img.alt),
		['Bot']
	)
	assert.equal(ffzVod.querySelector('.chatter-labels-more')?.textContent, '+2')

	// Simulating FFZ replacing nativeVod inner DOM in place re-attaches icons once before the new author element.
	nativeVod.innerHTML = `
		<div class="vod-message__header"><p>14:57</p></div>
		<div class="tw-full-width">
			<div class="tw-flex-grow-1" data-room-id="26819117" data-room="melharucos" data-user-id="1" data-user="one">
				<span class="chat-line__message--badges"></span>
				<a class="video-chat__message-author notranslate" href="https://www.twitch.tv/one" target="_blank">
					<span class="chat-author__display-name">One</span>
				</a>
			</div>
		</div>
	`
	await setImmediate()
	assert.equal(nativeVod.querySelectorAll('.chatter-labels-icons').length, 1)
	assert.equal(nativeVod.querySelectorAll('.chatter-labels-icon').length, 2)

	// Simulating VOD seek replacing <ul> list items labels new messages and forgets old ones.
	const list = wrapper.querySelector('ul')

	list.innerHTML = `
		<li>
			<div class="vod-message">
				<div class="tw-flex-grow-1" data-user-id="2" data-user="two">
					<a class="video-chat__message-author" href="/two"><span class="chat-author__display-name">Two</span></a>
				</div>
			</div>
		</li>
	`
	await setImmediate()
	assert.equal(list.querySelector('.chatter-labels-icons'), null)

	for (const callback of subscriptions.get('assignments')) {
		callback([{ user: { id: '2' }, label: { id: 'friend' } }])
	}
	assert.equal(list.querySelector('.chatter-labels-icon')?.alt, 'Friend')
})

test('renders faded active and removed badges, hides removed non-faded badges without taking badgeLimit slots', async () => {
	for (const chat of chats) chat.destroy()
	storage.labels = [
		{ id: 'tentative', enabled: true, name: 'Tentative', icon: 'https://example.com/tentative.png' },
		{ id: 'removed-hidden', enabled: true, name: 'RemovedHidden', icon: 'https://example.com/hidden.png' },
		{ id: 'removed-faded', enabled: true, name: 'RemovedFaded', icon: 'https://example.com/removed.png' },
		{ id: 'solid', enabled: true, name: 'Solid', icon: 'https://example.com/solid.png' }
	]
	storage.assignments = [
		{ user: { id: '1' }, label: { id: 'tentative' }, comment: 'Unsure', faded: true },
		{
			user: { id: '1' },
			label: { id: 'removed-hidden' },
			comment: 'Old issue',
			faded: false,
			removedAt: '2026-12-13T10:00:00Z',
			formattedRemovedAt: '12/13/2026, 01:00 PM',
			removedComment: 'Cleared'
		},
		{
			user: { id: '1' },
			label: { id: 'removed-faded' },
			comment: 'Rude',
			faded: true,
			removedAt: '2026-12-13T10:15:00Z',
			formattedRemovedAt: '12/13/2026, 01:15 PM',
			removedComment: 'Apologized'
		},
		{ user: { id: '1' }, label: { id: 'solid' }, comment: 'Confirmed', faded: false }
	]
	chats = await Chat.createAll(storage)

	// Default badgeLimit is 3: because 'removed-hidden' does not take a slot, all 3 visible labels fit with no +N more!
	const wrapper = attach(`<div class="chat-scrollable-area__message-container">${messageHTML('1')}</div>`)
	const icons = [...wrapper.querySelectorAll('.chatter-labels-icon')]

	assert.deepEqual(icons.map(icon => icon.alt), ['Tentative', 'RemovedFaded', 'Solid'])
	assert.equal(wrapper.querySelector('.chatter-labels-more'), null)
	assert.equal(icons[0].classList.contains('faded'), true)
	assert.equal(icons[0].title, 'Tentative (Unsure)')
	assert.equal(icons[1].classList.contains('faded'), true)
	assert.equal(icons[1].title, 'RemovedFaded (Rude)\nRemoved 12/13/2026, 01:15 PM: Apologized')
	assert.equal(icons[2].classList.contains('faded'), false)
	assert.equal(icons[2].title, 'Solid (Confirmed)')
})
