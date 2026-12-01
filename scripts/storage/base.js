import { logger } from '../logger.js'

export class BaseStorage {
	// static NAME // Must be defined
	static REFRESH_INTERVAL = 60000
	static FOCUS_REFRESH_COOLDOWN = 5000

	static get _updatedAtKey() {
		return `${this.NAME}:updatedAt`
	}

	_provider
	_data = {}
	_loaded = false
	_subscriptions
	_ownUpdatedAt
	#queue = Promise.resolve()
	#loadPromise = null
	#lastCheckedAt = null
	#refreshTimer = null
	#autoRefreshing = false
	#destroyed = false
	#onStorageChanged = null
	#onVisibilityChange = null
	#onWindowFocus = null
	#cleanups = []

	static async create(...args) {
		return new this(...args)
	}

	constructor() {
		this._subscriptions = new Map()

		this._listenUpdatedAt()
	}

	_addCleanup(cleanup) {
		this.#cleanups.push(cleanup)
	}

	async get(key) {
		logger.debug(`${this.constructor.name} get '${key}'`)
		if (!this._loaded) await this.#ensureLoaded()

		return this._data[key]
	}

	async #ensureLoaded() {
		this.#loadPromise ??= this._load().finally(() => {
			this.#loadPromise = null
		})

		return this.#loadPromise
	}

	set(key, value) {
		return this.#enqueue(() => this.#set(key, value))
	}

	update(key, updater) {
		return this.#enqueue(async () => {
			if (this.#loadPromise) await this.#loadPromise

			const changedKeys = await this._load({ conditional: this._loaded })

			for (const changedKey of changedKeys) {
				if (changedKey !== key) this.notify(changedKey, this._data[changedKey])
			}

			const nextValue = await updater(this._data[key], this._data)

			if (nextValue === undefined) {
				if (changedKeys.includes(key)) this.notify(key, this._data[key])
				return this._data[key]
			}

			await this.#set(key, nextValue)
			return this._data[key]
		})
	}

	refresh({ broadcast = true, conditional = this._loaded } = {}) {
		return this.#enqueue(async () => {
			if (this.#loadPromise) await this.#loadPromise

			const changedKeys = await this._load({ conditional })

			logger.debug(`${this.constructor.name} changedKeys = `, changedKeys)

			for (const key of changedKeys) {
				this.notify(key, this._data[key])
			}

			if (broadcast && changedKeys.length > 0) {
				await this.#broadcastUpdatedAt()
			}

			return changedKeys
		})
	}

	startAutoRefresh() {
		if (this.#autoRefreshing || this.#destroyed) return

		this.#autoRefreshing = true
		this.#onVisibilityChange = () => {
			if (document.visibilityState === 'hidden') {
				this.#clearRefreshTimer()
				return
			}

			this.#checkOnForeground()
		}
		this.#onWindowFocus = () => {
			if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return

			this.#checkOnForeground()
		}

		if (typeof document !== 'undefined') {
			document.addEventListener('visibilitychange', this.#onVisibilityChange)
		}
		if (typeof window !== 'undefined') {
			window.addEventListener('focus', this.#onWindowFocus)
		}

		this.#scheduleNextRefresh()
	}

	destroy() {
		if (this.#destroyed) return

		this.#destroyed = true
		this.#autoRefreshing = false
		this.#clearRefreshTimer()

		if (this.#onVisibilityChange && typeof document !== 'undefined') {
			document.removeEventListener('visibilitychange', this.#onVisibilityChange)
		}
		if (this.#onWindowFocus && typeof window !== 'undefined') {
			window.removeEventListener('focus', this.#onWindowFocus)
		}
		if (this.#onStorageChanged) {
			chrome.storage?.onChanged?.removeListener?.(this.#onStorageChanged)
		}
		for (const cleanup of this.#cleanups) cleanup()
		this.#cleanups = []
		this._subscriptions.clear()
	}

	#checkOnForeground() {
		if (!this.#autoRefreshing || this.#destroyed) return

		const elapsed = this.#lastCheckedAt === null ? Infinity : Date.now() - this.#lastCheckedAt

		if (elapsed >= this.constructor.FOCUS_REFRESH_COOLDOWN) {
			this.#runAutoRefresh()
			return
		}

		this.#scheduleNextRefresh()
	}

	#scheduleNextRefresh() {
		this.#clearRefreshTimer()
		if (!this.#autoRefreshing || this.#destroyed) return
		if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return

		const elapsed = this.#lastCheckedAt === null ? 0 : Date.now() - this.#lastCheckedAt
		const delay = Math.max(0, this.constructor.REFRESH_INTERVAL - elapsed)

		this.#refreshTimer = setTimeout(() => {
			this.#refreshTimer = null
			this.#runAutoRefresh()
		}, delay)
	}

	async #runAutoRefresh() {
		this.#clearRefreshTimer()
		if (!this.#autoRefreshing || this.#destroyed) return

		try {
			await this.refresh()
		} catch (error) {
			logger.debug(`${this.constructor.name} background refresh failed:`, error)
		} finally {
			this.#scheduleNextRefresh()
		}
	}

	#clearRefreshTimer() {
		clearTimeout(this.#refreshTimer)
		this.#refreshTimer = null
	}

	#enqueue(logic) {
		const operation = this.#queue.then(logic)

		this.#queue = operation.catch(() => {})
		return operation
	}

	async #set(key, value) {
		const serializedValue = Array.isArray(value) ? value.map(element => element.toJSON()) : value

		await this._provider.set(key, serializedValue)

		this._apply(key, serializedValue)
		this.notify(key, this._data[key])

		await this.#broadcastUpdatedAt()

		logger.debug(`${this.constructor.name} data[${key}] saved.`)
	}

	async #broadcastUpdatedAt() {
		this._ownUpdatedAt = Date.now()
		await chrome.storage?.local?.set?.({ [this.constructor._updatedAtKey]: this._ownUpdatedAt })
	}

	subscribe(key, callback) {
		let callbacks = this._subscriptions.get(key)

		if (!callbacks) {
			callbacks = new Set()
			this._subscriptions.set(key, callbacks)
		}

		callbacks.add(callback)

		return () => callbacks.delete(callback)
	}

	notify(key, value) {
		const callbacks = this._subscriptions.get(key)

		if (!callbacks) return

		for (const callback of callbacks) {
			callback(value)
		}
	}

	_listenUpdatedAt() {
		this.#onStorageChanged = async (changes, areaName) => {
			if (areaName != 'local') return

			const change = changes[this.constructor._updatedAtKey]

			if (!change || change.newValue == null) return
			if (change.newValue === this._ownUpdatedAt) return

			logger.debug(`${this.constructor.name} pulling after updatedAt change.`)

			try {
				await this.refresh({ broadcast: false, conditional: false })
			} catch (error) {
				logger.debug(`${this.constructor.name} failed to pull after updatedAt change:`, error)
			}
		}

		chrome.storage.onChanged.addListener(this.#onStorageChanged)
	}

	async _load(defaults, { conditional = false } = {}) {
		const keys = Object.keys(defaults)
		let rawData

		try {
			rawData = await this._provider.get(keys, conditional ? { conditional: true } : undefined)
		} finally {
			this.#lastCheckedAt = Date.now()
		}

		if (rawData === null) return []

		const changedKeys = []

		for (const key of keys) {
			if (this._apply(key, rawData[key] ?? defaults[key])) changedKeys.push(key)
		}

		this._loaded = true

		logger.debug(`${this.constructor.name} data loaded.`)

		return changedKeys
	}

	_apply(key, serializedValue) {
		const value = this._parsers[key] ? this._parsers[key](serializedValue) : serializedValue

		if (JSON.stringify(this._data[key]) === JSON.stringify(value)) return false

		this._data[key] = value
		return true
	}
}
