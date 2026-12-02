import joplin from 'api';

export type PanelState =
	| { kind: 'idle'; message?: string }
	| { kind: 'starting' }
	| { kind: 'recording'; startedAt: number }
	| { kind: 'transcribing' }
	| { kind: 'error'; message: string };

let handle: string | null = null;

export async function createPanel(onToggle: () => Promise<void>): Promise<void> {
	handle = await joplin.views.panels.create('systemAudioTranscriber.panel');
	await joplin.views.panels.addScript(handle, './webview/panel.css');
	await joplin.views.panels.addScript(handle, './webview/panel.js');
	await joplin.views.panels.onMessage(handle, async (msg: { name?: string }) => {
		if (msg?.name === 'toggle') await onToggle();
	});
	await renderPanel({ kind: 'idle' });
	await joplin.views.panels.show(handle, false);
}

export async function showPanel(show = true): Promise<void> {
	if (handle) await joplin.views.panels.show(handle, show);
}

export async function isPanelVisible(): Promise<boolean> {
	return handle ? joplin.views.panels.visible(handle) : false;
}

export async function renderPanel(state: PanelState): Promise<void> {
	if (!handle) return;
	await joplin.views.panels.setHtml(handle, html(state));
}

function html(state: PanelState): string {
	let status: string;
	let button = '';
	let extra = '';

	switch (state.kind) {
	case 'idle':
		status = 'Idle';
		button = '<button class="sat-btn" data-action="toggle">● Start recording</button>';
		if (state.message) extra = `<p class="sat-note">${escape(state.message)}</p>`;
		break;
	case 'starting':
		status = 'Starting…';
		break;
	case 'recording':
		status = `<span class="sat-dot"></span>Recording <span class="sat-timer" data-started="${state.startedAt}">0:00</span>`;
		button = '<button class="sat-btn sat-stop" data-action="toggle">■ Stop &amp; transcribe</button>';
		break;
	case 'transcribing':
		status = 'Transcribing…';
		break;
	case 'error':
		status = 'Error';
		button = '<button class="sat-btn" data-action="toggle">● Start recording</button>';
		extra = `<pre class="sat-error">${escape(state.message)}</pre>`;
		break;
	}

	return `
		<div class="sat-root sat-${state.kind}">
			<div class="sat-title">System Audio Transcriber</div>
			<div class="sat-status">${status}</div>
			${button}
			${extra}
		</div>`;
}

function escape(s: string): string {
	return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c] as string));
}
