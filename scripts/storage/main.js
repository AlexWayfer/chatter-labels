import { BaseStorage } from './base.js'
import { GitHubGist } from './providers/github-gist.js'
import { Label } from '../models/label.js'
import { Assignment } from '../models/assignment.js'
import { logger } from '../logger.js'

export class MainStorage extends BaseStorage {
	static NAME = 'main-storage'

	_parsers = {
		labels: rawLabels => {
			return rawLabels.map(data => new Label(data))
		},
		assignments: rawAssignments => {
			const assignments = []

			for (const { labelId, ...data } of rawAssignments) {
				const label = this._data.labels.find(label => label.id == labelId)

				if (!label) continue

				assignments.push(Assignment.fromJSON(data, label))
			}

			return assignments
		}
	}

	static async create(optionsStorage) {
		const
			storageConfig = await optionsStorage.get('storage'),
			githubGist = storageConfig.githubGist

		// logger.debug('githubGist = ', githubGist)

		const provider = new GitHubGist(githubGist?.token, githubGist?.gistId)
		const storage = await super.create(provider)
		const unsubscribe = optionsStorage.subscribe('storage', updatedConfig => {
			const nextGist = updatedConfig.githubGist
			const changed =
				provider.token !== nextGist?.token ||
				provider.gistId !== nextGist?.gistId

			provider.token = nextGist?.token
			provider.gistId = nextGist?.gistId

			if (changed && storage._loaded) {
				storage.refresh({ broadcast: false, conditional: false }).catch(error => {
					logger.debug('MainStorage reload after settings change failed:', error)
				})
			}
		})

		if (typeof unsubscribe === 'function') storage._addCleanup(unsubscribe)

		return storage
	}

	constructor(provider) {
		super()
		this._provider = provider
	}

	async _load(options) {
		return super._load({
			labels: [],
			assignments: []
		}, options)
	}
}
