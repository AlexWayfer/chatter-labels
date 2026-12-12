const MENU_MARGIN_PX = 4
const MENU_MAX_HEIGHT_PX = 240
const MENU_MIN_HEIGHT_PX = 80
let nextMenuId = 0

/**
 * Attaches keyboard-accessible comment autocompletion to an input and its suggestion list.
 */
export class CommentAutocomplete {
	#input
	#menu
	#getSuggestions
	#open = false
	#above = false
	#items = []
	#activeIndex = -1
	#suppressInput = false
	#listenersAttached = false

	constructor(input, menu, getSuggestions) {
		this.#input = input
		this.#menu = menu
		this.#getSuggestions = getSuggestions

		if (!this.#menu.id) {
			nextMenuId += 1
			this.#menu.id = `comment-suggestions-${nextMenuId}`
		}

		this.#input.autocomplete = 'off'
		this.#input.setAttribute('role', 'combobox')
		this.#input.setAttribute('aria-autocomplete', 'list')
		this.#input.setAttribute('aria-expanded', 'false')
		this.#input.setAttribute('aria-controls', this.#menu.id)
		this.#menu.setAttribute('role', 'listbox')

		this.#input.addEventListener('focus', this.#onFocus)
		this.#input.addEventListener('click', this.#onClick)
		this.#input.addEventListener('input', this.#onInput)
		this.#input.addEventListener('keydown', this.#onKeydown)
		this.#input.addEventListener('blur', this.#onBlur)
	}

	get isOpen() {
		return this.#open
	}

	open() {
		if (this.#input.disabled || this.#input.readOnly) {
			this.close()
			return
		}

		const suggestions = this.#getSuggestions(this.#input.value)

		if (!suggestions.length) {
			this.close()
			return
		}

		this.#items = suggestions
		this.#activeIndex = -1
		this.#renderItems()
		this.#open = true
		this.#menu.hidden = false
		this.#menu.classList.add('active')
		this.#input.setAttribute('aria-expanded', 'true')
		this.#input.removeAttribute('aria-activedescendant')

		if (typeof this.#menu.showPopover === 'function') {
			try {
				this.#menu.setAttribute('popover', 'manual')
				if (!this.#menu.matches(':popover-open')) this.#menu.showPopover()
			} catch {
				// Ignore popover errors in detached or unsupported environments.
			}
		}

		this.#position()
		this.#attachWindowListeners()
	}

	close() {
		if (!this.#open && this.#menu.hidden) return

		this.#open = false
		this.#above = false
		this.#activeIndex = -1
		this.#items = []
		this.#menu.classList.remove('active', 'above')
		this.#menu.hidden = true
		this.#menu.replaceChildren()
		this.#input.setAttribute('aria-expanded', 'false')
		this.#input.removeAttribute('aria-activedescendant')

		if (typeof this.#menu.hidePopover === 'function') {
			try {
				if (this.#menu.matches(':popover-open')) this.#menu.hidePopover()
			} catch {
				// Ignore popover errors in detached or unsupported environments.
			}
		}
		this.#menu.removeAttribute('popover')

		this.#detachWindowListeners()
	}

	destroy() {
		this.close()
		this.#input.removeEventListener('focus', this.#onFocus)
		this.#input.removeEventListener('click', this.#onClick)
		this.#input.removeEventListener('input', this.#onInput)
		this.#input.removeEventListener('keydown', this.#onKeydown)
		this.#input.removeEventListener('blur', this.#onBlur)
	}

	#onFocus = () => {
		this.open()
	}

	#onClick = () => {
		if (!this.#open) this.open()
	}

	#onInput = () => {
		if (this.#suppressInput) return
		this.open()
	}

	#onBlur = () => {
		this.close()
	}

	#onKeydown = event => {
		switch (event.key) {
			case 'ArrowDown':
			case 'ArrowUp': {
				event.preventDefault()
				if (!this.#open) {
					this.open()
					return
				}
				const delta = event.key === 'ArrowDown' !== this.#above ? 1 : -1

				this.#moveSelection(delta)
				break
			}
			case 'Enter':
				if (this.#open && this.#activeIndex >= 0) {
					event.preventDefault()
					this.#selectIndex(this.#activeIndex)
				}
				break
			case 'Escape':
				if (this.#open) {
					event.preventDefault()
					event.stopPropagation()
					this.close()
				}
				break
			case 'Tab':
				this.close()
				break
		}
	}

