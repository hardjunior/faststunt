// Histórico de execuções (backup, indexação, hooks) + log por execução.
// runs.jsonl é só acrescentado; a página lê as últimas N linhas.
import fs from 'node:fs';
import path from 'node:path';

export function stamp(d = new Date()) {
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * Abre uma execução: devolve log(msg) que escreve no ecrã e no ficheiro, e
 * end(estado, extra) que grava a linha no histórico.
 */
export function startRun(dados, tipo, { quiet = false } = {}) {
	const logs = path.join(dados, 'logs');
	fs.mkdirSync(logs, { recursive: true });
	const id = `${tipo}_${stamp()}_${process.pid}`;
	const logFile = path.join(logs, `${id}.log`);
	const fd = fs.openSync(logFile, 'a');
	const t0 = Date.now();
	const log = (msg = '') => {
		const line = String(msg);
		if (!quiet) console.log(line);
		fs.writeSync(fd, line + '\n');
	};
	const end = (estado, extra = {}) => {
		fs.closeSync(fd);
		const rec = { id, tipo, estado, inicio: new Date(t0).toISOString(), duracaoMs: Date.now() - t0, log: logFile, ...extra };
		fs.appendFileSync(path.join(dados, 'runs.jsonl'), JSON.stringify(rec) + '\n');
		return rec;
	};
	return { id, log, end, logFile };
}

export function lastRuns(dados, n = 50) {
	const f = path.join(dados, 'runs.jsonl');
	if (!fs.existsSync(f)) return [];
	const lines = fs.readFileSync(f, 'utf-8').trim().split('\n').filter(Boolean);
	return lines
		.slice(-n)
		.map((l) => {
			try {
				return JSON.parse(l);
			} catch {
				return null;
			}
		})
		.filter(Boolean)
		.reverse();
}

/** Trinco simples por ficheiro: evita duas execuções do mesmo tipo ao mesmo tempo. */
export function acquireLock(dados, nome, maxAgeMs = 6 * 3600 * 1000) {
	fs.mkdirSync(dados, { recursive: true });
	const f = path.join(dados, `${nome}.lock`);
	try {
		const fd = fs.openSync(f, 'wx');
		fs.writeSync(fd, String(process.pid));
		fs.closeSync(fd);
	} catch {
		let stale = false;
		try {
			const st = fs.statSync(f);
			const pid = Number(fs.readFileSync(f, 'utf-8'));
			stale = Date.now() - st.mtimeMs > maxAgeMs || !pidAlive(pid);
		} catch {
			stale = true;
		}
		if (!stale) return null;
		fs.rmSync(f, { force: true });
		return acquireLock(dados, nome, maxAgeMs);
	}
	return () => fs.rmSync(f, { force: true });
}

function pidAlive(pid) {
	if (!pid) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return e.code === 'EPERM';
	}
}
