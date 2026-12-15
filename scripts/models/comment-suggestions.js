/**
 * Builds deduplicated comment suggestions for a single label, grouped case-insensitively
 * under each group's most frequent spelling and ordered by frequency, recency, and alphabet.
 */
export function getCommentSuggestions(assignments, labelId, query = '', { removed = false } = {}) {
	const groups = new Map()
	const normalizedLabelId = String(labelId)

	for (const assignment of assignments) {
		if (String(assignment.label?.id) !== normalizedLabelId) continue

		const rawComment = removed ? assignment.removedComment : assignment.comment
		const comment = (rawComment ?? '').trim()

		if (!comment) continue

		const rawTimestamp = removed ? assignment.removedAt ?? assignment.assignedAt : assignment.assignedAt
		const assignedAt = Date.parse(rawTimestamp) || 0
		const key = comment.toLowerCase()
		let group = groups.get(key)

		if (!group) {
			group = { totalCount: 0, latestAssignedAt: assignedAt, variants: new Map() }
			groups.set(key, group)
		}

		group.totalCount += 1
		if (assignedAt > group.latestAssignedAt) group.latestAssignedAt = assignedAt

		const variant = group.variants.get(comment)

		if (variant) {
			variant.count += 1
			if (assignedAt > variant.latestAssignedAt) variant.latestAssignedAt = assignedAt
		} else {
			group.variants.set(comment, { count: 1, latestAssignedAt: assignedAt })
		}
	}

	const normalizedQuery = query.trim().toLowerCase()
	const candidates = []

	for (const group of groups.values()) {
		const text = pickCanonicalSpelling(group.variants)

		if (normalizedQuery && !text.toLowerCase().includes(normalizedQuery)) continue

		candidates.push({
			text,
			totalCount: group.totalCount,
			latestAssignedAt: group.latestAssignedAt
		})
	}

	candidates.sort((a, b) => {
		if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount
		if (b.latestAssignedAt !== a.latestAssignedAt) return b.latestAssignedAt - a.latestAssignedAt
		return a.text.localeCompare(b.text, undefined, { sensitivity: 'base' })
	})

	const suggestions = candidates.map(candidate => candidate.text)

	if (suggestions.length === 1 && suggestions[0] === query.trim()) return []

	return suggestions
}

function pickCanonicalSpelling(variants) {
	let bestText = ''
	let bestStats = null

	for (const [text, stats] of variants) {
		if (!bestStats || isPreferredVariant(text, stats, bestText, bestStats)) {
			bestText = text
			bestStats = stats
		}
	}

	return bestText
}

function isPreferredVariant(text, stats, bestText, bestStats) {
	if (stats.count !== bestStats.count) return stats.count > bestStats.count
	if (stats.latestAssignedAt !== bestStats.latestAssignedAt) {
		return stats.latestAssignedAt > bestStats.latestAssignedAt
	}
	return text.localeCompare(bestText) < 0
}
