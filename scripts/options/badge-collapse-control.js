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
	storedBadgeOrder
} from '../models/badge-collapse.js'
import Sortable from '../../vendor/sortablejs/sortable.js'
import { DiscreteSlider } from './discrete-slider.js'

const categoryTitles = new Map(BADGE_CATEGORIES.map(category => [category.id, category.title]))

function limitToSliderPosition(limit) {
	if (limit === BADGE_LIMIT_ALL) return ALL_BADGES_POSITION
	return Math.min(MAX_BADGE_LIMIT, Math.max(MIN_BADGE_LIMIT, limit))
}

function sliderPositionToLimit(value) {
	const position = Math.min(ALL_BADGES_POSITION, Math.max(MIN_BADGE_LIMIT, Math.trunc(Number(value))))

	return position === ALL_BADGES_POSITION ? BADGE_LIMIT_ALL : position
}

function formatLimitText(limit) {
	return limit === BADGE_LIMIT_ALL ? 'All' : String(limit)
}

export class BadgeCollapseControl {
	#element
	#storage
	#slider
	#orderList
	#itemTemplate
	#error
	#savedLimit = DEFAULT_BADGE_LIMIT
	#selectedLimit = DEFAULT_BADGE_LIMIT
	#savedOrder = [...DEFAULT_BADGE_ORDER]
	#selectedOrder = [...DEFAULT_BADGE_ORDER]
	#pendingLimit = 0
	#limitRequest = 0
	#pendingOrder = 0
	#orderRequest = 0
	#dragging = false
	#disabled = true

	static async create(element, storage) {
		const control = new this(element, storage)

		try {
			const [limit, order] = await Promise.all([
				storage.get('badgeLimit'),
				storage.get('badgeOrder')
			])

			control.#setSavedLimit(limit)
			control.#setSavedOrder(order)
			control.#disable(false)
		} catch {
			control.#showError('Could not load chat badge settings. Reload to try again.')
		}

		return control
	}

