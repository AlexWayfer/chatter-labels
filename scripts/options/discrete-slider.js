import { updateAllSliders } from '../../vendor/beercss/slider.js'

// BeerCSS renders the range track and thumb; supplement its .slider with discrete stops and step labels.
export class DiscreteSlider {
	#element
	#slider
	#input
	#stops = []
	#ticks = []
	#steps = []

	constructor(element, { formatStep = String } = {}) {
		this.#element = element
		this.#slider = element.matches('.slider') ? element : element.querySelector('.slider')
		this.#input = this.#slider.querySelector('input[type="range"]')
		this.#steps = this.#buildSteps(formatStep)
		this.#renderStops()
		this.#renderTicks()
		this.#input.addEventListener('input', () => this.#sync())
		this.#input.addEventListener('change', () => this.#sync())
		this.#sync()
	}

	get input() {
		return this.#input
	}

	get value() {
		return Number(this.#input.value)
	}

	set value(next) {
		this.#input.value = String(next)
		this.#sync()
	}

	get disabled() {
		return this.#input.disabled
	}

	set disabled(value) {
		this.#input.disabled = Boolean(value)
	}

	#buildSteps(formatStep) {
		const min = Number(this.#input.min) || 0
		const max = Number(this.#input.max) || 100
		const step = Number(this.#input.step) || 1
		const steps = []

		for (let value = min; value <= max; value += step) {
			steps.push({ value, label: String(formatStep(value)) })
		}
		return steps
	}

	#renderStops() {
		const doc = this.#element.ownerDocument
		const container = doc.createElement('span')
		const lastIndex = Math.max(1, this.#steps.length - 1)

		container.className = 'slider-stops'
		container.setAttribute('aria-hidden', 'true')
		this.#stops = this.#steps.map((step, index) => {
			const stop = doc.createElement('span')

			stop.className = 'slider-stop'
			stop.dataset.stepValue = String(step.value)
			stop.style.setProperty('--stop', String(index / lastIndex))
			return stop
		})
		container.append(...this.#stops)
		this.#slider.append(container)
	}

	#renderTicks() {
		const doc = this.#element.ownerDocument
		const container = doc.createElement('div')
		const lastIndex = Math.max(1, this.#steps.length - 1)
		const win = doc.defaultView

		container.className = 'slider-ticks'
		container.setAttribute('aria-hidden', 'true')
		this.#ticks = this.#steps.map((step, index) => {
			const tick = doc.createElement('span')

			tick.className = 'slider-tick-label'
			tick.dataset.stepValue = String(step.value)
			tick.textContent = step.label
			tick.style.setProperty('--stop', String(index / lastIndex))
			tick.addEventListener('click', () => {
				if (this.#input.disabled || Number(this.#input.value) === step.value) return
				this.#input.value = String(step.value)
				this.#input.focus()
				this.#input.dispatchEvent(new win.Event('input', { bubbles: true }))
				this.#input.dispatchEvent(new win.Event('change', { bubbles: true }))
			})
			return tick
		})
		container.append(...this.#ticks)
		this.#slider.after(container)
	}

	#sync() {
		const current = Number(this.#input.value)
		const activeStep = this.#steps.find(step => step.value === current)

		if (activeStep) this.#input.setAttribute('aria-valuetext', activeStep.label)
		for (const [index, step] of this.#steps.entries()) {
			let state = 'after'

			if (step.value < current) state = 'before'
			else if (step.value === current) state = 'active'
			this.#stops[index].dataset.state = state
			this.#ticks[index].toggleAttribute('data-active', step.value === current)
		}
		if (typeof requestAnimationFrame === 'function') updateAllSliders()
	}
}
