// Página de configuração — servidor HTTP local.
// Segurança: só escuta em 127.0.0.1; a API exige um código aleatório gerado a
// cada arranque (vai no #fragmento do URL, nunca no servidor de logs); o
// cabeçalho Host é verificado (contra DNS rebinding); CSP sem scripts inline.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig, validateConfig, DEFAULTS } from '../config.js';
import { lastRuns } from '../runs.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(here, '../../bin/faststunt.js');
const STATIC = {
	'/': ['index.html', 'text/html; charset=utf-8'],
	'/app.js': ['app.js', 'text/javascript; charset=utf-8'],
	'/app.css': ['app.css', 'text/css; charset=utf-8'],
};
const ACOES = {
	'backup-rapido': ['backup', '--modo', 'rapido', '--silencioso'],
	'backup-completo': ['backup', '--modo', 'completo', '--silencioso'],
	'backup-simular': ['backup', '--modo', 'completo', '--simular', '--silencioso'],
	indexar: ['indexar', '--silencioso'],
	grafo: ['grafo', '--json'],
	relatorio: ['relatorio', '--json'],
};

function lancar(ctx, args) {
	const child = spawn(process.execPath, [BIN, ...args, '--config', ctx.file], { detached: true, stdio: 'ignore', windowsHide: true, cwd: ctx.raiz });
	child.unref();
	return child.pid;
}