	constructor(element, storage) {
		this.#element = element
		this.#storage = storage
		this.#slider = new DiscreteSlider(element.querySelector('.discrete-slider'), {
			formatStep: value => formatLimitText(sliderPositionToLimit(value))
		})
		this.#orderList = element.querySelector('.badge-order')
		this.#itemTemplate = element.querySelector('template#badge-category')
		this.#error = element.querySelector('.error')

		this.#applyLimit()
		this.#renderOrder()

		this.#slider.input.addEventListener('input', () => {
			this.#selectedLimit = sliderPositionToLimit(this.#slider.value)
			this.#applyLimit()
		})
		this.#slider.input.addEventListener('change', () => {
			this.saveLimit(sliderPositionToLimit(this.#slider.value))
		})

		const ownerWindow = element.ownerDocument.defaultView
		const reducedMotion = ownerWindow.matchMedia('(prefers-reduced-motion: reduce)')
		const animationDuration = 200
		const sortable = Sortable.create(this.#orderList, {
			draggable: '> li',
			handle: '.badge-drag-handle:enabled',
			direction: 'vertical',
			animation: reducedMotion.matches ? 0 : animationDuration,
			easing: 'ease-out',
			forceFallback: true,
			fallbackTolerance: 4,
			scrollSensitivity: 72,
			scrollSpeed: 16,
			revertOnSpill: true,
			onChoose: () => {
				this.#dragging = true
			},
			onStart: () => {
				Sortable.ghost.inert = true
			},
			onUnchoose: () => {
				this.#dragging = false
			},
			onEnd: ({ originalEvent }) => {
				if (originalEvent?.type === 'pointercancel' || originalEvent?.type === 'touchcancel') {
					for (const item of this.#items) {
						for (const animation of item.getAnimations?.() ?? []) {
							if (animation.transitionProperty === 'transform') animation.finish()
						}
					}
					this.#renderOrder()
					return
				}
				const nextOrder = this.#readOrder()

				if (JSON.stringify(nextOrder) !== JSON.stringify(this.#selectedOrder)) {
					this.saveOrder(nextOrder)
				}
			}
		})

		reducedMotion.addEventListener('change', () => {
			sortable.option('animation', reducedMotion.matches ? 0 : animationDuration)
		})

		element.ownerDocument.addEventListener('keydown', event => {
			if (event.key === 'Escape' && this.#dragging) {
				event.preventDefault()
				this.#orderList.dispatchEvent(new ownerWindow.PointerEvent('pointercancel', { bubbles: true }))
			}
		})

		storage.subscribe('badgeLimit', limit => {
			this.#savedLimit = badgeLimitFromStored(limit)
			if (!this.#pendingLimit) this.#setSavedLimit(this.#savedLimit)
		})
		storage.subscribe('badgeOrder', order => {
			this.#savedOrder = badgeOrderFromStored(order)
			if (!this.#pendingOrder && !this.#dragging) this.#setSavedOrder(this.#savedOrder)
		})
	}

	async saveLimit(limit) {
		const normalized = badgeLimitFromStored(limit)
		const request = ++this.#limitRequest

		this.#pendingLimit++
		this.#selectedLimit = normalized
		this.#error.hidden = true
		this.#applyLimit()

		try {
			await this.#storage.set('badgeLimit', normalized)
			this.#savedLimit = normalized
		} catch {
			if (request === this.#limitRequest) {
				this.#showError('Could not save chat badge settings. Please try again.')
			}
		} finally {
			this.#pendingLimit--
			if (request === this.#limitRequest) this.#setSavedLimit(this.#savedLimit)
		}
	}

	async saveOrder(order) {
		const normalized = badgeOrderFromStored(order)
		const request = ++this.#orderRequest

		this.#pendingOrder++
		this.#selectedOrder = normalized
		this.#error.hidden = true

		try {
			await this.#storage.set('badgeOrder', storedBadgeOrder(normalized))
			this.#savedOrder = normalized
		} catch {
			if (request === this.#orderRequest) {
				this.#showError('Could not save chat badge settings. Please try again.')
			}
		} finally {
			this.#pendingOrder--
			if (request === this.#orderRequest && !this.#dragging) {
				this.#setSavedOrder(this.#savedOrder)
			}
		}
	}

	get #items() {
		return [...this.#orderList.children].filter(item => item !== Sortable.ghost && item.tagName === 'LI')
	}

	#readOrder() {
		return badgeOrderFromStored(this.#items.map(item => item.dataset.category))
	}

	#setSavedLimit(limit) {
		this.#savedLimit = badgeLimitFromStored(limit)
		this.#selectedLimit = this.#savedLimit
		this.#applyLimit()
	}

	#setSavedOrder(order) {
		this.#savedOrder = badgeOrderFromStored(order)
		this.#selectedOrder = [...this.#savedOrder]
		if (JSON.stringify(this.#readOrder()) !== JSON.stringify(this.#selectedOrder)) {
			this.#renderOrder()
		}
	}

	#applyLimit() {
		this.#slider.value = limitToSliderPosition(this.#selectedLimit)
	}

	#renderOrder() {
		const doc = this.#element.ownerDocument
		const focusedCategory = doc.activeElement?.closest?.('li[data-category]')?.dataset.category

		this.#orderList.replaceChildren(
			...this.#selectedOrder.map(categoryId => {
				const fragment = doc.importNode(this.#itemTemplate.content, true)
				const item = fragment.querySelector('li')
				const handle = item.querySelector('.badge-drag-handle')
				const title = categoryTitles.get(categoryId) ?? categoryId

				item.dataset.category = categoryId
				item.querySelector('.badge-category-title').textContent = title
				handle.disabled = this.#disabled
				handle.setAttribute('aria-label', `Move ${title}`)
				handle.addEventListener('keydown', event => this.#handleKeydown(event, item, handle))

				return item
			})
		)

		if (focusedCategory) {
			this.#orderList.querySelector(`li[data-category="${focusedCategory}"] .badge-drag-handle`)?.focus()
		}
	}

	#handleKeydown(event, item, handle) {
		if (
			handle.disabled ||
			this.#dragging ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		) return

		const items = this.#items
		const index = items.indexOf(item)
		const destinations = new Map([
			['ArrowUp', index - 1],
			['ArrowDown', index + 1],
			['Home', 0],
			['End', items.length - 1]
		])

		if (!destinations.has(event.key)) return

		const destination = destinations.get(event.key)

		if (index < 0 || destination < 0 || destination >= items.length || index === destination) return

		event.preventDefault()
		const before = items[destination + Number(index < destination)] ?? null

		this.#orderList.insertBefore(item, before)
		handle.focus()
		this.saveOrder(this.#readOrder())
	}

	#disable(disabled) {
		this.#disabled = disabled
		this.#slider.disabled = disabled
		for (const handle of this.#orderList.querySelectorAll('.badge-drag-handle')) {
			handle.disabled = disabled
		}
	}

	#showError(message) {
		this.#error.textContent = message
		this.#error.hidden = false
	}
}
