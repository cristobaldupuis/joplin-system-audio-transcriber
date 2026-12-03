import { createWriteStream, promises as fs } from 'fs';
import * as https from 'https';
import { IncomingMessage } from 'http';
import * as path from 'path';

// ggml models published by the whisper.cpp project on Hugging Face.
const MODEL_BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

export const MODELS: Record<string, { label: string; sizeMb: number }> = {
	'base': { label: 'Base, multilingual (142 MB, fast)', sizeMb: 142 },
	'base.en': { label: 'Base, English only (142 MB, fast)', sizeMb: 142 },
	'small': { label: 'Small, multilingual (466 MB, better)', sizeMb: 466 },
	'small.en': { label: 'Small, English only (466 MB, better)', sizeMb: 466 },
	'large-v3-turbo-q5_0': { label: 'Large v3 Turbo, quantized (547 MB, best; Apple Silicon recommended)', sizeMb: 547 },
};
export const DEFAULT_MODEL = 'base';

export type ProgressFn = (fraction: number) => void;

export function modelFileName(name: string): string {
	return `ggml-${name}.bin`;
}

export function modelPath(modelsDir: string, name: string): string {
	return path.join(modelsDir, modelFileName(name));
}

export async function isModelPresent(modelsDir: string, name: string): Promise<boolean> {
	const stat = await fs.stat(modelPath(modelsDir, name)).catch(() => null);
	return !!stat && stat.size > 1_000_000;
}

const inflight = new Map<string, Promise<string>>();

/**
 * Downloads a model into modelsDir unless present. Concurrent calls for the
 * same model share one download. Writes to a .part file and renames on
 * success, so a partial download is never mistaken for a model.
 */
export function ensureModel(modelsDir: string, name: string, onProgress?: ProgressFn): Promise<string> {
	if (!MODELS[name]) return Promise.reject(new Error(`Unknown model "${name}".`));
	const dest = modelPath(modelsDir, name);
	const existing = inflight.get(dest);
	if (existing) return existing;

	const job = (async () => {
		if (await isModelPresent(modelsDir, name)) return dest;
		await fs.mkdir(modelsDir, { recursive: true });
		const part = `${dest}.part`;
		try {
			await download(`${MODEL_BASE_URL}/${modelFileName(name)}`, part, onProgress);
			await fs.rename(part, dest);
		} catch (error) {
			await fs.rm(part, { force: true }).catch(() => {});
			throw new Error(`Could not download the Whisper model "${name}": ${(error as Error).message}`);
		}
		return dest;
	})();
	inflight.set(dest, job);
	job.then(() => inflight.delete(dest), () => inflight.delete(dest));
	return job;
}

function get(url: string, redirectsLeft = 5): Promise<IncomingMessage> {
	return new Promise((resolve, reject) => {
		const req = https.get(url, { headers: { 'User-Agent': 'joplin-system-audio-transcriber' } }, res => {
			const status = res.statusCode ?? 0;
			if (status >= 300 && status < 400 && res.headers.location) {
				res.resume();
				if (redirectsLeft <= 0) return reject(new Error('too many redirects'));
				return resolve(get(new URL(res.headers.location, url).toString(), redirectsLeft - 1));
			}
			if (status !== 200) {
				res.resume();
				return reject(new Error(`HTTP ${status}`));
			}
			resolve(res);
		});
		req.setTimeout(60_000, () => req.destroy(new Error('connection timed out')));
		req.on('error', reject);
	});
}

export async function download(url: string, dest: string, onProgress?: ProgressFn): Promise<void> {
	const res = await get(url);
	const total = Number(res.headers['content-length'] || 0);
	let received = 0;
	let lastReported = -1;

	await new Promise<void>((resolve, reject) => {
		const out = createWriteStream(dest);
		res.on('data', (chunk: Buffer) => {
			received += chunk.length;
			if (total && onProgress) {
				const pct = Math.floor((received / total) * 100);
				if (pct !== lastReported) {
					lastReported = pct;
					onProgress(received / total);
				}
			}
		});
		res.on('error', reject);
		out.on('error', reject);
		out.on('finish', resolve);
		res.pipe(out);
	});

	if (total && received !== total) throw new Error(`incomplete download (${received} of ${total} bytes)`);
}
