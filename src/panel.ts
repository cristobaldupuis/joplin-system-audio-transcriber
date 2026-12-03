import joplin from 'api';

export type PanelState =
	| { kind: 'idle'; message?: string }
	| { kind: 'starting' }
	| { kind: 'recording'; startedAt: number; download?: number | null }
	| { kind: 'transcribing'; download?: number | null; progress?: number | null }
	| { kind: 'error'; message: string; canRetry?: boolean };

export type PanelAction = 'toggle' | 'retry';

let handle: string | null = null;

export async function createPanel(onAction: (action: PanelAction) => Promise<void>): Promise<void> {
	handle = await joplin.views.panels.create('systemAudioTranscriber.panel');
	await joplin.views.panels.addScript(handle, './webview/panel.css');
	await joplin.views.panels.addScript(handle, './webview/panel.js');
	await joplin.views.panels.onMessage(handle, async (msg: { name?: string }) => {
		if (msg?.name === 'toggle' || msg?.name === 'retry') await onAction(msg.name);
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

const startButton = '<button class="sat-btn" data-action="toggle">● Start recording</button>';
const pct = (f: number) => `${Math.round(f * 100)}%`;

function html(state: PanelState): string {
	let status: string;
	let button = '';
	let extra = '';

	switch (state.kind) {
	case 'idle':
		status = 'Idle';
		button = startButton;
		if (state.message) extra = `<p class="sat-note">${escape(state.message)}</p>`;
		break;
	case 'starting':
		status = 'Starting…';
		break;
	case 'recording':
		status = `<span class="sat-dot"></span>Recording <span class="sat-timer" data-started="${state.startedAt}">0:00</span>`;
		button = '<button class="sat-btn sat-stop" data-action="toggle">■ Stop &amp; transcribe</button>';
		if (typeof state.download === 'number') extra = `<p class="sat-note">Downloading Whisper model in the background… ${pct(state.download)}</p>`;
		break;
	case 'transcribing':
		if (typeof state.download === 'number') status = `Downloading Whisper model… ${pct(state.download)}`;
		else if (typeof state.progress === 'number') status = `Transcribing… ${pct(state.progress)}`;
		else status = 'Transcribing…';
		break;
	case 'error':
		status = 'Error';
		button = state.canRetry
			? '<button class="sat-btn" data-action="retry">↻ Retry transcription</button> ' + startButton
			: startButton;
		extra = `<pre class="sat-error">${escape(state.message)}</pre>`;
		break;
	}

	return `
		<div class="sat-root sat-${state.kind}">
			<div class="sat-title">System Audio Transcriber</div>
			<div class="sat-status">${status}</div>
			<div class="sat-buttons">${button}</div>
			${extra}
		</div>`;
}

function escape(s: string): string {
	return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c] as string));
}
