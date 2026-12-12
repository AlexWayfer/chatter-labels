import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Assignment } from '../scripts/models/assignment.js'
import { User } from '../scripts/models/user.js'

test('normalizes comment line breaks and supports older data', () => {
	const label = { id: 'friend' }
	const assignment = new Assignment({
		user: new User({ id: 'one', login: 'one' }),
		label,
		assignedAt: '2026-11-03T12:00:00.000Z',
		comment: 'Helpful\r\nchatter\n<not HTML>'
	})

	assert.equal(Assignment.fromJSON(assignment.toJSON(), label).comment, 'Helpful chatter <not HTML>')
	assert.equal(assignment.toJSON().comment, 'Helpful chatter <not HTML>')
	assert.equal(Assignment.fromJSON({ userId: 'one', comment: 'Old\rcomment' }, label).comment, 'Old comment')
	assert.equal(Assignment.fromJSON({ userId: 'one' }, label).comment, '')
})

test('normalizes, formats, and serializes assignment channel', () => {
	const label = { id: 'friend' }
	const assignment = new Assignment({
		user: new User({ id: 'one', login: 'one' }),
		label,
		assignedAt: '2026-12-12T10:00:00.000Z',
		channel: { id: 123, login: 'Forsen' }
	})

	assert.deepEqual(assignment.channel, { id: '123', login: 'forsen' })
	assert.equal(assignment.formattedChannel, 'forsen')
	assert.deepEqual(assignment.toJSON().channel, { id: '123', login: 'forsen' })

	const restored = Assignment.fromJSON(assignment.toJSON(), label)

	assert.deepEqual(restored.channel, { id: '123', login: 'forsen' })
	assert.equal(restored.formattedChannel, 'forsen')

	const idOnly = new Assignment({
		user: new User({ id: 'two', login: 'two' }),
		label,
		assignedAt: '2026-12-12T10:00:00.000Z',
		channel: { id: '456' }
	})

	assert.equal(idOnly.formattedChannel, '456')

	const withoutChannel = Assignment.fromJSON({ userId: 'three' }, label)

	assert.equal(withoutChannel.channel, null)
	assert.equal(withoutChannel.formattedChannel, '')
	assert.equal('channel' in withoutChannel.toJSON(), false)
})
