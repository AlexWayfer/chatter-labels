const response = await fetch(chrome.runtime.getURL('styles/content.css'))
const cssTemplate = await response.text()

export function mountContentStyles(runtimeId = chrome.runtime.id) {
	const style = document.createElement('style')
	const attribute = `[data-chatter-labels-ext=${JSON.stringify(String(runtimeId))}]`

	for (const existing of document.head.querySelectorAll('style')) {
		if (existing.dataset.chatterLabelsExt === runtimeId) existing.remove()
	}
	style.dataset.chatterLabelsExt = runtimeId
	style.textContent = cssTemplate.replaceAll('[data-chatter-labels-ext]', attribute)
	document.head.append(style)
	return () => style.remove()
}
