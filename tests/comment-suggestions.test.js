import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCommentSuggestions } from '../scripts/models/comment-suggestions.js'

const makeAssignment = (labelId, comment, assignedAt = '2026-12-01T00:00:00Z') => ({
	label: { id: labelId },
	assignedAt,
	comment
})

test('groups case-insensitively under the most frequent spelling and sorts by frequency, recency, alphabet', () => {
	const assignments = [
		makeAssignment('friend', 'Good streamer', '2026-12-01T10:00:00Z'),
		makeAssignment('friend', 'good streamer', '2026-12-02T10:00:00Z'),
		makeAssignment('friend', 'Good streamer', '2026-12-01T12:00:00Z'),
		makeAssignment('friend', 'VIP', '2026-12-05T10:00:00Z'),
		makeAssignment('friend', 'Moderator', '2026-12-03T10:00:00Z'),
		makeAssignment('friend', '  ', '2026-12-06T10:00:00Z'),
		makeAssignment('other', 'Different label', '2026-12-07T10:00:00Z')
	]

	assert.deepEqual(
		getCommentSuggestions(assignments, 'friend'),
		['Good streamer', 'VIP', 'Moderator']
	)
})

test('picks the latest spelling when case variants tie in frequency', () => {
	const assignments = [
		makeAssignment('friend', 'bot', '2026-12-01T10:00:00Z'),
		makeAssignment('friend', 'Bot', '2026-12-03T10:00:00Z')
	]

	assert.deepEqual(getCommentSuggestions(assignments, 'friend'), ['Bot'])
})

test('filters by substring and hides when the only match equals the trimmed query', () => {
	const assignments = [
		makeAssignment('friend', 'Bot spam', '2026-12-02T10:00:00Z'),
		makeAssignment('friend', 'Bot', '2026-12-01T10:00:00Z'),
		makeAssignment('friend', 'Friend', '2026-12-03T10:00:00Z')
	]

	assert.deepEqual(getCommentSuggestions(assignments, 'friend', 'bot'), ['Bot spam', 'Bot'])
	assert.deepEqual(getCommentSuggestions(assignments, 'friend', 'spam'), ['Bot spam'])
	assert.deepEqual(getCommentSuggestions(assignments, 'friend', '  Bot spam  '), [])
})
