import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import * as path from 'path';

export interface WhisperOptions {
	cliPath: string;
	modelPath: string;
	language: string;
}

export async function assertWhisperConfigured(opts: WhisperOptions): Promise<void> {
	if (!opts.cliPath) throw new Error('Set the whisper-cli path in Settings → System Audio Transcriber.');
	if (!opts.modelPath) throw new Error('Set the Whisper model path in Settings → System Audio Transcriber.');
	await fs.access(opts.cliPath).catch(() => {
		throw new Error(`whisper-cli not found at ${opts.cliPath}. Install it with \`brew install whisper-cpp\` or fix the path in settings.`);
	});
	await fs.access(opts.modelPath).catch(() => {
		throw new Error(`Whisper model not found at ${opts.modelPath}.`);
	});
}

/** Runs whisper-cli on a 16 kHz mono WAV and returns the cleaned transcript. */
export async function transcribe(wavPath: string, opts: WhisperOptions): Promise<string> {
	const outBase = path.join(path.dirname(wavPath), 'transcript');
	const args = [
		'-m', opts.modelPath,
		'-f', wavPath,
		'-l', opts.language,
		'-nt', // no timestamps
		'-np', // no progress/system prints
		'-otxt',
		'-of', outBase,
	];

	await new Promise<void>((resolve, reject) => {
		const child = spawn(opts.cliPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
		let stderr = '';
		child.stderr.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-8000); });
		child.once('error', err => reject(new Error(`Could not run whisper-cli: ${err.message}`)));
		child.once('exit', code => {
			if (code === 0) resolve();
			else reject(new Error(`whisper-cli exited with code ${code}.\n${stderr.trim()}`));
		});
	});

	const raw = await fs.readFile(`${outBase}.txt`, 'utf8');
	return cleanTranscript(raw);
}

export function cleanTranscript(raw: string): string {
	return raw
		.replace(/\[(BLANK_AUDIO|MUSIC|NO_SPEECH)\]/gi, '')
		.split('\n')
		.map(line => line.trim())
		.filter(Boolean)
		.join('\n');
}
