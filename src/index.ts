import joplin from 'api';
import { MenuItemLocation, ToastType } from 'api/types';
import { promises as fs } from 'fs';
import * as path from 'path';
import { ensureModel } from './models';
import { createPanel, isPanelVisible, PanelAction, PanelState, renderPanel, showPanel } from './panel';
import { Recording, removeRecording } from './recorder';
import { Config, getConfig, registerSettings } from './settings';
import { transcribe } from './whisper';

const LOG = '[System Audio Transcriber]';

interface Session {
	rec: Recording;
	noteId: string | null; // note that was open when recording started
	whisperCli: string;
	modelPath: Promise<string>; // may still be downloading
	language: string;
	keepAudio: boolean;
}

/** A recording whose transcription failed; kept so the user can retry. */
interface Pending {
	wavPath: string;
	noteId: string | null;
}

let session: Session | null = null;
let pending: Pending | null = null;
let busy = false; // true while starting or transcribing
let downloadFraction: number | null = null; // non-null while a model download is running
let panelState: PanelState = { kind: 'idle' };

async function setPanel(state: PanelState): Promise<void> {
	panelState = state;
	await renderPanel(state);
}

/** Re-renders the current state with the latest download progress. */
function onDownloadProgress(fraction: number | null): void {
	downloadFraction = fraction;
	if (panelState.kind === 'recording' || panelState.kind === 'transcribing') {
		void setPanel({ ...panelState, download: fraction });
	}
}

async function exists(p: string): Promise<boolean> {
	return fs.access(p).then(() => true, () => false);
}

async function bundledPath(name: string): Promise<string> {
	return path.join(await joplin.plugins.installationDir(), 'bin', name);
}

async function resolveWhisperCli(config: Config): Promise<string> {
	if (config.whisperCliOverride) {
		if (await exists(config.whisperCliOverride)) return config.whisperCliOverride;
		throw new Error(`Custom whisper-cli not found at ${config.whisperCliOverride}. Clear the setting to use the bundled one.`);
	}
	// Bundled binary first; Homebrew locations cover development builds without it.
	const candidates = [await bundledPath('whisper-cli'), '/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli'];
	for (const candidate of candidates) {
		if (await exists(candidate)) return candidate;
	}
	throw new Error('whisper-cli is missing from this plugin build. Reinstall the plugin, or set "Custom whisper-cli" in the advanced settings.');
}

/**
 * Returns a promise for the model path; it may still be downloading. A
 * missing custom model rejects immediately, so callers can fail fast.
 */
function startModelJob(config: Config): Promise<string> {
	const job = (async () => {
		if (config.customModelPath) {
			if (!(await exists(config.customModelPath))) throw new Error(`Custom model file not found at ${config.customModelPath}.`);
			return config.customModelPath;
		}
		const modelsDir = path.join(await joplin.plugins.dataDir(), 'models');
		return ensureModel(modelsDir, config.model, onDownloadProgress);
	})();
	job.then(() => onDownloadProgress(null), () => onDownloadProgress(null));
	return job;
}

async function toggleRecording(): Promise<void> {
	if (busy) return;
	if (session) await stopAndTranscribe();
	else await startRecording();
}

async function startRecording(): Promise<void> {
	if (process.platform !== 'darwin') {
		await joplin.views.dialogs.showMessageBox('System Audio Transcriber currently supports macOS 13+ only.');
		return;
	}

	busy = true;
	await showPanel(true);
	await setPanel({ kind: 'starting' });
	try {
		const config = await getConfig();
		// Fail fast on configuration problems before recording a long meeting.
		const whisperCli = await resolveWhisperCli(config);
		// The model downloads in parallel with the recording if it's missing.
		const modelPath = startModelJob(config);
		modelPath.catch(() => { /* surfaced when transcribing */ });
		if (config.customModelPath) await modelPath; // fail fast on a bad custom path

		const note = await joplin.workspace.selectedNote();
		const helperPath = config.helperPathOverride || await bundledPath('sat-helper');
		const rec = await Recording.start({ helperPath, captureMic: config.captureMic });

		session = { rec, noteId: note?.id ?? null, whisperCli, modelPath, language: config.language, keepAudio: config.keepAudio };
		await setPanel({ kind: 'recording', startedAt: rec.startedAt, download: downloadFraction });
	} catch (error) {
		session = null;
		await setPanel({ kind: 'error', message: errorMessage(error), canRetry: !!pending });
	} finally {
		busy = false;
	}
}

async function stopAndTranscribe(): Promise<void> {
	const s = session;
	if (!s) return;
	session = null;
	busy = true;
	await setPanel({ kind: 'transcribing', download: downloadFraction });

	try {
		const wavPath = await s.rec.stop();
		console.info(`${LOG} Recorded ${wavPath}`);
		await transcribeAndInsert({ wavPath, noteId: s.noteId }, s);
	} catch (error) {
		// Recording itself failed: nothing to retry.
		await setPanel({ kind: 'error', message: errorMessage(error), canRetry: !!pending });
	} finally {
		busy = false;
	}
}

