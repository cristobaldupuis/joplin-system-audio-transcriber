import { ChildProcess, spawn } from 'child_process';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

// Exit codes defined by helper/Sources/sat-helper/main.swift.
const HELPER_EXIT_MESSAGES: Record<number, string> = {
	64: 'Invalid arguments passed to the capture helper.',
	3: 'Could not capture system audio. Grant Screen Recording permission (System Settings → Privacy & Security → Screen & System Audio Recording) to "sat-helper", then try again.',
	4: 'Microphone access was denied. Allow it in System Settings → Privacy & Security → Microphone, or turn off "Also record the microphone".',
	5: 'The capture helper could not write the audio file.',
	6: 'Could not open the microphone. Check that an input device is connected, or turn off "Also record the microphone".',
};

const START_TIMEOUT_MS = 20_000; // first run may sit on a permission prompt
const STOP_TIMEOUT_MS = 30_000; // mixing a long recording takes a moment

export interface HelperOptions {
	helperPath: string;
	captureMic: boolean;
}

export class Recording {
	private stderr = '';
	private exitPromise: Promise<number | null>;

	private constructor(private child: ChildProcess, public readonly wavPath: string, public readonly startedAt: number) {
		this.exitPromise = new Promise(resolve => {
			child.once('exit', (code, signal) => resolve(code ?? (signal ? 128 : null)));
			child.once('error', () => resolve(null));
		});
		child.stderr?.on('data', (d: Buffer) => {
			this.stderr = (this.stderr + d.toString()).slice(-8000);
		});
	}

	static async start(opts: HelperOptions): Promise<Recording> {
		await fs.chmod(opts.helperPath, 0o755).catch(() => { /* read-only install; spawn will report */ });

		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sat-'));
		const wavPath = path.join(dir, 'recording.wav');
		const args = [wavPath];
		if (!opts.captureMic) args.push('--no-mic');

		const child = spawn(opts.helperPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		const rec = new Recording(child, wavPath, Date.now());
		try {
			await rec.waitForReady();
		} catch (error) {
			await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
			throw error;
		}
		return rec;
	}

	private waitForReady(): Promise<void> {
		return new Promise((resolve, reject) => {
			let stdout = '';
			const timer = setTimeout(() => {
				this.child.kill('SIGKILL');
				reject(new Error(`Capture helper did not start within ${START_TIMEOUT_MS / 1000}s.\n${this.stderr}`));
			}, START_TIMEOUT_MS);

			const onData = (d: Buffer) => {
				stdout += d.toString();
				if (/^READY$/m.test(stdout)) {
					clearTimeout(timer);
					this.child.stdout?.off('data', onData);
					resolve();
				}
			};
			this.child.stdout?.on('data', onData);

			this.child.once('error', (err: NodeJS.ErrnoException) => {
				clearTimeout(timer);
				reject(new Error(`Could not launch capture helper at ${this.child.spawnfile}: ${err.message}`));
			});

			void this.exitPromise.then(code => {
				clearTimeout(timer);
				reject(helperError(code, this.stderr));
			});
		});
	}

	/** Sends SIGINT, waits for the helper to finalise the WAV, and returns its path. */
	async stop(): Promise<string> {
		this.child.kill('SIGINT');
		const timeout = new Promise<'timeout'>(r => setTimeout(() => r('timeout'), STOP_TIMEOUT_MS));
		const result = await Promise.race([this.exitPromise, timeout]);
		if (result === 'timeout') {
			this.child.kill('SIGKILL');
			throw new Error('Capture helper did not stop in time; the recording was lost.');
		}
		if (result !== 0) throw helperError(result, this.stderr);

		const stat = await fs.stat(this.wavPath).catch(() => null);
		if (!stat || stat.size <= 44) throw new Error('No audio was captured.');
		return this.wavPath;
	}

	/** Best-effort kill used when the plugin is torn down mid-recording. */
	kill(): void {
		this.child.kill('SIGINT');
	}
}

function helperError(code: number | null, stderr: string): Error {
	const known = code !== null ? HELPER_EXIT_MESSAGES[code] : undefined;
	const detail = stderr.trim() ? `\n\nHelper output:\n${stderr.trim()}` : '';
	return new Error(`${known ?? `Capture helper exited with code ${code}.`}${detail}`);
}

export async function removeRecording(wavPath: string): Promise<void> {
	await fs.rm(path.dirname(wavPath), { recursive: true, force: true });
}
