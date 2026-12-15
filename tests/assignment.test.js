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

test('normalizes, formats, and serializes faded and removal state', () => {
	const label = { id: 'offensive' }
	const activeDefault = new Assignment({
		user: new User({ id: '1', login: 'one' }),
		label,
		assignedAt: '2026-12-05T18:17:00.000Z',
		comment: 'Rude'
	})

	assert.equal(activeDefault.faded, false)
	assert.equal(activeDefault.removed, false)
	assert.equal(activeDefault.removedAt, null)
	assert.equal(activeDefault.removedComment, '')
	assert.equal(activeDefault.removedChannel, null)
	assert.equal(activeDefault.formattedRemovedAt, '')
	assert.equal(activeDefault.formattedRemovedChannel, '')
	assert.equal('faded' in activeDefault.toJSON(), false)
	assert.equal('removedAt' in activeDefault.toJSON(), false)
	assert.equal('removedComment' in activeDefault.toJSON(), false)
	assert.equal('removedChannel' in activeDefault.toJSON(), false)

	// Dangling removal fields without removedAt are cleared automatically
	const activeWithDangling = new Assignment({
		user: new User({ id: '1', login: 'one' }),
		label,
		assignedAt: '2026-12-05T18:17:00.000Z',
		faded: 1,
		removedAt: '   ',
		removedComment: 'Should not stay',
		removedChannel: { id: '99', login: 'forsen' }
	})

	assert.equal(activeWithDangling.faded, true)
	assert.equal(activeWithDangling.removed, false)
	assert.equal(activeWithDangling.removedAt, null)
	assert.equal(activeWithDangling.removedComment, '')
	assert.equal(activeWithDangling.removedChannel, null)
	assert.equal(activeWithDangling.toJSON().faded, true)

	const removed = new Assignment({
		user: new User({ id: '2', login: 'two' }),
		label,
		assignedAt: '2026-12-05T18:17:00.000Z',
		comment: 'Rude\nin chat',
		channel: { id: 10, login: 'Melharucos' },
		faded: true,
		removedAt: '2026-12-13T10:15:00.000Z',
		removedComment: 'Apologized\r\nlater',
		removedChannel: { id: 20, login: 'Forsen' }
	})

	assert.equal(removed.removed, true)
	assert.equal(removed.faded, true)
	assert.equal(removed.removedComment, 'Apologized later')
	assert.deepEqual(removed.removedChannel, { id: '20', login: 'forsen' })
	assert.equal(removed.formattedRemovedChannel, 'forsen')
	assert.ok(removed.formattedRemovedAt.length > 0)

	const restored = Assignment.fromJSON(removed.toJSON(), label)

	assert.equal(restored.removed, true)
	assert.equal(restored.faded, true)
	assert.equal(restored.removedAt, '2026-12-13T10:15:00.000Z')
	assert.equal(restored.removedComment, 'Apologized later')
	assert.deepEqual(restored.removedChannel, { id: '20', login: 'forsen' })
	assert.equal(restored.comment, 'Rude in chat')
})