async function retryPending(): Promise<void> {
	if (busy || session || !pending) return;
	busy = true;
	await setPanel({ kind: 'transcribing', download: downloadFraction });
	try {
		const config = await getConfig();
		await transcribeAndInsert(pending, {
			whisperCli: await resolveWhisperCli(config),
			modelPath: startModelJob(config),
			language: config.language,
			keepAudio: config.keepAudio,
		});
	} catch (error) {
		await setPanel({ kind: 'error', message: errorMessage(error), canRetry: !!pending });
	} finally {
		busy = false;
	}
}

async function transcribeAndInsert(
	rec: Pending,
	opts: Pick<Session, 'whisperCli' | 'modelPath' | 'language' | 'keepAudio'>,
): Promise<void> {
	try {
		const modelPath = await opts.modelPath;
		await setPanel({ kind: 'transcribing', progress: 0 });
		const text = await transcribe(rec.wavPath, {
			cliPath: opts.whisperCli,
			modelPath,
			language: opts.language,
			onProgress: progress => { void setPanel({ kind: 'transcribing', progress }); },
		});

		const message = text ? await insertTranscript(text, rec.noteId) : 'No speech detected.';
		pending = null;
		if (!opts.keepAudio) await removeRecording(rec.wavPath).catch(() => {});
		await setPanel({ kind: 'idle', message });
		if (text) await joplin.views.dialogs.showToast({ message, type: ToastType.Success, duration: 4000 });
	} catch (error) {
		// Keep the audio so a long meeting isn't lost to a fixable problem.
		pending = { ...rec, wavPath: await keepForRetry(rec.wavPath) };
		console.warn(`${LOG} Transcription failed; audio kept at ${pending.wavPath}`, error);
		throw new Error(`${errorMessage(error)}\n\nThe recording was kept at ${pending.wavPath}. Fix the problem, then press Retry.`);
	}
}

/**
 * Inserts at the cursor if the note that was open at the start is still open.
 * Otherwise appends to that note, and falls back to a new note so text is never lost.
 */
async function insertTranscript(text: string, noteId: string | null): Promise<string> {
	const current = await joplin.workspace.selectedNote();
	if (noteId && current?.id === noteId) {
		await joplin.commands.execute('insertText', `${text}\n`);
		return 'Transcript inserted at the cursor.';
	}
	if (noteId) {
		try {
			const note = await joplin.data.get(['notes', noteId], { fields: ['id', 'title', 'body'] });
			await joplin.data.put(['notes', noteId], null, { body: `${String(note.body || '').replace(/\s*$/, '')}\n\n${text}\n` });
			return `Transcript appended to "${note.title}".`;
		} catch (error) {
			console.warn(`${LOG} Could not append to note ${noteId}`, error);
		}
	}
	const title = `Transcript ${new Date().toLocaleString()}`;
	await joplin.data.post(['notes'], null, { title, body: text });
	return `No note was open, so the transcript was saved as "${title}".`;
}

/** Moves a recording out of the OS temp folder (which macOS purges) into the plugin's data dir. */
async function keepForRetry(wavPath: string): Promise<string> {
	const recordingsDir = path.join(await joplin.plugins.dataDir(), 'recordings');
	if (wavPath.startsWith(recordingsDir)) return wavPath;
	const destDir = path.join(recordingsDir, new Date().toISOString().replace(/[:.]/g, '-'));
	const dest = path.join(destDir, path.basename(wavPath));
	try {
		await fs.mkdir(destDir, { recursive: true });
		await fs.copyFile(wavPath, dest);
		await removeRecording(wavPath).catch(() => {});
		return dest;
	} catch (error) {
		console.warn(`${LOG} Could not move recording to ${destDir}`, error);
		return wavPath;
	}
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function onPanelAction(action: PanelAction): Promise<void> {
	if (action === 'retry') await retryPending();
	else await toggleRecording();
}

joplin.plugins.register({
	onStart: async function() {
		await registerSettings();
		await createPanel(onPanelAction);

		await joplin.commands.register({
			name: 'systemAudioTranscriber.toggleRecording',
			label: 'Start/Stop Recording',
			iconName: 'fas fa-microphone-alt',
			execute: toggleRecording,
		});

		await joplin.commands.register({
			name: 'systemAudioTranscriber.togglePanel',
			label: 'Show/Hide Transcriber Panel',
			execute: async () => showPanel(!(await isPanelVisible())),
		});

		await joplin.views.menuItems.create('systemAudioTranscriber.toggleRecordingMenu', 'systemAudioTranscriber.toggleRecording', MenuItemLocation.Tools);
		await joplin.views.menuItems.create('systemAudioTranscriber.togglePanelMenu', 'systemAudioTranscriber.togglePanel', MenuItemLocation.Tools);
	},
});
