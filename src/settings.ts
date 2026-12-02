import joplin from 'api';
import { homedir } from 'os';
import { SettingItemSubType, SettingItemType } from 'api/types';

export const SECTION = 'systemAudioTranscriber';

export interface Config {
	whisperCliPath: string;
	whisperModelPath: string;
	language: string;
	captureMic: boolean;
	keepAudio: boolean;
	helperPathOverride: string;
}

export async function registerSettings(): Promise<void> {
	await joplin.settings.registerSection(SECTION, {
		label: 'System Audio Transcriber',
		iconName: 'fas fa-microphone-alt',
		description: 'Records system audio + microphone (macOS 13+) and transcribes it locally with whisper.cpp.',
	});

	await joplin.settings.registerSettings({
		whisperCliPath: {
			section: SECTION,
			public: true,
			type: SettingItemType.String,
			subType: SettingItemSubType.FilePath,
			value: '/opt/homebrew/bin/whisper-cli',
			label: 'whisper-cli path',
			description: 'Absolute path to the whisper.cpp CLI. Homebrew (`brew install whisper-cpp`) installs it at /opt/homebrew/bin/whisper-cli on Apple Silicon, /usr/local/bin/whisper-cli on Intel.',
		},
		whisperModelPath: {
			section: SECTION,
			public: true,
			type: SettingItemType.String,
			subType: SettingItemSubType.FilePath,
			value: '',
			label: 'Whisper model path',
			description: 'Absolute path to a ggml model file, e.g. ~/models/ggml-base.en.bin.',
		},
		language: {
			section: SECTION,
			public: true,
			type: SettingItemType.String,
			value: 'auto',
			label: 'Language',
			description: 'Language code passed to whisper-cli -l (e.g. en, es, fr), or "auto" to detect. English-only models (*.en.bin) ignore this.',
		},
		captureMic: {
			section: SECTION,
			public: true,
			type: SettingItemType.Bool,
			value: true,
			label: 'Also record the microphone',
			description: 'Mix your microphone into the recording. Use headphones to avoid capturing speaker output twice.',
		},
		keepAudio: {
			section: SECTION,
			public: true,
			advanced: true,
			type: SettingItemType.Bool,
			value: false,
			label: 'Keep WAV file after transcription',
			description: 'Leave the recorded WAV in the temp folder (its path is logged to the dev console).',
		},
		helperPathOverride: {
			section: SECTION,
			public: true,
			advanced: true,
			type: SettingItemType.String,
			subType: SettingItemSubType.FilePath,
			value: '',
			label: 'Capture helper path override',
			description: 'Leave empty to use the sat-helper binary bundled with the plugin. Set to a locally built binary for development.',
		},
	});
}

export async function getConfig(): Promise<Config> {
	const v = await joplin.settings.values([
		'whisperCliPath', 'whisperModelPath', 'language', 'captureMic', 'keepAudio', 'helperPathOverride',
	]);
	return {
		whisperCliPath: String(v.whisperCliPath || '').trim(),
		whisperModelPath: expandHome(String(v.whisperModelPath || '').trim()),
		language: String(v.language || 'auto').trim() || 'auto',
		captureMic: v.captureMic !== false,
		keepAudio: v.keepAudio === true,
		helperPathOverride: expandHome(String(v.helperPathOverride || '').trim()),
	};
}

function expandHome(p: string): string {
	if (p.startsWith('~/')) return homedir() + p.slice(1);
	return p;
}
