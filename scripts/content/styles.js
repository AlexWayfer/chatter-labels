const response = await fetch(chrome.runtime.getURL('styles/content.css'))
const cssTemplate = await response.text()

export function mountContentStyles(runtimeId = chrome.runtime.id) {
	const style = document.createElement('style')
	const safeId = String(runtimeId).replace(/[^a-zA-Z0-9_-]/gu, '_')
	const attribute = `[data-chatter-labels-ext=${JSON.stringify(String(runtimeId))}]`
	const hiddenAttribute = `[data-chatter-labels-hidden-${safeId}]`
	const expandingAttribute = `[data-chatter-labels-expanding-${safeId}]`

	for (const existing of document.head.querySelectorAll('style')) {
		if (existing.dataset.chatterLabelsExt === runtimeId) existing.remove()
	}
	style.dataset.chatterLabelsExt = runtimeId
	style.textContent = cssTemplate
		.replaceAll('[data-chatter-labels-ext]', attribute)
		.replaceAll('[data-chatter-labels-hidden]', hiddenAttribute)
		.replaceAll('[data-chatter-labels-expanding]', expandingAttribute)
	document.head.append(style)
	return () => style.remove()
}
