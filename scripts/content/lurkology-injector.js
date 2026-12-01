import { OptionsStorage } from '../storage/options.js'
import { MainStorage } from '../storage/main.js'
import { Lurkology } from './lurkology.js'

const teardownEvent = `chatter-labels:teardown:${chrome.runtime.id}`

window.dispatchEvent(new Event(teardownEvent))

let tornDown = false

window.addEventListener(teardownEvent, () => {
	tornDown = true
}, { once: true })

const optionsStorage = await OptionsStorage.create()
const mainStorage = await MainStorage.create(optionsStorage)
const integration = await Lurkology.create(mainStorage)

const cleanup = () => {
	integration.destroy()
	mainStorage.destroy()
	optionsStorage.destroy()
}

if (tornDown) {
	cleanup()
} else {
	mainStorage.startAutoRefresh()
	window.addEventListener(teardownEvent, cleanup, { once: true })
}
