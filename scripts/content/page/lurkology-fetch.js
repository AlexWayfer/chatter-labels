(() => {
	if (window.__chatterLabelsLurkologyFetch) return
	const listeners = new Set()
	const state = {
		messages: null,
		subscribe(listener) {
			listeners.add(listener)
			if (state.messages) listener(state.messages)
			return () => listeners.delete(listener)
		}
	}
	const originalFetch = window.fetch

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
				state.messages = data.messages
				for (const listener of [...listeners]) listener(data.messages)
			}
			return data
		}
		return response
	}
	window.__chatterLabelsLurkologyFetch = state
})()
