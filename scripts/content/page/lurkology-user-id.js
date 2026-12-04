(() => {
	if (window.chatterLabelsLurkology) return
	window.chatterLabelsLurkology = true

	let users = new Map()
	let sourceMessages = []
	let threadMessages = null
	let threadParents = null
	const originalFetch = window.fetch

	// Lurkology formats a thread timestamp with dayjs as local HH:mm:ss.
	const clockOf = timestamp => {
		const date = new Date(timestamp)

		if (Number.isNaN(date.getTime())) return ''
		return [date.getHours(), date.getMinutes(), date.getSeconds()]
			.map(part => String(part).padStart(2, '0'))
			.join(':')
	}
	const wordsOf = text => (typeof text === 'string' ? text : '')
		.normalize('NFC')
		.toLowerCase()
		.match(/[\p{L}\p{M}\p{N}_]+/gu) ?? []
	const addMatch = (map, key, entry) => {
		const matches = map.get(key)

		if (matches) matches.push(entry)
		else map.set(key, [entry])
	}
	const rememberUsers = messages => {
		sourceMessages = messages
		threadMessages = null
		threadParents = null
		users = new Map(messages.flatMap(message => {
			const id = message.tags?.['target-user-id'] || message.tags?.['user-id']

			return message.id && id
				? [[message.id, {
					id: String(id), username: (message.displayName || '').replace(/^:/, '')
				}]]
				: []
		}))
	}
	const ensureThreadIndex = () => {
		if (threadMessages) return
		threadMessages = new Map()
		threadParents = new Map()
		const seenParents = new Set()

		for (const message of sourceMessages) {
			const tags = message?.tags ?? {}
			const username = (message?.displayName || '').replace(/^:/, '')
			const time = clockOf(message?.timestamp)
			const name = username.trim().normalize('NFC')

			if (message?.id && tags['user-id'] && !tags['target-user-id'] && !tags['target-msg-id'] && time && name) {
				addMatch(threadMessages, `${time}\n${name}`, {
					id: String(tags['user-id']), username, text: message.text
				})
			}
			const parentId = tags['reply-parent-msg-id']
			const parentUserId = tags['reply-parent-user-id']
			const parentName = (tags['reply-parent-display-name'] || tags['reply-parent-user-login'] || '').replace(/^:/, '')
			const parentKey = parentName.trim().normalize('NFC')

			if (!parentId || !parentUserId || !parentKey || seenParents.has(parentId)) continue
			seenParents.add(parentId)
			addMatch(threadParents, parentKey, {
				id: String(parentUserId), username: parentName, text: tags['reply-parent-msg-body']
			})
		}
		sourceMessages = []
	}
	const pick = (matches, words) => {
		if (!matches) return null
		const ranked = matches.map(match => ({ match, words: wordsOf(match.text) }))
		const fitting = ranked.filter(({ words: candidate }) => {
			let index = 0

			for (const word of candidate) {
				if (word === words[index]) index++
				if (index === words.length) return true
			}
			return index === words.length
		})
		const ids = new Set(fitting.map(({ match }) => match.id))

		if (ids.size === 1) return fitting[0].match
		const exact = fitting.filter(({ words: candidate }) => candidate.length === words.length &&
			candidate.every((word, index) => word === words[index]))

		return new Set(exact.map(({ match }) => match.id)).size === 1 ? exact[0].match : null
	}
	const threadUser = element => {
		const time = element.querySelector(':scope > span.tabular-nums')
		const name = element.querySelector('span.font-bold:has(+ span.font-bold)')

		if (!time || !name) return null
		ensureThreadIndex()
		const username = name.textContent.trim().normalize('NFC')
		const words = wordsOf(name.nextElementSibling?.nextElementSibling?.textContent)

		if (time.classList.contains('invisible')) return pick(threadParents.get(username), words)
		return pick(threadMessages.get(`${time.textContent.trim()}\n${username}`), words)
	}

	window.fetch = async function (...args) {
		const response = await originalFetch.apply(this, args)
		const url = new URL(args[0]?.url ?? args[0], location.href)

		if (url.origin !== 'https://bestlogs.lurkology.com' || url.searchParams.get('jsonBasic') !== '1') {
			return response
		}

		const originalJSON = response.json

		response.json = async function (...jsonArgs) {
			const data = await originalJSON.apply(this, jsonArgs)

			if (Array.isArray(data?.messages)) {
				rememberUsers(data.messages)
				document.dispatchEvent(new Event('chatter-labels:lurkology-users'))
			}
			return data
		}
		return response
	}

	document.addEventListener('chatter-labels:resolve-lurkology-user', event => {
		const element = event.target

		if (!(element instanceof Element)) return
		const permalink = element.querySelector('a[title="Permalink"]')
		const user = permalink ? users.get(new URL(permalink.href).hash.slice(1)) : threadUser(element)

		delete element.dataset.userId
		delete element.dataset.username
		if (!user) return
		element.dataset.userId = user.id
		element.dataset.username = user.username
	})
})()
