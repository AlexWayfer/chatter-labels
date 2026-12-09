import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GitHubGist } from '../scripts/storage/providers/github-gist.js'

test('creates a gist only when no ID is provided', async t => {
	t.mock.method(globalThis, 'fetch', async (_url, options) => {
		assert.equal(options.method, 'POST')
		return Response.json({ id: 'created' })
	})
	assert.equal(await new GitHubGist('token').ensureGistAccess(), 'created')
})

test('reuses an accessible gist', async t => {
	const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
		assert.equal(url, `${GitHubGist.API_BASE}/existing`)
		assert.equal(options.method, 'GET')
		return Response.json({ id: 'existing' })
	})
	assert.equal(await new GitHubGist('token', 'existing').ensureGistAccess(), 'existing')
	assert.equal(fetch.mock.callCount(), 1)
})

for (const status of [401, 403, 404, 500]) {
	test(`reports ${status} without creating a replacement gist`, async t => {
		const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status }))
		const provider = new GitHubGist('token', 'existing')

		await assert.rejects(provider.ensureGistAccess())
		assert.equal(fetch.mock.callCount(), 1)
		assert.equal(provider.gistId, 'existing')
	})
}

test('reports network errors without creating a replacement gist', async t => {
	const fetch = t.mock.method(globalThis, 'fetch', async () => {
		throw new Error('Offline')
	})

	await assert.rejects(new GitHubGist('token', 'existing').ensureGistAccess(), /Offline/)
	assert.equal(fetch.mock.callCount(), 1)
})

test('sends If-None-Match on conditional reads and returns null on 304', async t => {
	const requests = []
	let version = 1

	t.mock.method(globalThis, 'fetch', async (_url, options) => {
		const ifNoneMatch = options.headers['If-None-Match']

		requests.push(ifNoneMatch)
		const etag = `W/"v${version}"`

		if (ifNoneMatch === etag) {
			return new Response(null, { status: 304, headers: { ETag: etag } })
		}

		return new Response(JSON.stringify({
			files: {
				'labels.json': { content: JSON.stringify([{ id: 'friend' }]) },
				'assignments.json': { content: JSON.stringify(version === 1 ? [] : [{ userId: '42', labelId: 'friend' }]) }
			}
		}), { status: 200, headers: { ETag: etag } })
	})
	const provider = new GitHubGist('token', 'existing')

	assert.deepEqual(await provider.get(['labels', 'assignments']), {
		labels: [{ id: 'friend' }],
		assignments: []
	})
	assert.equal(await provider.get(['labels', 'assignments'], { conditional: true }), null)
	version = 2
	assert.deepEqual(await provider.get(['labels', 'assignments'], { conditional: true }), {
		labels: [{ id: 'friend' }],
		assignments: [{ userId: '42', labelId: 'friend' }]
	})
	assert.equal(await provider.get(['labels', 'assignments'], { conditional: true }), null)
	assert.deepEqual(requests, [undefined, 'W/"v1"', 'W/"v1"', 'W/"v2"'])
})

test('clears cached ETag after writes and credential changes', async t => {
	const requests = []

	t.mock.method(globalThis, 'fetch', async (_url, options) => {
		requests.push({ method: options.method, ifNoneMatch: options.headers['If-None-Match'] })
		if (options.method === 'PATCH') return Response.json({ id: 'existing' })
		return new Response(JSON.stringify({
			files: {
				'assignments.json': { content: '[]' }
			}
		}), { status: 200, headers: { ETag: '"etag-1"' } })
	})
	const provider = new GitHubGist('token', 'existing')

	await provider.get(['assignments'])
	await provider.get(['assignments'], { conditional: true })
	await provider.set('assignments', [])
	await provider.get(['assignments'], { conditional: true })
	await provider.get(['assignments'], { conditional: true })
	provider.gistId = 'another'
	await provider.get(['assignments'], { conditional: true })
	provider.token = 'next-token'
	await provider.get(['assignments'], { conditional: true })
	assert.deepEqual(requests, [
		{ method: 'GET', ifNoneMatch: undefined },
		{ method: 'GET', ifNoneMatch: '"etag-1"' },
		{ method: 'PATCH', ifNoneMatch: undefined },
		{ method: 'GET', ifNoneMatch: undefined },
		{ method: 'GET', ifNoneMatch: '"etag-1"' },
		{ method: 'GET', ifNoneMatch: undefined },
		{ method: 'GET', ifNoneMatch: undefined }
	])
})

test('reuses ETag returned by PATCH on subsequent conditional reads', async t => {
	const requests = []

	t.mock.method(globalThis, 'fetch', async (_url, options) => {
		requests.push({ method: options.method, ifNoneMatch: options.headers['If-None-Match'] })
		if (options.method === 'PATCH') {
			return new Response(JSON.stringify({ id: 'existing' }), {
				status: 200,
				headers: {
					'Content-Type': 'application/json',
					'ETag': '"etag-after-patch"'
				}
			})
		}
		if (options.headers['If-None-Match'] === '"etag-after-patch"') {
			return new Response(null, { status: 304, headers: { ETag: '"etag-after-patch"' } })
		}
		return new Response(JSON.stringify({
			files: {
				'assignments.json': { content: '[]' }
			}
		}), { status: 200, headers: { ETag: '"etag-1"' } })
	})
	const provider = new GitHubGist('token', 'existing')

	await provider.get(['assignments'])
	await provider.set('assignments', [])
	assert.equal(await provider.get(['assignments'], { conditional: true }), null)
	assert.deepEqual(requests, [
		{ method: 'GET', ifNoneMatch: undefined },
		{ method: 'PATCH', ifNoneMatch: undefined },
		{ method: 'GET', ifNoneMatch: '"etag-after-patch"' }
	])
})
