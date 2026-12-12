import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { CommentAutocomplete } from '../scripts/comment-autocomplete.js'

const { window } = new JSDOM('<!doctype html><html><body></body></html>')

globalThis.document = window.document

afterEach(() => {
	document.body.replaceChildren()
})

function setup(suggestions = ['Alpha', 'Beta', 'Gamma'], { rect, innerHeight = 800, innerWidth = 1000 } = {}) {
	const form = document.createElement('form')
	const input = document.createElement('input')
	const menu = document.createElement('menu')
	let submitted = false

	menu.hidden = true
	form.append(input, menu)
	document.body.append(form)
	form.addEventListener('submit', event => {
		event.preventDefault()
		submitted = true
	})

	if (rect) {
		input.getBoundingClientRect = () => rect
	}
	Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight })
	Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })

	const autocomplete = new CommentAutocomplete(
		input,
		menu,
		query => suggestions.filter(item => item.toLowerCase().includes(query.trim().toLowerCase()))
	)

	return {
		form,
		input,
		menu,
		autocomplete,
		wasSubmitted: () => submitted
	}
}

test('opens on focus, navigates with arrows, selects on Enter without submitting form', () => {
	const { form, input, menu, autocomplete, wasSubmitted } = setup()
	let inputEvents = 0

	input.addEventListener('input', () => {
		inputEvents += 1
	})

	assert.equal(input.autocomplete, 'off')
	input.dispatchEvent(new window.Event('focus'))
	assert.equal(autocomplete.isOpen, true)
	assert.equal(menu.hidden, false)
	assert.deepEqual(
		Array.from(menu.children, item => item.textContent),
		['Alpha', 'Beta', 'Gamma']
	)

	input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
	input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
	assert.equal(menu.children[1].classList.contains('active'), true)

	const enterEvent = new window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true })

	input.dispatchEvent(enterEvent)
	assert.equal(enterEvent.defaultPrevented, true)
	assert.equal(input.value, 'Beta')
	assert.equal(autocomplete.isOpen, false)
	assert.equal(inputEvents, 1)
	assert.equal(wasSubmitted(), false)

	form.dispatchEvent(new window.Event('submit', { cancelable: true }))
	assert.equal(wasSubmitted(), true)
})

test('closes on Escape and reopens on click while focused', () => {
	const { input, autocomplete } = setup()

	input.dispatchEvent(new window.Event('focus'))
	assert.equal(autocomplete.isOpen, true)

	const escapeEvent = new window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true })

	input.dispatchEvent(escapeEvent)
	assert.equal(escapeEvent.defaultPrevented, true)
	assert.equal(autocomplete.isOpen, false)

	input.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
	assert.equal(autocomplete.isOpen, true)
})

test('positions above input and reverses arrow navigation when space below is tight', () => {
	const { input, menu, autocomplete } = setup(['First', 'Second'], {
		rect: { top: 700, bottom: 740, left: 20, right: 220, width: 200, height: 40 },
		innerHeight: 760
	})

	input.dispatchEvent(new window.Event('focus'))
	assert.equal(autocomplete.isOpen, true)
	assert.equal(menu.classList.contains('above'), true)
	assert.equal(menu.style.bottom, '64px')

	input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }))
	assert.equal(menu.children[0].classList.contains('active'), true)

	input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }))
	assert.equal(menu.children[1].classList.contains('active'), true)
})

test('selects suggestion on pointerdown and closes on blur', () => {
	const { input, menu, autocomplete } = setup()

	input.dispatchEvent(new window.Event('focus'))
	menu.children[2].dispatchEvent(new window.Event('pointerdown', { bubbles: true, cancelable: true }))
	assert.equal(input.value, 'Gamma')
	assert.equal(autocomplete.isOpen, false)

	input.value = ''
	input.dispatchEvent(new window.Event('focus'))
	assert.equal(autocomplete.isOpen, true)
	input.dispatchEvent(new window.Event('blur'))
	assert.equal(autocomplete.isOpen, false)
})

test('exposes comment-autocomplete.js in manifest web_accessible_resources', async () => {
	const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'))
	const resources = manifest.web_accessible_resources.flatMap(entry => entry.resources)

	assert.equal(resources.includes('scripts/comment-autocomplete.js'), true)
})
