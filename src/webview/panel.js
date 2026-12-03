/* global webviewApi */
// Loaded once into the panel iframe. setHtml() swaps the body content, so we use
// event delegation and re-query the timer element on every tick.
document.addEventListener('click', (event) => {
	const target = event.target.closest('[data-action]');
	if (!target) return;
	document.querySelectorAll('[data-action]').forEach(b => { b.disabled = true; });
	webviewApi.postMessage({ name: target.dataset.action });
});

setInterval(() => {
	const el = document.querySelector('.sat-timer[data-started]');
	if (!el) return;
	const secs = Math.max(0, Math.floor((Date.now() - Number(el.dataset.started)) / 1000));
	const h = Math.floor(secs / 3600);
	const m = Math.floor((secs % 3600) / 60);
	const s = String(secs % 60).padStart(2, '0');
	el.textContent = h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}, 500);
