export async function injectPageBridge(site, runtimeId = chrome.runtime.id) {
	if (typeof chrome.runtime?.sendMessage !== 'function') return () => {}
	const response = await chrome.runtime.sendMessage({ type: 'inject-page-bridge', site })

	if (!response?.ok) {
		throw new Error(response?.error ?? `Could not initialize ${site} page bridge.`)
	}
	return () => {
		document.dispatchEvent(new Event(`chatter-labels:teardown:${runtimeId}`))
	}
}
