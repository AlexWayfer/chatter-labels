import { BaseStorage } from './base.js'
import { ChromeSync } from './providers/chrome-sync.js'
import {
	DEFAULT_BADGE_LIMIT,
	DEFAULT_BADGE_ORDER,
	badgeLimitFromStored,
	badgeOrderFromStored
} from '../models/badge-collapse.js'

export class OptionsStorage extends BaseStorage {
	static NAME = 'options-storage'

	_parsers = {
		badgeLimit: badgeLimitFromStored,
		badgeOrder: badgeOrderFromStored
	}

	constructor() {
		super()
		this._provider = new ChromeSync()
	}

	async _load(options) {
		return super._load({
			storage: {},
			theme: 'system',
			badgeLimit: DEFAULT_BADGE_LIMIT,
			badgeOrder: DEFAULT_BADGE_ORDER
		}, options)
	}
}
