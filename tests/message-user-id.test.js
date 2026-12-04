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
