import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, mock, test } from 'node:test'
import { JSDOM } from 'jsdom'

const { window } = new JSDOM('', { url: 'https://www.twitch.tv/test' })

for (const name of ['window', 'document', 'Node', 'Element', 'Event', 'DOMParser']) {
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

const fetchMock = mock.method(globalThis, 'fetch', async url => new Response(await readFile(url)))
const { User } = await import('../scripts/models/user.js')
const { LabelsControl } = await import('../scripts/content/labels-control.js')

fetchMock.mock.restore()

let control

afterEach(() => {
	control?.destroy()
	control = null
	document.body.replaceChildren()
	mock.restoreAll()
})

const createStorage = () => ({
	labels: [{ id: 'friend', name: 'Friend', icon: 'https://example.com/friend.png', enabled: true }],
	assignments: [],
	get(key) {
		return this[key]
	},
	subscribe() {
		return () => {}
	}
})

const pointerEvent = (type, props = {}) => Object.assign(
	new window.Event(type, { bubbles: true, cancelable: true }),
	{ button: 0, pointerId: 1, clientX: 0, clientY: 0, ...props }
)

test('drags popup by its heading, clamps to viewport, and resets on close', async () => {
	Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true })
	Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true })

	control = await LabelsControl.create(
		new User({ id: '1', username: 'Tester', login: 'tester' }),
		createStorage()
	)
	document.body.append(control.element)
	control.mountPopup()

	mock.method(control.popup, 'getBoundingClientRect', () => ({
		left: 100,
		top: 80,
		width: 320,
		height: 200
	}))

	const heading = control.popup.querySelector('.labels-heading')

	heading.dispatchEvent(pointerEvent('pointerdown', { clientX: 150, clientY: 95 }))
	// Movement below threshold should not start dragging
	control.popup.dispatchEvent(pointerEvent('pointermove', { clientX: 152, clientY: 96 }))
	assert.equal('chatterLabelsDragged' in control.popup.dataset, false)

	// Movement past threshold starts dragging and updates left/top
	control.popup.dispatchEvent(pointerEvent('pointermove', { clientX: 250, clientY: 145 }))
	assert.equal('chatterLabelsDragged' in control.popup.dataset, true)
	assert.equal('chatterLabelsDragging' in control.popup.dataset, true)
	assert.equal(control.popup.style.left, '200px')
	assert.equal(control.popup.style.top, '130px')

	// Clamps to viewport bounds (maxLeft = 480, maxTop = 400)
	control.popup.dispatchEvent(pointerEvent('pointermove', { clientX: 900, clientY: 900 }))
	assert.equal(control.popup.style.left, '480px')
	assert.equal(control.popup.style.top, '400px')

	control.popup.dispatchEvent(pointerEvent('pointermove', { clientX: -500, clientY: -500 }))
	assert.equal(control.popup.style.left, '0px')
	assert.equal(control.popup.style.top, '0px')

	control.popup.dispatchEvent(pointerEvent('pointerup'))
	assert.equal('chatterLabelsDragging' in control.popup.dataset, false)
	assert.equal('chatterLabelsDragged' in control.popup.dataset, true)

	// Closing the popover resets dragged position back to anchor positioning
	control.popup.dispatchEvent(Object.assign(new window.Event('toggle'), { newState: 'closed' }))
	assert.equal('chatterLabelsDragged' in control.popup.dataset, false)
	assert.equal(control.popup.style.left, '')
	assert.equal(control.popup.style.top, '')
})

test('does not start dragging from interactive controls inside the popup', async () => {
	control = await LabelsControl.create(
		new User({ id: '1', username: 'Tester', login: 'tester' }),
		createStorage()
	)
	document.body.append(control.element)
	control.mountPopup()

	const configureLink = control.popup.querySelector('.labels-heading .configure')
	const closeButton = control.popup.querySelector('.chatter-labels-close')

	for (const target of [configureLink, closeButton]) {
		target.dispatchEvent(pointerEvent('pointerdown', { clientX: 150, clientY: 95 }))
		control.popup.dispatchEvent(pointerEvent('pointermove', { clientX: 250, clientY: 195 }))
		assert.equal('chatterLabelsDragged' in control.popup.dataset, false)
	}
})

test('renders removed labels struck through on summary button and fades icon only when faded is enabled', async () => {
	const storage = createStorage()
	const user = new User({ id: '1', username: 'Tester', login: 'tester' })

	storage.labels = [
		{ id: 'tentative', name: 'Tentative', icon: 'https://example.com/1.png', enabled: true },
		{ id: 'removed-plain', name: 'RemovedPlain', icon: 'https://example.com/2.png', enabled: true },
		{ id: 'removed-faded', name: 'RemovedFaded', icon: 'https://example.com/3.png', enabled: true },
		{ id: 'active', name: 'Active', icon: 'https://example.com/4.png', enabled: true }
	]
	storage.assignments = [
		{ user, label: { id: 'tentative' }, faded: true, removedAt: null },
		{ user, label: { id: 'removed-plain' }, faded: false, removedAt: '2026-12-13T10:00:00Z' },
		{ user, label: { id: 'removed-faded' }, faded: true, removedAt: '2026-12-13T10:00:00Z' },
		{ user, label: { id: 'active' }, faded: false, removedAt: null }
	]

	control = await LabelsControl.create(user, storage)

	const items = [...control.element.querySelectorAll('.chatter-labels-summary > span')]

	assert.deepEqual(
		items.map(item => ({
			name: item.querySelector('.name').textContent,
			faded: item.classList.contains('faded'),
			removed: item.classList.contains('removed')
		})),
		[
			{ name: 'Tentative', faded: true, removed: false },
			{ name: 'RemovedPlain', faded: false, removed: true },
			{ name: 'RemovedFaded', faded: true, removed: true },
			{ name: 'Active', faded: false, removed: false }
		]
	)
})
