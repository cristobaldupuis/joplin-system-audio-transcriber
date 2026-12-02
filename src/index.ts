import joplin from 'api';
import { MenuItemLocation, ToastType } from 'api/types';
import * as path from 'path';
import { createPanel, isPanelVisible, renderPanel, showPanel } from './panel';
import { Recording, removeRecording } from './recorder';
import { getConfig, registerSettings } from './settings';
import { assertWhisperConfigured, transcribe } from './whisper';

const HELPER_RELATIVE_PATH = path.join('bin', 'sat-helper');

let recording: Recording | null = null;
let busy = false; // true while starting or transcribing

async function toggleRecording(): Promise<void> {
	if (busy) return;
	if (recording) await stopAndTranscribe();
	else await startRecording();
}

async function startRecording(): Promise<void> {
	if (process.platform !== 'darwin') {
		await joplin.views.dialogs.showMessageBox('System Audio Transcriber currently supports macOS 13+ only.');
		return;
	}

	busy = true;
	await showPanel(true);
	await renderPanel({ kind: 'starting' });
	try {
		const config = await getConfig();
		// Fail fast before recording a long meeting we can't transcribe.
		await assertWhisperConfigured({ cliPath: config.whisperCliPath, modelPath: config.whisperModelPath, language: config.language });

		const helperPath = config.helperPathOverride || path.join(await joplin.plugins.installationDir(), HELPER_RELATIVE_PATH);
		recording = await Recording.start({ helperPath, captureMic: config.captureMic });
		await renderPanel({ kind: 'recording', startedAt: recording.startedAt });
	} catch (error) {
		recording = null;
		await renderPanel({ kind: 'error', message: errorMessage(error) });
	} finally {
		busy = false;
	}
}

async function stopAndTranscribe(): Promise<void> {
	const rec = recording;
	if (!rec) return;
	recording = null;
	busy = true;
	await renderPanel({ kind: 'transcribing' });

	let wavPath: string | null = null;
	const config = await getConfig();
	try {
		wavPath = await rec.stop();
		console.info(`[System Audio Transcriber] Recorded ${wavPath}`);

		const text = await transcribe(wavPath, {
			cliPath: config.whisperCliPath,
			modelPath: config.whisperModelPath,
			language: config.language,
		});

		if (!text) {
			await renderPanel({ kind: 'idle', message: 'No speech detected.' });
			return;
		}

		const where = await insertTranscript(text);
		await renderPanel({ kind: 'idle', message: where });
		await joplin.views.dialogs.showToast({ message: where, type: ToastType.Success, duration: 4000 });
	} catch (error) {
		await renderPanel({ kind: 'error', message: errorMessage(error) });
	} finally {
		busy = false;
		if (wavPath && !config.keepAudio) await removeRecording(wavPath).catch(() => {});
	}
}

/** Inserts at the cursor of the open note; falls back to a new note so text is never lost. */
async function insertTranscript(text: string): Promise<string> {
	const note = await joplin.workspace.selectedNote();
	if (note) {
		await joplin.commands.execute('insertText', `${text}\n`);
		return 'Transcript inserted at the cursor.';
	}
	const title = `Transcript ${new Date().toLocaleString()}`;
	await joplin.data.post(['notes'], null, { title, body: text });
	return `No note was open, so the transcript was saved as "${title}".`;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

joplin.plugins.register({
	onStart: async function() {
		await registerSettings();
		await createPanel(toggleRecording);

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