function lerCorpo(req, max = 1 << 20) {
	return new Promise((res, rej) => {
		let n = 0;
		const parts = [];
		req.on('data', (b) => {
			n += b.length;
			if (n > max) {
				rej(Object.assign(new Error('corpo demasiado grande'), { status: 413 }));
				req.destroy();
			} else parts.push(b);
		});
		req.on('end', () => {
			try {
				res(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf-8')) : {});
			} catch {
				rej(Object.assign(new Error('JSON inválido'), { status: 400 }));
			}
		});
		req.on('error', rej);
	});
}

async function estado(ctx) {
	const sched = await import('../schedule/windows.js');
	const hooks = await import('../hooks/git.js');
	let tarefas = [];
	let hooksEstado = [];
	let grafo = null;
	try {
		tarefas = process.platform === 'win32' ? sched.estadoTarefas(ctx) : sched.planear(ctx);
	} catch (e) {
		tarefas = [{ erro: e.message }];
	}
	try {
		hooksEstado = hooks.estado(ctx);
	} catch (e) {
		hooksEstado = [{ hook: '-', estado: e.message }];
	}
	try {
		const { openGraph, getMeta } = await import('../graph/store.js');
		const db = openGraph(ctx.dados);
		const c = db.prepare("SELECT (SELECT COUNT(*) FROM files) f, (SELECT COUNT(*) FROM symbols) s, (SELECT COUNT(*) FROM edges) e, (SELECT COUNT(*) FROM symbols WHERE kind='rota') r").get();
		grafo = { ficheiros: c.f, simbolos: c.s, arestas: c.e, rotas: c.r, atualizado: getMeta(db, 'atualizado') };
		db.close();
	} catch {
		/* sem grafo ainda */
	}
	let backupEstado = {};
	try {
		backupEstado = JSON.parse(fs.readFileSync(path.join(ctx.dados, 'backup-estado.json'), 'utf-8'));
	} catch {
		/* ainda sem backups */
	}
	return {
		projeto: ctx.cfg.projeto,
		configFile: ctx.file,
		raiz: ctx.raiz,
		config: ctx.raw,
		efetiva: ctx.cfg,
		defaults: DEFAULTS,
		tarefas,
		hooks: hooksEstado,
		grafo,
		backup: backupEstado,
		runs: lastRuns(ctx.dados, 40),
	};
}

export async function startUi(ctx0, { porta, abrir = true } = {}) {
	let ctx = ctx0;
	const reload = () => (ctx = loadConfig(ctx.file));
	const port = porta || ctx.cfg.ui.porta || 4777;
	const token = crypto.randomBytes(24).toString('hex');
	const tokenBuf = Buffer.from(token);
	const hostsOk = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

	const send = (res, status, body, type = 'application/json; charset=utf-8') => {
		res.writeHead(status, {
			'Content-Type': type,
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff',
			'Referrer-Policy': 'no-referrer',
			'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		});
		res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
	};

	const server = http.createServer(async (req, res) => {
		try {
			if (!hostsOk.has(req.headers.host || '')) return send(res, 421, { erro: 'host não permitido' });
			const url = new URL(req.url, `http://${req.headers.host}`);
			if (req.method === 'GET' && STATIC[url.pathname]) {
				const [f, type] = STATIC[url.pathname];
				return send(res, 200, fs.readFileSync(path.join(here, f), 'utf-8'), type);
			}
			if (!url.pathname.startsWith('/api/')) return send(res, 404, { erro: 'não existe' });

			const dado = Buffer.from(String(req.headers['x-faststunt-token'] || ''));
			if (dado.length !== tokenBuf.length || !crypto.timingSafeEqual(dado, tokenBuf)) return send(res, 401, { erro: 'código de acesso inválido — abre a página pelo endereço que o faststunt mostrou' });
			if (req.method !== 'GET' && !String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { erro: 'só JSON' });

			const rota = `${req.method} ${url.pathname}`;
			switch (rota) {
				case 'GET /api/estado':
					reload();
					return send(res, 200, await estado(ctx));
				case 'PUT /api/config': {
					const raw = await lerCorpo(req);
					const erros = validateConfig(raw);
					if (erros.length) return send(res, 400, { erro: 'configuração inválida', erros });
					saveConfig(ctx.file, raw);
					reload();
					return send(res, 200, { ok: true });
				}
				case 'POST /api/agendar': {
					reload();
					const sched = await import('../schedule/windows.js');
					return send(res, 200, { resultado: sched.aplicar(ctx) });
				}
				case 'POST /api/acao': {
					const { acao } = await lerCorpo(req);
					if (!ACOES[acao]) return send(res, 400, { erro: 'ação desconhecida' });
					reload();
					return send(res, 200, { ok: true, pid: lancar(ctx, ACOES[acao]) });
				}
				case 'POST /api/hooks': {
					const { acao } = await lerCorpo(req);
					const hooks = await import('../hooks/git.js');
					const linhas = [];
					if (acao === 'instalar') hooks.instalar(ctx, (l) => linhas.push(l));
					else if (acao === 'remover') hooks.remover(ctx, (l) => linhas.push(l));
					else return send(res, 400, { erro: 'ação desconhecida' });
					return send(res, 200, { ok: true, linhas });
				}
				case 'POST /api/doctor': {
					const { doctor } = await import('../doctor.js');
					return send(res, 200, { verificacoes: await doctor(ctx) });
				}
				case 'GET /api/log': {
					const id = url.searchParams.get('id') || '';
					if (!/^[\w-]+$/.test(id)) return send(res, 400, { erro: 'id inválido' });
					const f = path.join(ctx.dados, 'logs', `${id}.log`);
					if (!fs.existsSync(f)) return send(res, 404, { erro: 'log não encontrado' });
					const linhas = fs.readFileSync(f, 'utf-8').split('\n');
					return send(res, 200, { linhas: linhas.slice(-600) });
				}
				default:
					return send(res, 404, { erro: 'não existe' });
			}
		} catch (e) {
			send(res, e.status || 500, { erro: e.message });
		}
	});

	await new Promise((ok, ko) => {
		server.once('error', ko);
		server.listen(port, '127.0.0.1', ok);
	});
	const endereco = `http://127.0.0.1:${port}/#t=${token}`;
	console.log(`faststunt · ${ctx.cfg.projeto} · página de configuração:\n  ${endereco}\n(Ctrl+C para fechar)`);
	if (abrir && process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', endereco.replace(/&/g, '^&')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
	return { server, endereco, token };
}
