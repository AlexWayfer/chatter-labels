import { logger } from '../logger.js'

export class TwitchAPI {
	static #CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko'

	static async fetchUser(login) {
		const response = await fetch('https://gql.twitch.tv/gql', {
			method: 'POST',
			headers: { 'Client-Id': this.#CLIENT_ID },
			body: JSON.stringify({
				query: 'query($login: String!) { user(login: $login, lookupType: ALL) { id login displayName } }',
				variables: { login }
			})
		})
		const json = await response.json()

		logger.debug('Twitch fetchUser response json = ', json)

		return json.data.user
	}

	static async fetchUserById(id) {
		const response = await fetch('https://gql.twitch.tv/gql', {
			method: 'POST',
			headers: { 'Client-Id': this.#CLIENT_ID },
			body: JSON.stringify({
				query: 'query($id: ID!) { user(id: $id, lookupType: ALL) { id login displayName } }',
				variables: { id }
			})
		})
		const json = await response.json()

		logger.debug('Twitch fetchUserById response json = ', json)

		return json.data?.user ?? null
	}

	static async fetchVideoChannel(id) {
		const response = await fetch('https://gql.twitch.tv/gql', {
			method: 'POST',
			headers: { 'Client-Id': this.#CLIENT_ID },
			body: JSON.stringify({
				query: 'query($id: ID!) { video(id: $id) { owner { id login } } }',
				variables: { id }
			})
		})
		const json = await response.json()

		logger.debug('Twitch fetchVideoChannel response json = ', json)

		return json.data?.video?.owner ?? null
	}

	static async fetchUsers(usernames) {
		if (!usernames.length) return []

		const
			response = await fetch('https://gql.twitch.tv/gql', {
				method: 'POST',
				headers: { 'Client-Id': this.#CLIENT_ID },
				body: JSON.stringify({
					query: 'query($logins: [String!]) { users(logins: $logins) { id login displayName } }',
					variables: { logins: usernames }
				})
			}),
			json = await response.json()

		logger.debug('Twitch fetchUsers response json = ', json)

		return json.data.users
	}
}
