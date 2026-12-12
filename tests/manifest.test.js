import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const IMPORT_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g

function matchesPattern(filePath, pattern) {
	if (pattern.endsWith('/**')) {
		const prefix = pattern.slice(0, -2)

		return filePath.startsWith(prefix)
	}
	return filePath === pattern
}

async function collectImports(entryRelative, visited = new Set()) {
	if (visited.has(entryRelative)) return visited
	visited.add(entryRelative)

	const absolute = path.join(ROOT, entryRelative)
	const source = await readFile(absolute, 'utf8')
	const dir = path.posix.dirname(entryRelative)

	for (const match of source.matchAll(IMPORT_RE)) {
		const target = path.posix.normalize(path.posix.join(dir, match[1]))

		await collectImports(target, visited)
	}

	return visited
}

test('all content script module imports are listed in web_accessible_resources', async () => {
	const manifest = JSON.parse(await readFile(path.join(ROOT, 'manifest.json'), 'utf8'))
	const resources = manifest.web_accessible_resources.flatMap(entry => entry.resources)
	const entries = [
		'scripts/content/twitch-injector.js',
		'scripts/content/lurkology-injector.js'
	]
	const imported = new Set()

	for (const entry of entries) {
		await collectImports(entry, imported)
	}

	const missing = [...imported].filter(file => !resources.some(pattern => matchesPattern(file, pattern)))

	assert.deepEqual(missing, [], `Missing in web_accessible_resources: ${missing.join(', ')}`)
})
