import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface WhisperOptions {
	cliPath: string;
	modelPath: string;
	language: string;
	onProgress?: (fraction: number) => void;
}

/** Runs whisper-cli on a 16 kHz mono WAV and returns the cleaned transcript. */
export async function transcribe(wavPath: string, opts: WhisperOptions): Promise<string> {
	await fs.chmod(opts.cliPath, 0o755).catch(() => { /* not ours to chmod; spawn will report */ });

	const outBase = path.join(path.dirname(wavPath), 'transcript');
	const threads = Math.max(1, Math.min(8, os.cpus().length - 1));
	const args = [
		'-m', opts.modelPath,
		'-f', wavPath,
		'-l', opts.language,
		'-t', String(threads),
		'-nt', // no timestamps
		'-np', // no system prints
		'-pp', // progress lines on stderr ("progress = 45%")
		'-otxt',
		'-of', outBase,
	];

	await new Promise<void>((resolve, reject) => {
		const child = spawn(opts.cliPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
		let stderr = '';
		child.stderr.on('data', (d: Buffer) => {
			const text = d.toString();
			stderr = (stderr + text).slice(-8000);
			const matches = [...text.matchAll(/progress\s*=\s*(\d+)%/g)];
			if (matches.length && opts.onProgress) opts.onProgress(Number(matches[matches.length - 1][1]) / 100);
		});
		child.once('error', err => reject(new Error(`Could not run whisper-cli at ${opts.cliPath}: ${err.message}`)));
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
