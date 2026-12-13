export function mountMessageUserIdBridge(runtimeId) {
	const safeId = String(runtimeId).replace(/[^a-zA-Z0-9_-]/gu, '_')
	const resultAttribute = `data-chatter-labels-user-id-${safeId}`
	const badgeAttribute = `data-chatter-labels-badge-${safeId}`
	const badgeTitleAttribute = `data-chatter-labels-badge-title-${safeId}`
	const resolveEvent = `chatter-labels:resolve-user-id:${runtimeId}`
	const resolveBadgeEvent = `chatter-labels:resolve-badge:${runtimeId}`
	const teardownEvent = `chatter-labels:teardown:${runtimeId}`
	const bridgeTeardownEvent = `chatter-labels:bridge-teardown:${runtimeId}`

	document.dispatchEvent(new Event(bridgeTeardownEvent))

	const fiberFromNode = node => {
		const key = Object.keys(node).find(name => name.startsWith('__reactFiber$'))

		return key
			? node[key]
			: undefined
	}

	const committedFibers = (node, maxDepth = 40) => {
		const start = fiberFromNode(node)

		if (!start) return []
		const ancestors = []

		for (let current = start; current && ancestors.length < 500; current = current.return) {
			ancestors.push(current)
		}

		const top = ancestors.at(-1)
		const currentRoot = top?.stateNode?.current

		if (currentRoot) {
			const resolved = Array.from({ length: ancestors.length })
			let current = currentRoot

			resolved[ancestors.length - 1] = current
			for (let index = ancestors.length - 2; index >= 0; index--) {
				const candidate = ancestors[index]
				const { alternate } = candidate
				let match = null

				for (let child = current.child; child; child = child.sibling) {
					if (child === candidate || alternate && child === alternate) {
						match = child
						break
					}
				}
				if (!match) {
					if (candidate.return === current && alternate?.return !== current) {
						match = candidate
					} else if (alternate?.return === current && candidate.return !== current) {
						match = alternate
					} else {
						match = current === ancestors[index + 1]
							? candidate
							: alternate ?? candidate
					}
				}
				current = match
				resolved[index] = current
			}
			return resolved.slice(0, maxDepth)
		}

		return ancestors.slice(0, maxDepth)
	}

	class MessageUserId {
		static WHISPER_SELECTOR = '.whispers-list-item, .whispers__header, .thread-header, .thread-message__message'

		static EVENT_SELECTOR =
			'.moderation-actions-list-item__clickable-name, .activity-base-list-item__subtitle button.tw-link'

		static LIST_BOUNDARY_SELECTOR = [
			'.chat-scrollable-area__message-container',
			'.chat-input-tray__open',
			'.base-chat-replies-list',
			'.video-chat__message-list-wrapper',
			'.message-list',
			'[role="list"]'
		].join(', ')

		#element
		#whisper
		#eventUser

		constructor(element) {
			this.#element = element
			this.#whisper = element.matches(this.constructor.WHISPER_SELECTOR)
			this.#eventUser = element.matches(this.constructor.EVENT_SELECTOR)
		}

		resolve() {
			let fibers = []

			for (let element = this.#element; element; element = element.parentElement) {
				fibers = committedFibers(element, 40)
				if (fibers.length || !this.#whisper && !this.#eventUser) break
			}

			for (const fiber of fibers) {
				if (
					!this.#whisper &&
					!this.#eventUser &&
					fiber.stateNode !== this.#element &&
					fiber.stateNode?.nodeType === 1 &&
					fiber.stateNode.matches?.(this.constructor.LIST_BOUNDARY_SELECTOR)
				) {
					break
				}

				const props = fiber.memoizedProps ?? {}

				if (this.#eventUser) {
					const key = this.#element.matches('.moderation-actions-list-item__clickable-name')
						? 'event'
						: 'activity'

					if (Object.hasOwn(props, key)) return this.#fromEvent(props[key])
					continue
				}

				if (this.#whisper) {
					const userId = this.#fromWhisperProps(props)

					if (userId) return String(userId)
					continue
				}

				const
					message = props.message ?? props.autoModMessage,
					messageContext = props.messageContext ?? props.context,
					user = message?.user ?? message?.sender ?? messageContext?.author,
					commenter = messageContext?.comment?.commenter,
					commenterId = typeof commenter === 'string' || typeof commenter === 'number'
						? commenter
						: commenter?.userID ?? commenter?.id ?? commenter?._id

				if (user?.login != 'automod' && user?.name != 'automod') {
					const userId = user?.userID ?? user?.id ?? message?.userID ?? commenterId

					if (userId) return String(userId)
				}
			}
		}

		#fromEvent(data) {
			if (!data) return
			const username = this.#element.textContent.trim().toLowerCase()
			const ids = new Set()

			for (const text of [data.title, data.content]) {
				const fragments = text?.localizedStringFragments ?? text?.fragments

				if (!Array.isArray(fragments)) continue
				for (const fragment of fragments) {
					const token = fragment?.token
					const id = token?.userID ?? token?.id

					if (!id || typeof token.login !== 'string') continue
					const names = [token.login, token.displayName, `${token.displayName} (${token.login})`]

					if (names.some(name => name?.toLowerCase() === username)) ids.add(String(id))
				}
			}
			return ids.size === 1 ? [...ids][0] : undefined
		}

		#fromWhisperProps(props) {
			if (this.#element.matches('.whispers-list-item')) return props.user?.id
			if (this.#element.matches('.thread-header')) return props.interlocutor?.id
			if (this.#element.matches('.whispers__header')) {
				const { currentUser, whisperThread } = props.data ?? {}

				if (!currentUser?.id || !Array.isArray(whisperThread?.participants)) return
				const peers = whisperThread.participants.filter(user => user?.id && user.id != currentUser.id)

				return peers.length === 1 ? peers[0].id : undefined
			}

			const from = props.message?.from

			if (typeof from === 'string' || typeof from === 'number') return from
			if (from?.id) return from.id
			if (!props.participantsByID) return

			const username = this.#element.querySelector('.thread-message__message--user-name')
				?.textContent.trim().toLowerCase()
			const matches = Object.values(props.participantsByID).filter(user => {
				return username && [user?.login, user?.displayName].some(name => name?.toLowerCase() === username)
			})

			return matches.length === 1 ? matches[0].id : undefined
		}
	}

	const cleanText = value => {
		return typeof value === 'string' ? value.trim() : ''
	}

	const lookup = (collection, key) => {
		if (!collection || key == null || key === '') return
		if (typeof collection.get === 'function') {
			const direct = collection.get(key)

			if (direct !== undefined) return direct
			if (typeof key === 'string' && (/^\d+$/u).test(key)) return collection.get(Number(key))
			return
		}
		if (typeof collection === 'object' && Object.hasOwn(collection, key)) return collection[key]
	}

	const titleFromBadgeEntry = (entry, version) => {
		if (!entry || typeof entry !== 'object') return ''
		if (version != null && version !== '') {
			const ver = lookup(entry.versions, version) ??
				lookup(entry.versions, String(version)) ??
				lookup(entry, version) ??
				lookup(entry, String(version))
			const verTitle = cleanText(ver?.title ?? ver?.description)

			if (verTitle) return verTitle
		}
		const directTitle = cleanText(entry.title ?? entry.description)

		if (directTitle) return directTitle
		let versions = null

		if (entry.versions && typeof entry.versions === 'object') versions = entry.versions
		else if (typeof entry.values === 'function') versions = entry
		if (versions) {
			const firstVersion = lookup(versions, '1') ??
				(typeof versions.values === 'function'
					? versions.values().next().value
					: Object.values(versions)[0])

			return cleanText(firstVersion?.title ?? firstVersion?.description)
		}
		return ''
	}

	const resolveBadge = element => {
		const boundarySelector =
			'.chat-line__message--badges, .chat-line__message, .vod-message, .vcml-message, .automod-queue-item'
		let setId = ''
		let title = ''
		let provider = ''
		let badgeId = ''
		let version = ''
		let badgeIndex = ''
		let tooltipNode = null

		for (let node = element, hops = 0; node && hops < 5; node = node.parentElement, hops++) {
			if (hops > 0 && node.matches?.(boundarySelector)) break
			const dataset = node.dataset ?? {}

			provider ||= cleanText(dataset.provider).toLowerCase()
			badgeId ||= cleanText(dataset.badge || dataset.badgeSetId || dataset.setId || dataset.aBadge)
			version ||= cleanText(dataset.version || dataset.badgeVersion)
			badgeIndex ||= cleanText(dataset.badgeIdx)
			if (!tooltipNode && dataset.tooltipType === 'badge') tooltipNode = node
			if (!setId) {
				const replaced = cleanText(dataset.replaced)

				if (replaced) setId = replaced
				else if (provider === 'twitch' && badgeId) setId = badgeId
				else if (!provider && badgeId && !node.classList?.contains('ffz-badge')) setId = badgeId
			}

			for (const fiber of committedFibers(node, 12)) {
				const props = fiber.memoizedProps ?? {}

				if (
					props.message ||
					props.autoModMessage ||
					props.messageContext ||
					props.context ||
					props.badgesToRender ||
					Array.isArray(props.badges)
				) {
					break
				}
				const badge = props.badge ?? props.schemaBadge

				setId ||= cleanText(badge?.setID ?? badge?.setId ?? badge?.id ?? props.badgeSetID ?? props.setID)
				version ||= cleanText(badge?.version == null ? '' : String(badge.version))
				title ||= cleanText(badge?.title ?? badge?.description ?? props.title ?? props.label)
			}
		}

		const targetId = badgeId || setId
		const roomElement = element.closest?.('[data-room-id], [data-room]')
		let roomId = cleanText(roomElement?.dataset?.roomId)
		let roomLogin = cleanText(roomElement?.dataset?.room)

		if (!title && (targetId || tooltipNode)) {
			const messageContainer = element.closest?.(
				'.chat-line__message, .vod-message, .vcml-message, .automod-queue-item'
			) ?? element

			for (let node = messageContainer; node && !title; node = node.parentElement) {
				const fibers = committedFibers(node, 40)

				for (const fiber of fibers) {
					const props = fiber.memoizedProps ?? {}
					const message = props.message ?? props.autoModMessage
					const messageContext = props.messageContext ?? props.context
					const rawRoomId = props.channelID ??
						message?.channelID ??
						props.roomID ??
						message?.roomID ??
						messageContext?.comment?.channelId

					roomId ||= cleanText(rawRoomId == null ? '' : String(rawRoomId))
					roomLogin ||= cleanText(
						props.channelLogin ?? message?.channelLogin ?? props.roomLogin ?? message?.roomLogin
					)

					if (!title && targetId && props.badgeSets) {
						title = cleanText(props.badgeSets.getBadgeInfo?.(targetId, version)?.title) ||
							cleanText(props.badgeSets.getBadge?.(targetId, version)?.title) ||
							titleFromBadgeEntry(lookup(props.badgeSets.channel, targetId), version) ||
							titleFromBadgeEntry(lookup(props.badgeSets.channelsBySet, targetId), version) ||
							titleFromBadgeEntry(lookup(props.badgeSets.global, targetId), version) ||
							titleFromBadgeEntry(lookup(props.badgeSets.globalsBySet, targetId), version) ||
							titleFromBadgeEntry(lookup(props.badgeSets.badges, targetId), version)
					}

					if (!title && Array.isArray(message?.ffz_badges)) {
						const indexed = badgeIndex !== '' ? message.ffz_badges[Number(badgeIndex)] : undefined

						if (indexed && (!targetId || indexed.id == targetId || indexed.badge == targetId)) {
							title = cleanText(indexed.title)
						}
						if (!title && targetId) {
							const found = message.ffz_badges.find(
								item => item?.id == targetId || item?.badge == targetId
							)

							title = cleanText(found?.title)
						}
					}

					if (!title && targetId) {
						for (const source of [
							message?.dynamicBadges,
							message?.displayBadges,
							message?.badges,
							props.badgeDynamicData,
							message?.badgeDynamicData
						]) {
							if (Array.isArray(source)) {
								const match = source.find(item => {
									const itemId = item?.setID ?? item?.setId ?? item?.id

									return itemId === targetId &&
										(!version || !item?.version || String(item.version) === version)
								})

								title = cleanText(match?.title ?? match?.description)
							} else {
								title = titleFromBadgeEntry(lookup(source, targetId), version)
							}
							if (title) break
						}
					}

					if (title) break
				}
				if (fibers.length) break
			}
		}

		const ffz = window.ffz ?? window.FrankerFaceZ?.get?.() ?? window.FrankerFaceZ?.instance

		if (!title && ffz && targetId) {
			const badgeService = ffz.resolve?.('chat.badges') ?? ffz.resolve?.('badges')

			if (badgeService && provider && provider !== 'twitch') {
				const ffzEntry = lookup(badgeService.badges, targetId) ?? badgeService.getBadge?.(targetId)

				title = titleFromBadgeEntry(ffzEntry, version)
				if (!title && ffzEntry?.base_id) {
					title = titleFromBadgeEntry(lookup(badgeService.badges, ffzEntry.base_id), version)
				}
			}

			if (!title && (!provider || provider === 'twitch')) {
				title = titleFromBadgeEntry(
					badgeService?.getTwitchBadge?.(targetId, version, roomId || undefined, roomLogin || undefined),
					version
				)
				if (!title) {
					const chatService = ffz.resolve?.('chat')
					const rooms = []
					const byId = roomId ? lookup(chatService?.rooms, roomId) : undefined
					const byLogin = roomLogin
						? lookup(chatService?.rooms_by_login ?? chatService?.rooms, roomLogin)
						: undefined

					if (byId) rooms.push(byId)
					if (byLogin && !rooms.includes(byLogin)) rooms.push(byLogin)
					const allRooms = typeof chatService?.rooms?.values === 'function'
						? chatService.rooms.values()
						: Object.values(chatService?.rooms ?? {})

					for (const room of allRooms) {
						if (room && !rooms.includes(room)) rooms.push(room)
					}
					for (const room of rooms) {
						title = titleFromBadgeEntry(lookup(room.badges, targetId), version)
						if (title) break
					}
				}
				if (!title) {
					title = titleFromBadgeEntry(lookup(badgeService?.twitch_badges, targetId), version)
				}
			}

			if (!title) {
				title = titleFromBadgeEntry(lookup(badgeService?.badges, targetId), version)
			}
		}

		if (!title && ffz && tooltipNode) {
			try {
				const tooltips = ffz.resolve?.('tooltips') ?? ffz.resolve?.('site.tooltips')
				const handler = tooltips?.types?.badge

				if (typeof handler === 'function') {
					const dummyElement = document.createElement('div')
					const rendered = handler(tooltipNode, {
						options: {},
						element: dummyElement,
						outer: dummyElement,
						add_class() {},
						mark_interactive() {},
						rerender() {},
						update() {}
					})
					const textFromRendered = value => {
						if (!value || typeof value?.then === 'function') return ''
						if (typeof value === 'string') {
							if (!value.includes('<')) return value.trim()
							const template = document.createElement('template')

							template.innerHTML = value
							return template.content.textContent.trim()
						}
						if (Array.isArray(value)) {
							return value
								.map(textFromRendered)
								.filter(Boolean)
								.join('\n')
						}
						return cleanText(value.textContent)
					}
					const lines = textFromRendered(rendered).split(/\r?\n/u)

					for (const line of lines) {
						const trimmed = line.trim()

						if (trimmed) {
							title = trimmed
							break
						}
					}
				}
			} catch {
				// Ignore incompatible FFZ tooltip handler internals.
			}
		}

		return {
			setId: setId || undefined,
			title: title || undefined
		}
	}

	const onResolve = event => {
		const element = event.target

		if (!(element instanceof Element)) return
		const userId = new MessageUserId(element).resolve()

		if (userId) element.setAttribute(resultAttribute, userId)
		else element.removeAttribute(resultAttribute)
	}

	const onResolveBadge = event => {
		const element = event.target

		if (!(element instanceof Element)) return
		const { setId, title } = resolveBadge(element)

		if (setId) element.setAttribute(badgeAttribute, setId)
		else element.removeAttribute(badgeAttribute)
		if (title) element.setAttribute(badgeTitleAttribute, title)
		else element.removeAttribute(badgeTitleAttribute)
	}

	const cleanup = () => {
		document.removeEventListener(resolveEvent, onResolve, true)
		document.removeEventListener(resolveBadgeEvent, onResolveBadge, true)
		document.removeEventListener(teardownEvent, cleanup)
		document.removeEventListener(bridgeTeardownEvent, cleanup)
	}

	document.addEventListener(resolveEvent, onResolve, true)
	document.addEventListener(resolveBadgeEvent, onResolveBadge, true)
	document.addEventListener(teardownEvent, cleanup)
	document.addEventListener(bridgeTeardownEvent, cleanup)
}
