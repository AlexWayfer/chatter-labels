import { User } from './user.js'

function normalizeChannel(channel) {
	if (!channel || typeof channel !== 'object') return null

	const id = channel.id != null && String(channel.id).trim() ? String(channel.id).trim() : null
	const login = typeof channel.login === 'string' && channel.login.trim()
		? channel.login.trim().toLowerCase()
		: null

	return id || login ? { id, login } : null
}

export class Assignment {
	constructor({ user, label, assignedAt, comment = '', channel = null }) {
		this.user = user
		this.label = label
		this.assignedAt = assignedAt
		this.comment = comment.replace(/\r\n|[\r\n]/g, ' ')
		this.channel = normalizeChannel(channel)
	}

	static fromJSON({ userId, username, login, assignedAt, comment, channel }, label) {
		return new this({
			user: new User({ id: userId, username, login }),
			label,
			assignedAt,
			comment,
			channel
		})
	}

	get formattedAssignedAt() {
		return new Intl.DateTimeFormat(navigator.language, {
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		}).format(new Date(this.assignedAt))
	}

	get formattedChannel() {
		return this.channel?.login ?? this.channel?.id ?? ''
	}

	toJSON() {
		const json = {
			userId: this.user.id,
			username: this.user.username,
			login: this.user.login,
			labelId: this.label.id,
			assignedAt: this.assignedAt,
			comment: this.comment
		}

		if (this.channel) {
			json.channel = {
				...this.channel.id ? { id: this.channel.id } : {},
				...this.channel.login ? { login: this.channel.login } : {}
			}
		}

		return json
	}
}
