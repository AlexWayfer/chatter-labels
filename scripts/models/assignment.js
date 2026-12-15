import { User } from './user.js'

function normalizeChannel(channel) {
	if (!channel || typeof channel !== 'object') return null

	const id = channel.id != null && String(channel.id).trim() ? String(channel.id).trim() : null
	const login = typeof channel.login === 'string' && channel.login.trim()
		? channel.login.trim().toLowerCase()
		: null

	return id || login ? { id, login } : null
}

function formatTimestamp(timestamp) {
	return new Intl.DateTimeFormat(navigator.language, {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	}).format(new Date(timestamp))
}

function serializeChannel(channel) {
	return {
		...channel.id ? { id: channel.id } : {},
		...channel.login ? { login: channel.login } : {}
	}
}

export class Assignment {
	constructor({
		user,
		label,
		assignedAt,
		comment = '',
		channel = null,
		faded = false,
		removedAt = null,
		removedComment = '',
		removedChannel = null
	}) {
		const normalizedRemovedAt = typeof removedAt === 'string' && removedAt.trim()
			? removedAt.trim()
			: null

		this.user = user
		this.label = label
		this.assignedAt = assignedAt
		this.comment = String(comment ?? '').replace(/\r\n|[\r\n]/g, ' ')
		this.channel = normalizeChannel(channel)
		this.faded = Boolean(faded)
		this.removedAt = normalizedRemovedAt
		this.removedComment = normalizedRemovedAt
			? String(removedComment ?? '').replace(/\r\n|[\r\n]/g, ' ')
			: ''
		this.removedChannel = normalizedRemovedAt
			? normalizeChannel(removedChannel)
			: null
	}

	static fromJSON({
		userId,
		username,
		login,
		assignedAt,
		comment,
		channel,
		faded,
		removedAt,
		removedComment,
		removedChannel
	}, label) {
		return new this({
			user: new User({ id: userId, username, login }),
			label,
			assignedAt,
			comment,
			channel,
			faded,
			removedAt,
			removedComment,
			removedChannel
		})
	}

	get removed() {
		return Boolean(this.removedAt)
	}

	get formattedAssignedAt() {
		return formatTimestamp(this.assignedAt)
	}

	get formattedChannel() {
		return this.channel?.login ?? this.channel?.id ?? ''
	}

	get formattedRemovedAt() {
		return this.removedAt ? formatTimestamp(this.removedAt) : ''
	}

	get formattedRemovedChannel() {
		return this.removedChannel?.login ?? this.removedChannel?.id ?? ''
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

		if (this.channel) json.channel = serializeChannel(this.channel)
		if (this.faded) json.faded = true
		if (this.removedAt) {
			json.removedAt = this.removedAt
			if (this.removedComment) json.removedComment = this.removedComment
			if (this.removedChannel) json.removedChannel = serializeChannel(this.removedChannel)
		}

		return json
	}
}
