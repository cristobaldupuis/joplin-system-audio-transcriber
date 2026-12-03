import joplin from 'api';
import { SettingItemSubType, SettingItemType } from 'api/types';
import { homedir } from 'os';
import { DEFAULT_MODEL, MODELS } from './models';

export const SECTION = 'systemAudioTranscriber';

export interface Config {
	model: string;
	customModelPath: string;
	whisperCliOverride: string;
	language: string;
	captureMic: boolean;
	keepAudio: boolean;
	helperPathOverride: string;
}

export async function registerSettings(): Promise<void> {
	await joplin.settings.registerSection(SECTION, {
		label: 'System Audio Transcriber',
		iconName: 'fas fa-microphone-alt',
		description: 'Records system audio + microphone (macOS 13+) and transcribes it on this computer with whisper.cpp. The Whisper model is downloaded automatically the first time you record.',
	});

	const modelOptions: Record<string, string> = {};
	for (const [key, { label }] of Object.entries(MODELS)) modelOptions[key] = label;

	await joplin.settings.registerSettings({
		model: {
			section: SECTION,
			public: true,
			type: SettingItemType.String,
			isEnum: true,
			options: modelOptions,
			value: DEFAULT_MODEL,
			label: 'Whisper model',
			description: 'Downloaded once from Hugging Face (whisper.cpp project) the first time you record with it. Larger models are more accurate but slower.',
		},
		language: {
			section: SECTION,
			public: true,
			type: SettingItemType.String,
			value: 'auto',
			label: 'Language',
			description: 'Language code (e.g. en, es, fr), or "auto" to detect. English-only models ignore this.',
		},
		captureMic: {
			section: SECTION,
			public: true,
			type: SettingItemType.Bool,
			value: true,
			label: 'Also record the microphone',
			description: 'Mix your microphone into the recording. Use headphones to avoid capturing speaker output twice.',
		},
		whisperModelPath: {
			section: SECTION,
			public: true,
			advanced: true,
			type: SettingItemType.String,
			subType: SettingItemSubType.FilePath,
			value: '',
			label: 'Custom model file',
			description: 'Optional. Path to your own ggml model file; overrides "Whisper model".',
		},
		whisperCliPath: {
			section: SECTION,
			public: true,
			advanced: true,
			type: SettingItemType.String,
			subType: SettingItemSubType.FilePath,
			value: '',
			label: 'Custom whisper-cli',
			description: 'Optional. Leave empty to use the whisper-cli bundled with the plugin.',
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
			label: 'Custom capture helper',
			description: 'Optional. Leave empty to use the sat-helper bundled with the plugin. For development.',
		},
	});
}

export async function getConfig(): Promise<Config> {
	const v = await joplin.settings.values([
		'model', 'whisperModelPath', 'whisperCliPath', 'language', 'captureMic', 'keepAudio', 'helperPathOverride',
	]);
	const model = String(v.model || DEFAULT_MODEL);
	return {
		model: MODELS[model] ? model : DEFAULT_MODEL,
		customModelPath: expandHome(String(v.whisperModelPath || '').trim()),
		whisperCliOverride: expandHome(String(v.whisperCliPath || '').trim()),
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
