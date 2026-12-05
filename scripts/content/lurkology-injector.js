import { OptionsStorage } from '../storage/options.js'
import { MainStorage } from '../storage/main.js'
import { Lurkology } from './lurkology.js'
import { injectPageBridge } from './bridge.js'
import { mountContentStyles } from './styles.js'

const runtimeId = chrome.runtime.id
const teardownEvent = `chatter-labels:teardown:${runtimeId}`

window.dispatchEvent(new Event(teardownEvent))

let tornDown = false

window.addEventListener(teardownEvent, () => {
	tornDown = true
}, { once: true })

const removeStyles = mountContentStyles(runtimeId)
const [removeBridge, optionsStorage] = await Promise.all([
	injectPageBridge('lurkology', runtimeId),
	OptionsStorage.create()
])
const mainStorage = await MainStorage.create(optionsStorage)
const integration = await Lurkology.create(mainStorage, optionsStorage)

const cleanup = () => {
	removeBridge()
	removeStyles()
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