	#onWindowChange = () => {
		if (!this.#open) return
		if (!this.#input.isConnected) {
			this.close()
			return
		}
		this.#position()
	}

	#attachWindowListeners() {
		if (this.#listenersAttached) return
		const win = this.#input.ownerDocument.defaultView

		if (!win) return
		win.addEventListener('scroll', this.#onWindowChange, true)
		win.addEventListener('resize', this.#onWindowChange)
		this.#listenersAttached = true
	}

	#detachWindowListeners() {
		if (!this.#listenersAttached) return
		const win = this.#input.ownerDocument.defaultView

		if (win) {
			win.removeEventListener('scroll', this.#onWindowChange, true)
			win.removeEventListener('resize', this.#onWindowChange)
		}
		this.#listenersAttached = false
	}

	#renderItems() {
		const doc = this.#menu.ownerDocument
		const fragment = doc.createDocumentFragment()

		for (const [index, text] of this.#items.entries()) {
			const item = doc.createElement('li')

			item.id = `${this.#menu.id}-option-${index}`
			item.setAttribute('role', 'option')
			item.setAttribute('aria-selected', 'false')
			item.textContent = text
			item.addEventListener('pointerdown', event => {
				event.preventDefault()
				this.#selectIndex(index)
			})
			item.addEventListener('mousedown', event => {
				event.preventDefault()
			})
			item.addEventListener('click', () => {
				if (this.#open) this.#selectIndex(index)
			})
			fragment.append(item)
		}

		this.#menu.replaceChildren(fragment)
	}

	#moveSelection(delta) {
		if (!this.#items.length) return

		if (this.#activeIndex < 0) {
			this.#activeIndex = delta > 0 ? 0 : this.#items.length - 1
		} else {
			this.#activeIndex = (this.#activeIndex + delta + this.#items.length) % this.#items.length
		}

		this.#updateActiveOption()
	}

	#updateActiveOption() {
		const children = this.#menu.children

		for (let index = 0; index < children.length; index += 1) {
			const item = children[index]
			const active = index === this.#activeIndex

			item.classList.toggle('active', active)
			item.setAttribute('aria-selected', String(active))
			if (active) {
				this.#input.setAttribute('aria-activedescendant', item.id)
				if (typeof item.scrollIntoView === 'function') item.scrollIntoView({ block: 'nearest' })
			}
		}
	}

	#selectIndex(index) {
		const value = this.#items[index]

		if (value === undefined) return

		this.#input.value = value
		this.close()
		this.#suppressInput = true
		try {
			const EventClass = this.#input.ownerDocument.defaultView?.Event ?? Event

			this.#input.dispatchEvent(new EventClass('input', { bubbles: true }))
		} finally {
			this.#suppressInput = false
		}
	}

	#position() {
		const win = this.#input.ownerDocument.defaultView
		const rect = this.#input.getBoundingClientRect()
		const viewportHeight = win?.innerHeight ?? 0
		const viewportWidth = win?.innerWidth ?? 0
		const spaceBelow = Math.max(0, viewportHeight - rect.bottom - MENU_MARGIN_PX)
		const spaceAbove = Math.max(0, rect.top - MENU_MARGIN_PX)
		const contentHeight = Math.min(MENU_MAX_HEIGHT_PX, this.#menu.scrollHeight || MENU_MAX_HEIGHT_PX)
		const above = viewportHeight > 0 && spaceBelow < contentHeight && spaceAbove > spaceBelow
		const availableHeight = above ? spaceAbove : spaceBelow
		const maxHeight = viewportHeight > 0
			? Math.min(MENU_MAX_HEIGHT_PX, Math.max(MENU_MIN_HEIGHT_PX, availableHeight))
			: MENU_MAX_HEIGHT_PX

		this.#above = above
		this.#menu.classList.toggle('above', above)
		this.#menu.style.maxHeight = `${maxHeight}px`
		this.#menu.style.width = `${rect.width}px`
		this.#menu.style.left = `${Math.max(
			MENU_MARGIN_PX,
			Math.min(rect.left, Math.max(MENU_MARGIN_PX, viewportWidth - rect.width - MENU_MARGIN_PX))
		)}px`

		if (above) {
			this.#menu.style.top = 'auto'
			this.#menu.style.bottom = `${viewportHeight - rect.top + MENU_MARGIN_PX}px`
		} else {
			this.#menu.style.bottom = 'auto'
			this.#menu.style.top = `${rect.bottom + MENU_MARGIN_PX}px`
		}
	}
}
