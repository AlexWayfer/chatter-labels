import { OptionsStorage } from '../storage/options.js'
import { MainStorage } from '../storage/main.js'
import { ChatterCard } from './chatter-card.js'
import { Chat } from './chat.js'
import { Profile } from './profile.js'
import { VodMessageMenu } from './vod-message-menu.js'
import { injectPageBridge } from './bridge.js'
import { mountContentStyles } from './styles.js'

const runtimeId = chrome.runtime.id
const teardownEvent = `chatter-labels:teardown:${runtimeId}`

window.dispatchEvent(new Event(teardownEvent))

let tornDown = false

window.addEventListener(teardownEvent, () => {
	tornDown = true
}, { once: true })

const
	removeStyles = mountContentStyles(runtimeId),
	[removeBridge, optionsStorage] = await Promise.all([
		injectPageBridge('twitch', runtimeId),
		OptionsStorage.create()
	]),
	mainStorage = await MainStorage.create(optionsStorage),
	chats = await Chat.createAll(mainStorage, optionsStorage),
	vodMenu = new VodMessageMenu(mainStorage, chats.find(chat => chat.kind.name === 'vod')),
	profile = new Profile(mainStorage)

const observer = new MutationObserver(mutations => {
	profile.handleMutations(mutations)
	for (const mutation of mutations) {
		for (const addedNode of mutation.addedNodes) {
			ChatterCard.createIfNeeded(addedNode, mainStorage)
			vodMenu.attachIfNeeded(addedNode)

			for (const chat of chats) chat.attachIfNeeded(addedNode)
		}

		for (const removedNode of mutation.removedNodes) {
			for (const chat of chats) chat.detachIfNeeded(removedNode)
		}
	}
})

const refreshChats = () => {
	for (const chat of chats) chat.refresh()
}

const cleanup = () => {
	removeBridge()
	removeStyles()
	observer.disconnect()
	document.removeEventListener('chatter-labels:user-id', refreshChats, true)
	for (const chat of chats) chat.destroy()
	ChatterCard.destroyAll()
	vodMenu.destroy()
	profile.destroy()
	mainStorage.destroy()
	optionsStorage.destroy()
}

if (tornDown) {
	cleanup()
} else {
	window.addEventListener(teardownEvent, cleanup, { once: true })

	observer.observe(document.body, {
		childList: true, subtree: true, attributes: true, attributeFilter: ['href']
	})

	document.addEventListener('chatter-labels:user-id', refreshChats, true)
	mainStorage.startAutoRefresh()

	for (const chat of chats) chat.attachIfNeeded(document.body)
	ChatterCard.createIfNeeded(document.body, mainStorage)
	vodMenu.attachIfNeeded(document.body)
}
