import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

const defaultOrder = ['Role', 'Prediction', 'Label', 'Subscription', 'OtherTwitch', 'ThirdParty']

async function setup({ limit, order, reducedMotion = false, failure } = {}) {
	const html = await readFile(new URL('../pages/options.html', import.meta.url), 'utf8')
	const { window } = new JSDOM(html)

	for (const name of [
		'window',
		'document',
		'Node',
		'Element',
		'Event',
		'KeyboardEvent',
		'PointerEvent',
		'getComputedStyle',
		'requestAnimationFrame'
	]) {
		globalThis[name] = window[name]
	}

	const motion = new window.EventTarget()

	motion.matches = reducedMotion
	window.matchMedia = query => {
		if (query === '(prefers-reduced-motion: reduce)') return motion
		return {
			matches: false,
			addEventListener() {},
			removeEventListener() {}
		}
	}

	const callbacks = new Map()
	const storage = {
		badgeLimit: limit ?? 3,
		badgeOrder: order ?? defaultOrder,
		async get(key) {
			if (failure) throw failure
			return this[key]
		},
		async set(key, value) {
			if (key === 'badgeOrder' && typeof value === 'string') {
				this.badgeOrder = value.split(',')
			} else {
				this[key] = value
			}
			callbacks.get(key)?.(this[key])
		},
		subscribe(key, callback) {
			callbacks.set(key, callback)
			return () => callbacks.delete(key)
		}
	}

	const { BadgeCollapseControl } = await import('../scripts/options/badge-collapse-control.js')
	const { default: Sortable } = await import('../vendor/sortablejs/sortable.js')
	const element = window.document.querySelector('.chat-badges-panel')
	const control = await BadgeCollapseControl.create(element, storage)

	return {
		window,
		storage,
		element,
		control,
		motion,
		sortable: Sortable.get(element.querySelector('.badge-order')),
		slider: element.querySelector('#badge-limit'),
		stopStates: () => [...element.querySelectorAll('.slider-stop')].map(node => node.dataset.state),
		tickLabels: () => [...element.querySelectorAll('.slider-tick-label')].map(node => node.textContent),
		activeTick: () => element.querySelector('.slider-tick-label[data-active]')?.textContent ?? null,
		clickTick(label) {
			const tick = [...element.querySelectorAll('.slider-tick-label')].find(node => node.textContent === label)

			assert.ok(tick, `Missing tick label ${label}`)
			tick.click()
		},
		categories: () => [...element.querySelectorAll('.badge-order > li')].map(item => item.dataset.category),
		titles: () => [...element.querySelectorAll('.badge-order > li .badge-category-title')].map(node => node.textContent),
		handles: () => [...element.querySelectorAll('.badge-drag-handle')],
		external(key, value) {
			callbacks.get(key)?.(value)
		}
	}
}

test('loads default limit 3 and all 6 categories in priority order', async () => {
	const state = await setup()

	assert.equal(state.slider.disabled, false)
	assert.equal(state.slider.value, '3')
	assert.equal(state.slider.getAttribute('aria-valuetext'), '3')
	assert.equal(state.element.querySelector('.slider > span:first-of-type')?.className, '')
	assert.deepEqual(state.tickLabels(), ['2', '3', '4', '5', 'All'])
	assert.equal(state.activeTick(), '3')
	assert.deepEqual(state.stopStates(), ['before', 'active', 'after', 'after', 'after'])
	assert.deepEqual(state.categories(), defaultOrder)
	assert.deepEqual(state.titles(), [
		'Channel role',
		'Prediction',
		'Chatter labels',
		'Subscription',
		'Other Twitch badges',
		'7TV, FFZ, and BTTV'
	])
	assert.equal(state.handles().every(handle => !handle.disabled), true)
	assert.ok(state.sortable.option('animation') > 0)
	state.motion.matches = true
	state.motion.dispatchEvent(new state.window.Event('change'))
	assert.equal(state.sortable.option('animation'), 0)
})

test('saves slider steps 2..5 and maps step 6 to All (0), syncing external updates', async () => {
	const state = await setup()

	state.slider.value = '6'
	state.slider.dispatchEvent(new state.window.Event('input', { bubbles: true }))
	state.slider.dispatchEvent(new state.window.Event('change', { bubbles: true }))
	await setImmediate()
	assert.equal(state.storage.badgeLimit, 0)
	assert.equal(state.activeTick(), 'All')
	assert.deepEqual(state.stopStates(), ['before', 'before', 'before', 'before', 'active'])
	assert.equal(state.slider.getAttribute('aria-valuetext'), 'All')

	state.clickTick('4')
	await setImmediate()
	assert.equal(state.storage.badgeLimit, 4)
	assert.equal(state.slider.value, '4')
	assert.equal(state.activeTick(), '4')
	assert.deepEqual(state.stopStates(), ['before', 'before', 'active', 'after', 'after'])

	state.external('badgeLimit', 0)
	assert.equal(state.slider.value, '6')
	assert.equal(state.activeTick(), 'All')

	state.external('badgeLimit', 2)
	assert.equal(state.slider.value, '2')
	assert.equal(state.activeTick(), '2')
	assert.deepEqual(state.stopStates(), ['active', 'after', 'after', 'after', 'after'])
})

test('reorders categories with keyboard keys, preserves focus and syncs external order', async () => {
	const state = await setup()
	const labelHandle = state.element.querySelector('li[data-category="Label"] .badge-drag-handle')

	labelHandle.focus()
	labelHandle.dispatchEvent(new state.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
	await setImmediate()
	assert.deepEqual(state.categories(), ['Label', 'Role', 'Prediction', 'Subscription', 'OtherTwitch', 'ThirdParty'])
	assert.deepEqual(state.storage.badgeOrder, ['Label', 'Role', 'Prediction', 'Subscription', 'OtherTwitch', 'ThirdParty'])
	assert.equal(state.window.document.activeElement, labelHandle)

	labelHandle.dispatchEvent(new state.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
	await setImmediate()
	assert.deepEqual(state.categories(), ['Role', 'Label', 'Prediction', 'Subscription', 'OtherTwitch', 'ThirdParty'])

	labelHandle.dispatchEvent(new state.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }))
	await setImmediate()
	assert.deepEqual(state.categories(), ['Role', 'Prediction', 'Subscription', 'OtherTwitch', 'ThirdParty', 'Label'])

	labelHandle.dispatchEvent(new state.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
	await setImmediate()
	assert.deepEqual(state.categories(), ['Role', 'Prediction', 'Subscription', 'OtherTwitch', 'Label', 'ThirdParty'])

	state.external('badgeOrder', [...defaultOrder].reverse())
	assert.deepEqual(state.categories(), [...defaultOrder].reverse())
})

test('rolls back on save failure, shows an error toast and keeps controls disabled on load failure', async () => {
	const broken = await setup({ failure: new Error('Storage unavailable') })

	assert.equal(broken.slider.disabled, true)
	broken.clickTick('All')
	assert.equal(broken.slider.value, '3')
	assert.equal(broken.handles().every(handle => handle.disabled), true)
	assert.equal(broken.element.querySelector('.error').hidden, false)

	const state = await setup({ limit: 3 })

	state.storage.set = async () => {
		throw new Error('Quota exceeded')
	}
	state.slider.value = '5'
	state.slider.dispatchEvent(new state.window.Event('change', { bubbles: true }))
	await setImmediate()
	assert.equal(state.slider.value, '3')
	assert.equal(state.activeTick(), '3')
	assert.deepEqual(state.stopStates(), ['before', 'active', 'after', 'after', 'after'])
	assert.equal(state.element.querySelector('.error').hidden, false)
})
