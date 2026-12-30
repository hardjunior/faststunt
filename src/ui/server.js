// Painel do faststunt — servidor HTTP local.
//
// Segurança:
//  - só escuta em 127.0.0.1;
//  - a API exige um código de acesso aleatório (vai no #fragmento do URL, que
//    o browser nunca envia ao servidor nem guarda em logs);
//  - o cabeçalho Host é verificado (contra DNS rebinding);
//  - CSP sem scripts inline; só JSON nos pedidos que mudam alguma coisa.
//
// Servidor residente: o código e a porta ficam em <dados>/ui.json, por isso o
// endereço não muda entre arranques e "faststunt ui" reaproveita um servidor
// que já esteja a correr (em vez de abrir um segundo, ou de a página ficar a
// falar com um servidor que já não existe).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig, validateConfig, deepMerge, DEFAULTS } from '../config.js';
import { lastRuns } from '../runs.js';
import { avisar } from '../avisos.js';
import { criarCanal } from './eventos.js';
import { esquecerLista } from '../schedule/windows.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(here, '../../bin/faststunt.js');

/** O bundle do 3d-force-graph (dependência npm): procura-o subindo pastas (instalação local ou global). */
function acharVendor() {
	let dir = here;
	for (;;) {
		const f = path.join(dir, 'node_modules', '3d-force-graph', 'dist', '3d-force-graph.min.js');
		if (fs.existsSync(f)) return f;
		const up = path.dirname(dir);
		if (up === dir) return null;
		dir = up;
	}
}

const STATIC = {
	'/': [path.join(here, 'index.html'), 'text/html; charset=utf-8'],
	'/app.js': [path.join(here, 'app.js'), 'text/javascript; charset=utf-8'],
	'/mapa.js': [path.join(here, 'mapa.js'), 'text/javascript; charset=utf-8'],
	'/gitia.js': [path.join(here, 'gitia.js'), 'text/javascript; charset=utf-8'],
	'/ferramentas.js': [path.join(here, 'ferramentas.js'), 'text/javascript; charset=utf-8'],
	'/docker.js': [path.join(here, 'docker.js'), 'text/javascript; charset=utf-8'],
	'/esquema.js': [path.join(here, 'esquema.js'), 'text/javascript; charset=utf-8'],
	'/seguranca.js': [path.join(here, 'seguranca.js'), 'text/javascript; charset=utf-8'],
	'/pontos.js': [path.join(here, 'pontos.js'), 'text/javascript; charset=utf-8'],
	'/diagramas.js': [path.join(here, 'diagramas.js'), 'text/javascript; charset=utf-8'],
	'/entender.js': [path.join(here, 'entender.js'), 'text/javascript; charset=utf-8'],
	'/app.css': [path.join(here, 'app.css'), 'text/css; charset=utf-8'],
	'/icone.svg': [path.join(here, 'icone.svg'), 'image/svg+xml'],
	'/vendor/3d-force-graph.js': [acharVendor(), 'text/javascript; charset=utf-8'],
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

// ------------------------------------------------------------ estado da página
function infoDestinos(ctx) {
	const b = ctx.cfg.backup;
	return b.destinos.map((d) => {
		const dir = ctx.abs(d);
		const o = { caminho: d, acessivel: false };
		try {
			const s = fs.statfsSync(dir);
			o.livre = s.bavail * s.bsize;
			o.total = s.blocks * s.bsize;
			const zips = fs
				.readdirSync(dir)
				.filter((f) => f.startsWith(b.nome + '_') && f.endsWith('.zip'))
				.map((f) => {
					const st = fs.statSync(path.join(dir, f));
					return { nome: f, tamanho: st.size, data: st.mtime.toISOString() };
				})
				.sort((x, y) => (x.data < y.data ? -1 : 1));
			o.acessivel = true;
			o.nZips = zips.length;
			o.ocupado = zips.reduce((s, z) => s + z.tamanho, 0);
			o.zips = zips.slice(-60);
		} catch (e) {
			o.erro = e.code === 'ENOENT' ? 'pasta não encontrada' : e.message;
		}
		return o;
	});
}

async function estado(ctx) {
	const sched = await import('../schedule/windows.js');
	const hooks = await import('../hooks/git.js');
	let tarefas = [];
	let externas = [];
	let hooksEstado = [];
	let grafo = null;
	try {
		[tarefas, externas] = await Promise.all([process.platform === 'win32' ? sched.estadoTarefas(ctx) : sched.planear(ctx), sched.tarefasExternas(ctx)]);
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
		const c = db.prepare("SELECT (SELECT COUNT(*) FROM files) f, (SELECT COUNT(*) FROM symbols WHERE kind IN ('class','interface','trait','enum')) c, (SELECT COUNT(*) FROM symbols WHERE kind='method') m, (SELECT COUNT(*) FROM edges) e, (SELECT COUNT(*) FROM symbols WHERE kind='rota') r").get();
		grafo = { ficheiros: c.f, classes: c.c, metodos: c.m, arestas: c.e, rotas: c.r, atualizado: getMeta(db, 'atualizado') };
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
		plataforma: process.platform,
		config: ctx.raw,
		efetiva: ctx.cfg,
		defaults: DEFAULTS,
		tarefas,
		externas,
		hooks: hooksEstado,
		grafo,
		backup: backupEstado,
		destinos: infoDestinos(ctx),
		runs: lastRuns(ctx.dados, 80),
		servidor: { pid: process.pid, desde: INICIO, memoria: process.memoryUsage().rss, cpuMs: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1000) },
	};
}

const INICIO = new Date().toISOString();

// ------------------------------------------------------------ servidor residente
const ficheiroUi = (ctx) => path.join(ctx.dados, 'ui.json');

function lerUi(ctx) {
	try {
		return JSON.parse(fs.readFileSync(ficheiroUi(ctx), 'utf-8'));
	} catch {
		return null;
	}
}

async function ping(porta, token, ms = 1500) {
	if (!porta || !token) return null;
	const ac = new AbortController();
	const t = setTimeout(() => ac.abort(), ms);
	try {
		const r = await fetch(`http://127.0.0.1:${porta}/api/ping`, { headers: { 'X-Faststunt-Token': token }, signal: ac.signal });
		return r.ok ? await r.json() : null;
	} catch {
		return null;
	} finally {
		clearTimeout(t);
	}
}

const enderecoDe = (porta, token) => `http://127.0.0.1:${porta}/#t=${token}`;

function abrirBrowser(url) {
	if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
	else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

/**
 * faststunt ui
 *   (sem opções)   reaproveita o servidor que estiver a correr; senão, este processo passa a ser o servidor
 *   fundo          lança o servidor num processo à parte (sem janela) e volta logo
 *   parar          pára o servidor que estiver a correr
 *   novoCodigo     gera um código de acesso novo (o endereço antigo deixa de funcionar)
 */
export async function startUi(ctx0, { porta, abrir = true, fundo = false, parar = false, novoCodigo = false, silencioso = false } = {}) {
	const ctx = ctx0;
	const say = silencioso ? () => {} : console.log;
	const st = lerUi(ctx);
	const port = porta || st?.porta || ctx.cfg.ui.porta || 4777;
	const vivo = st && (await ping(st.porta, st.token, 4000)); // folga: uma versão antiga pode estar presa uns segundos

	if (parar || (vivo && novoCodigo)) {
		if (vivo) {
			// primeiro pede para sair (fecha o "docker events", se estiver ligado); se não sair, termina-o
			try {
				await fetch(`http://127.0.0.1:${st.porta}/api/desligar`, { method: 'POST', headers: { 'X-Faststunt-Token': st.token, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(2000) });
			} catch {
				/* versão antiga ou sem resposta: segue para o kill */
			}
			for (let i = 0; i < 10 && (await ping(st.porta, st.token, 300)); i++) await new Promise((r) => setTimeout(r, 200));
			try {
				process.kill(vivo.pid);
			} catch {
				/* já tinha saído */
			}
			say(`painel parado (pid ${vivo.pid})`);
		} else if (parar) say('o painel não estava a correr');
		if (parar) return { ok: true };
		await new Promise((r) => setTimeout(r, 400));
	} else if (vivo) {
		const endereco = enderecoDe(st.porta, st.token);
		say(`faststunt · ${ctx.cfg.projeto} · o painel já está a correr:\n  ${endereco}`);
		if (abrir) abrirBrowser(endereco);
		return { ok: true, endereco, jaAtivo: true };
	}

	if (fundo) {
		const args = [BIN, 'ui', '--sem-abrir', '--config', ctx.file, '--porta', String(port)];
		if (novoCodigo) args.push('--novo-codigo');
		spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: ctx.raiz }).unref();
		for (let i = 0; i < 40; i++) {
			await new Promise((r) => setTimeout(r, 200));
			const s = lerUi(ctx);
			if (s && (await ping(s.porta, s.token, 800))) {
				const endereco = enderecoDe(s.porta, s.token);
				say(`faststunt · ${ctx.cfg.projeto} · painel em segundo plano:\n  ${endereco}`);
				if (abrir) abrirBrowser(endereco);
				return { ok: true, endereco };
			}
		}
		say('[ERRO] o painel não arrancou em 8 s — corre "faststunt ui" para ver o erro');
		return { ok: false };
	}

	return servir(ctx, { port, token: (!novoCodigo && st?.token) || crypto.randomBytes(24).toString('hex'), abrir, say });
}

async function servir(ctx0, { port, token, abrir, say }) {
	let ctx = ctx0;
	(await import('../projetos.js')).registar(ctx);
	const reload = () => (ctx = loadConfig(ctx.file));
	const tokenBuf = Buffer.from(token);
	const hostsOk = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

	// avisos às páginas: só corre alguma coisa enquanto houver uma página ligada
	const vivo = await import('../docker/aoVivo.js');
	const { fontesPorOmissao } = await import('../ia/sessoes.js');
	const canal = criarCanal({
		obterCtx: () => ctx,
		pastasIa: (c) => {
			const ia = c.cfg.ia || {};
			if (ia.ativo === false) return [];
			return (Array.isArray(ia.fontes) && ia.fontes.length ? ia.fontes : fontesPorOmissao()).map((f) => (typeof f === 'string' ? f : f?.pasta)).filter(Boolean);
		},
		semPaginas: () => vivo.semPaginas(),
		comPaginas: () => vivo.comPaginas(),
		// uma execução acabou: a lista do Agendador (última execução, resultado) já não está certa
		antesDeEnviar: (tipo) => tipo === 'runs' && esquecerLista(),
	});
	const desligarTudo = () => {
		vivo.desligar('o painel fechou');
		canal.fechar();
	};
	process.once('exit', desligarTudo);

	/** pid do "faststunt entender" a correr (pelo trinco), ou 0. */
	const aCorrerEntender = () => {
		try {
			const pid = Number(fs.readFileSync(path.join(ctx.dados, 'entender.lock'), 'utf-8'));
			if (!pid) return 0;
			process.kill(pid, 0);
			return pid;
		} catch {
			return 0;
		}
	};

	const send = (res, status, body, type = 'application/json; charset=utf-8') => {
		res.writeHead(status, {
			'Content-Type': type,
			'Cache-Control': type.startsWith('application/json') ? 'no-store' : 'no-cache',
			'X-Content-Type-Options': 'nosniff',
			'Referrer-Policy': 'no-referrer',
			'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
		});
		res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
	};

	const comGrafo = async (fn) => {
		const { buildGraph } = await import('../graph/build.js');
		const { openGraph } = await import('../graph/store.js');
		await buildGraph(ctx, { log: () => {} }); // incremental: ~50 ms
		const db = openGraph(ctx.dados);
		try {
			return await fn(db);
		} finally {
			db.close();
		}
	};

	/** Estado do git cruzado com as conversas de IA (ou { semRepo } se a pasta não for um repo). */
	const gitCruzado = async () => {
		const { estadoGit, commitsPorFicheiro } = await import('../ia/git.js');
		const { lerSessoes, cruzar } = await import('../ia/sessoes.js');
		const ia = ctx.cfg.ia || {};
		let g;
		try {
			g = estadoGit(ctx.abs(ctx.cfg.codigo?.repo || '.'));
		} catch (e) {
			return { semRepo: true, erro: String(e.stderr || e.message).split('\n')[0] };
		}
		if (ia.ativo === false) return { ...cruzar(g, []), fontes: [], iaDesligada: true };
		const dias = Number(ia.dias) || 14;
		const s = lerSessoes({ repo: g.repo, dados: ctx.dados, dias, fontes: ia.fontes || [] });
		return { ...cruzar(g, s.sessoes, commitsPorFicheiro(g.repo, dias)), fontes: s.fontes, dias };
	};

	const server = http.createServer(async (req, res) => {
		try {
			if (!hostsOk.has(req.headers.host || '')) return send(res, 421, { erro: 'host não permitido' });
			const url = new URL(req.url, `http://${req.headers.host}`);
			if (req.method === 'GET' && STATIC[url.pathname]) {
				const [f, type] = STATIC[url.pathname];
				if (!f || !fs.existsSync(f)) return send(res, 404, { erro: 'ficheiro em falta (reinstala o faststunt)' });
				return send(res, 200, fs.readFileSync(f), type);
			}
			if (!url.pathname.startsWith('/api/')) return send(res, 404, { erro: 'não existe' });

			const dado = Buffer.from(String(req.headers['x-faststunt-token'] || ''));
			if (dado.length !== tokenBuf.length || !crypto.timingSafeEqual(dado, tokenBuf)) return send(res, 401, { erro: 'código de acesso inválido — abre o painel pelo endereço que o comando "faststunt ui" mostra' });
			if (req.method !== 'GET' && !String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { erro: 'só JSON' });

			const rota = `${req.method} ${url.pathname}`;
			switch (rota) {
				case 'GET /api/eventos':
					return canal.ligar(req, res);
				case 'POST /api/desligar':
					// "faststunt ui --parar": fecha o que lançou (o "docker events") antes de sair
					send(res, 200, { ok: true });
					desligarTudo();
					setTimeout(() => process.exit(0), 100);
					return;
				case 'GET /api/ping':
					return send(res, 200, { ok: true, projeto: ctx.cfg.projeto, pid: process.pid, desde: INICIO });
				case 'GET /api/estado':
					reload();
					return send(res, 200, await estado(ctx));
				case 'GET /api/runs':
					return send(res, 200, { runs: lastRuns(ctx.dados, 30) });
				case 'PUT /api/config': {
					const raw = await lerCorpo(req);
					const erros = validateConfig(raw);
					if (erros.length) return send(res, 400, { erro: 'configuração inválida', erros });
					// as ferramentas são comandos: só se mudam no ficheiro, nunca pela página
					let atual = {};
					try {
						atual = JSON.parse(fs.readFileSync(ctx.file, 'utf-8'));
					} catch {
						/* ficheiro ilegível: o saveConfig trata */
					}
					if (JSON.stringify(raw.ferramentas ?? null) !== JSON.stringify(atual.ferramentas ?? null))
						return send(res, 400, { erro: 'As ferramentas só se mudam no ficheiro de configuração', erros: [`edita "ferramentas" em ${ctx.file}: são comandos, por isso a página não os pode criar nem alterar`] });
					// no Docker, o que corre comandos (comandos rápidos, consola, terminal, Docker Desktop) também é só do ficheiro
					const dNovo = deepMerge(DEFAULTS, raw).docker;
					const dAtual = deepMerge(DEFAULTS, atual).docker;
					const soFicheiro = ['comandos', 'consolaLivre', 'terminal', 'desktop'].filter((k) => JSON.stringify(dNovo[k]) !== JSON.stringify(dAtual[k]));
					if (soFicheiro.length)
						return send(res, 400, { erro: 'Esta parte do Docker só se muda no ficheiro de configuração', erros: soFicheiro.map((k) => `edita "docker.${k}" em ${ctx.file}`) });
					// o comando do Esquema também é só do ficheiro
					if (JSON.stringify(deepMerge(DEFAULTS, raw).esquema) !== JSON.stringify(deepMerge(DEFAULTS, atual).esquema))
						return send(res, 400, { erro: 'O Esquema só se muda no ficheiro de configuração', erros: [`edita "esquema" em ${ctx.file}`] });
					if (JSON.stringify(deepMerge(DEFAULTS, raw).diagrama) !== JSON.stringify(deepMerge(DEFAULTS, atual).diagrama))
						return send(res, 400, { erro: 'Os Diagramas só se mudam no ficheiro de configuração', erros: [`edita "diagrama" em ${ctx.file}`] });
					saveConfig(ctx.file, raw);
					reload();
					return send(res, 200, { ok: true });
				}
				case 'POST /api/agendar': {
					reload();
					const sched = await import('../schedule/windows.js');
					const resultado = sched.aplicar(ctx);
					avisar('tarefas');
					return send(res, 200, { resultado });
				}
				case 'POST /api/acao': {
					const { acao } = await lerCorpo(req);
					if (!ACOES[acao]) return send(res, 400, { erro: 'ação desconhecida' });
					reload();
					return send(res, 200, { ok: true, desde: new Date().toISOString(), pid: lancar(ctx, ACOES[acao]) });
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
					reload();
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
				case 'GET /api/git': {
					// estado do git + conversas de IA que mexeram em cada ficheiro (só leitura, só metadados)
					canal.leituraGit();
					return send(res, 200, await gitCruzado());
				}
				case 'GET /api/ferramentas': {
					const f = await import('../ferramentas/executar.js');
					await f.prepararOpcoes(ctx, { forcar: url.searchParams.get('atualizar') === '1' }); // listas de opções vindas de comandos (cache 5 min)
					return send(res, 200, { ferramentas: f.listaComEstado(ctx) });
				}
				case 'POST /api/ferramentas/previa': {
					// o comando exato, já validado, para a pessoa ver antes de confirmar
					const { id, valores } = await lerCorpo(req);
					const f = await import('../ferramentas/executar.js');
					try {
						return send(res, 200, await f.previa(ctx, String(id || ''), valores && typeof valores === 'object' ? valores : {}));
					} catch (e) {
						return send(res, 400, { erro: e.message });
					}
				}
				case 'POST /api/ferramentas/correr': {
					// só ids do config; os valores são validados em montar() antes de lançar
					const { pedidos } = await lerCorpo(req);
					if (!Array.isArray(pedidos) || !pedidos.length || pedidos.length > 50) return send(res, 400, { erro: 'pedido inválido' });
					const f = await import('../ferramentas/executar.js');
					try {
						return send(res, 200, await f.lancar(ctx, pedidos.map((p) => ({ id: String(p?.id || ''), valores: p?.valores && typeof p.valores === 'object' ? p.valores : {} }))));
					} catch (e) {
						return send(res, 400, { erro: e.message });
					}
				}
				case 'POST /api/ferramentas/parar': {
					const { id } = await lerCorpo(req);
					const f = await import('../ferramentas/executar.js');
					return send(res, 200, { parada: f.parar(String(id || '')) });
				}
				case 'GET /api/ferramentas/relatorio': {
					// o HTML vai como texto: a página mostra-o num iframe sandbox (sem scripts)
					const f = await import('../ferramentas/executar.js');
					const p = f.relatorio(ctx, String(url.searchParams.get('id') || ''));
					if (!p) return send(res, 404, { erro: 'esta ferramenta ainda não gerou relatório' });
					const st = fs.statSync(p);
					if (st.size > 20 * 1024 * 1024) return send(res, 413, { erro: 'relatório grande demais para mostrar aqui', caminho: p });
					return send(res, 200, { html: fs.readFileSync(p, 'utf-8'), caminho: p, quando: st.mtime.toISOString() });
				}
				case 'GET /api/docker': {
					reload();
					const d = await import('../docker/compose.js');
					return send(res, 200, await d.estado(ctx, { fresco: url.searchParams.get('fresco') === '1' }));
				}
				case 'POST /api/docker/vivo': {
					// acompanhar ao vivo: liga/desliga o único "docker events"
					reload();
					const { ligar } = await lerCorpo(req);
					const d = await import('../docker/compose.js');
					try {
						return send(res, 200, ligar === true ? d.ligarVivo(ctx) : d.desligarVivo());
					} catch (e) {
						return send(res, 400, { erro: e.message });
					}
				}
				case 'GET /api/docker/pasta': {
					// verifica uma pasta enquanto se escreve na configuração (não grava nada)
					const d = await import('../docker/compose.js');
					const p = String(url.searchParams.get('pasta') || '');
					if (p.length > 400) return send(res, 400, { erro: 'caminho demasiado comprido' });
					return send(res, 200, d.verificarPasta(ctx, p));
				}
				case 'GET /api/docker/registo': {
					const d = await import('../docker/compose.js');
					try {
						return send(res, 200, await d.registo(ctx, String(url.searchParams.get('servico') || ''), url.searchParams.get('linhas')));
					} catch (e) {
						return send(res, 400, { erro: e.message });
					}
				}
				case 'POST /api/docker/acao':
				case 'POST /api/docker/comando':
				case 'POST /api/docker/consola':
				case 'POST /api/docker/terminal':
				case 'POST /api/docker/desktop':
				case 'POST /api/docker/parar': {
					reload();
					const b = await lerCorpo(req);
					const d = await import('../docker/compose.js');
					const qual = url.pathname.slice('/api/docker/'.length);
					try {
						if (qual === 'parar') return send(res, 200, { parada: d.pararExecucao(String(b.chave || '')) });
						if (qual === 'desktop') return send(res, 200, await d.abrirDesktop(ctx));
						if (qual === 'terminal') return send(res, 200, await d.terminal(ctx, String(b.servico || '')));
						const r =
							qual === 'acao' ? await d.acao(ctx, String(b.acao || ''), b.servico ? String(b.servico) : undefined)
							: qual === 'comando' ? await d.comando(ctx, String(b.id || ''))
							: await d.consola(ctx, String(b.servico || ''), String(b.comando || ''));
						r.fim.catch(() => {});
						return send(res, 200, { runId: r.runId, inicio: r.inicio });
					} catch (e) {
						return send(res, 400, { erro: e.message });
					}
				}
				case 'GET /api/git/commits': {
					// plano de commits: só propõe; o painel nunca corre git add/commit
					canal.leituraGit();
					const d = await gitCruzado();
					if (d.semRepo) return send(res, 200, d);
					const { planoCommits, dependenciasDoGrafo } = await import('../ia/commits.js');
					let deps = new Map();
					try {
						const paraRepo = (rel) => {
							const r = path.relative(d.repo, path.resolve(ctx.raiz, rel));
							return r.startsWith('..') || path.isAbsolute(r) ? null : r.split(path.sep).join('/');
						};
						deps = await comGrafo((db) => dependenciasDoGrafo(db, paraRepo, d.ficheiros.map((f) => f.caminho)));
					} catch {
						/* sem grafo: ordena só pela camada */
					}
					const porConversa = url.searchParams.get('por') === 'conversa';
					return send(res, 200, { ...planoCommits(d, deps, { juntarPorDominio: !porConversa }), sessoes: d.sessoes.map((s) => ({ chave: s.chave, titulo: s.titulo, fonte: s.fonte })) });
				}
				case 'GET /api/seguranca': {
					// os mesmos pontos, vistos por risco, mais os endereços sem sessão e os outros projetos
					reload();
					const p = await import('../pontos/pontos.js');
					const { projetos } = await import('../projetos.js');
					const r = await p.recolher(ctx, comGrafo, { so: ['raias', 'seguranca'] });
					const erros = Object.fromEntries(['raias', 'seguranca'].filter((k) => r.erros[k]).map((k) => [k, r.erros[k]]));
					return send(res, 200, { ...r.seguranca, conta: r.conta, erros, projetos: projetos(ctx), raiz: ctx.raiz, lido: r.lido });
				}
				case 'GET /api/pontos': {
					// junta todas as origens; só grava as decisões em <dados>/pontos.json
					reload();
					const p = await import('../pontos/pontos.js');
					const { RISCOS } = await import('../seguranca/verificar.js');
					return send(res, 200, { ...(await p.recolher(ctx, comGrafo, { forcar: url.searchParams.get('atualizar') === '1' })), origens: p.ORIGENS, riscos: Object.entries(RISCOS).map(([k, r]) => [k, r.nome]), raiz: ctx.raiz });
				}
				case 'GET /api/pontos/estados': {
					// só o que está guardado (rápido): para o menu e para as outras páginas
					const p = await import('../pontos/pontos.js');
					const g = p.ler(ctx);
					return send(res, 200, { conta: p.contar(g), estados: Object.fromEntries(Object.entries(g.pontos).filter(([, r]) => !r.saiu && !r.corrigido).map(([id, r]) => [id, { estado: r.estado, motivoNao: r.motivo, nota: r.nota }])) });
				}
				case 'POST /api/pontos/decidir': {
					const corpo = await lerCorpo(req);
					const p = await import('../pontos/pontos.js');
					try {
						let g;
						try {
							g = p.decidir(p.ler(ctx), corpo);
						} catch (e) {
							if (!e.falta) throw e;
							await p.recolher(ctx, comGrafo); // decidido numa página antes de alguma vez se abrir «Por corrigir»
							g = p.decidir(p.ler(ctx), corpo);
						}
						p.gravar(ctx, g);
						return send(res, 200, { conta: p.contar(g) });
					} catch (e) {
						return send(res, 400, { erro: e.message });
					}
				}
				case 'POST /api/pontos/passagem': {
					reload();
					const { ids } = await lerCorpo(req);
					const p = await import('../pontos/pontos.js');
					const { gravarPassagem } = await import('../esquema/esquema.js');
					const quero = new Set((Array.isArray(ids) ? ids : []).map(String));
					const xs = (await p.recolher(ctx, comGrafo)).pontos.filter((x) => quero.has(x.id));
					if (!xs.length) return send(res, 400, { erro: 'Nenhum ponto escolhido.' });
					const texto = p.passagemPontos(xs, { projeto: ctx.cfg.projeto, regras: ctx.cfg.esquema?.regras || [] });
					return send(res, 200, { texto, caminho: gravarPassagem(ctx, texto, new Date(), 'por-corrigir'), cortados: Math.max(0, xs.length - p.PASSAGEM_MAX) });
				}
				case 'GET /api/esquema':
				case 'POST /api/esquema/passagem': {
					// só leitura: corre esquema.comando (do ficheiro) e cruza com o grafo do Mapa
					reload();
					const e = await import('../esquema/esquema.js');
					const r = await e.lerEsquema(ctx, { forcar: url.searchParams.get('atualizar') === '1' });
					if (r.semComando) return send(res, 200, { semComando: true, ficheiro: ctx.file });
					if (r.erro) return send(res, 200, { erro: r.erro });
					let uso = new Map();
					try {
						const { dadosMapa } = await import('../graph/mapa.js');
						uso = e.usoDasTabelas(await comGrafo((db) => dadosMapa(db, ctx)));
						// «para que serve»: a explicação de quem usa a tabela, se a página Entender já a tiver
						const { lerTextos } = await import('../entender/entender.js');
						const { ptPt, frases } = await import('../entender/textos.js');
						const tx = lerTextos(ctx).nos;
						for (const lista of uso.values()) for (const u of lista) if (tx[u.id]?.resumo) u.resumo = frases(ptPt(tx[u.id].resumo), 2, 300);
					} catch {
						/* sem grafo: os pontos seguem sem "quem usa" */
					}
					const dados = { ...e.normalizar(r.bruto, uso), lido: r.quando, comGrafo: uso.size > 0 };
					if (req.method === 'GET') return send(res, 200, dados);
					const { ids } = await lerCorpo(req);
					const texto = e.passagemMarkdown(dados, {
						projeto: ctx.cfg.projeto,
						regras: ctx.cfg.esquema.regras || [],
						comando: ctx.cfg.esquema.comando,
						ids: Array.isArray(ids) && ids.length ? ids.map(String) : null,
					});
					return send(res, 200, { texto, caminho: e.gravarPassagem(ctx, texto) });
				}
				case 'GET /api/diagrama/bd':
				case 'POST /api/diagrama/passagem': {
					// só leitura: corre diagrama.comando (do ficheiro) e analisa um schema
					reload();
					const corpo = req.method === 'POST' ? await lerCorpo(req) : {};
					const { correrJson, gravarPassagem } = await import('../esquema/esquema.js');
					const { analisar, passagemMelhorias } = await import('../diagrama/bd.js');
					const r = await correrJson(ctx, ctx.cfg.diagrama || {}, { forcar: url.searchParams.get('atualizar') === '1', validade: 15 * 60 * 1000 });
					if (r.semComando) return send(res, 200, { semComando: true, ficheiro: ctx.file });
					if (r.erro) return send(res, 200, { erro: r.erro });
					const schemas = Object.keys(r.bruto.schemas || {});
					const pedido = String(corpo.schema || url.searchParams.get('schema') || ctx.cfg.diagrama.schema || schemas[0]);
					if (!schemas.includes(pedido)) return send(res, 400, { erro: `schema desconhecido: ${pedido}` });
					const d = analisar(r.bruto, pedido, { mestres: ctx.cfg.diagrama.mestres });
					if (req.method === 'POST') {
						const texto = passagemMelhorias(d, { projeto: ctx.cfg.projeto, regras: ctx.cfg.esquema?.regras || [], ids: Array.isArray(corpo.ids) && corpo.ids.length ? corpo.ids.map(String) : null, gerado: r.quando });
						return send(res, 200, { texto, caminho: gravarPassagem(ctx, texto, new Date(), 'melhorias-bd') });
					}
					// a área do negócio de cada tabela, como na página Entender
					let est = null;
					try {
						const { dadosMapa } = await import('../graph/mapa.js');
						const { baseEntender } = await import('../entender/entender.js');
						est = await comGrafo((db) => baseEntender(db, ctx, dadosMapa(db, ctx)).est);
					} catch {
						/* sem grafo: tudo na mesma área */
					}
					const { areasDasTabelas } = await import('../diagrama/bd.js');
					return send(res, 200, { ...d, areas: areasDasTabelas(d.tabelas, est, ctx.cfg.entender?.dominios || []), schemas, lido: r.quando });
				}
				case 'GET /api/diagrama/raias':
				case 'POST /api/diagrama/raias/passagem': {
					reload();
					const corpo = req.method === 'POST' ? await lerCorpo(req) : {};
					const c = await import('../diagrama/raias.js');
					const pedida = url.searchParams.get('rota') || '';
					const r = await comGrafo((db) => {
						const g = c.carregar(db, { ler: c.leitorTexto(ctx.raiz), opcoes: ctx.cfg.diagrama?.raias || {} });
						if (req.method === 'POST') {
							const ids = new Set((Array.isArray(corpo.ids) ? corpo.ids : []).map(String));
							return { lista: g.rotas.filter((x) => ids.has(x.id)).slice(0, 40).map((x) => c.percurso(g, x)) };
						}
						if (!pedida) return { rotas: c.resumoRotas(g) };
						const rota = g.rotas.find((x) => x.id === pedida);
						return rota ? { ...c.percurso(g, rota), raias: c.RAIAS, raiz: ctx.raiz } : null;
					});
					if (!r) return send(res, 404, { erro: 'rota desconhecida' });
					if (!r.lista) return send(res, 200, r);
					if (!r.lista.length) return send(res, 400, { erro: 'nenhuma rota escolhida' });
					const { gravarPassagem } = await import('../esquema/esquema.js');
					const texto = c.passagemRaias(r.lista, { projeto: ctx.cfg.projeto, regras: ctx.cfg.esquema?.regras || [] });
					return send(res, 200, { texto, caminho: gravarPassagem(ctx, texto, new Date(), 'percursos') });
				}
				case 'GET /api/diagrama/classes': {
					reload();
					const { dadosMapa } = await import('../graph/mapa.js');
					const { baseEntender } = await import('../entender/entender.js');
					const c = await import('../diagrama/classes.js');
					const r = await comGrafo((db) => {
						const mapa = dadosMapa(db, ctx);
						const { est } = baseEntender(db, ctx, mapa);
						const i = c.indiceClasses(est);
						const classe = url.searchParams.get('classe') || '';
						if (classe && !i.classes.some((x) => x.id === classe)) return null;
						const area = url.searchParams.get('area') || i.areas[0]?.nome || '';
						return { area, areas: i.areas, indice: i.classes, raiz: ctx.raiz, ...c.diagramaClasses(est, mapa, c.paisDoGrafo(db), { area, classe, ler: c.leitor(ctx.raiz) }) };
					});
					return r ? send(res, 200, r) : send(res, 404, { erro: 'classe desconhecida' });
				}
				case 'GET /api/entender': {
					// estrutura (do grafo, sempre atual) + textos da IA (entender.json)
					reload();
					const { dadosMapa } = await import('../graph/mapa.js');
					const { dadosEntender } = await import('../entender/entender.js');
					const r = await comGrafo((db) => dadosEntender(db, ctx, dadosMapa(db, ctx)));
					return send(res, 200, { ...r, aCorrer: aCorrerEntender() });
				}
				case 'GET /api/entender/progresso': {
					const { lerTextos } = await import('../entender/entender.js');
					return send(res, 200, { progresso: lerTextos(ctx).progresso || null, aCorrer: aCorrerEntender() });
				}
				case 'POST /api/entender/gerar': {
					reload();
					const { force } = await lerCorpo(req);
					if (aCorrerEntender()) return send(res, 409, { erro: 'As explicações já estão a ser geradas.' });
					return send(res, 200, { ok: true, pid: lancar(ctx, ['entender', '--silencioso', ...(force === true ? ['--force'] : [])]) });
				}
				case 'POST /api/entender/parar': {
					// só pára o processo que tem o trinco do "entender" (o pid vem do nosso próprio ficheiro)
					const pid = aCorrerEntender();
					if (!pid) return send(res, 200, { parado: false });
					try {
						process.kill(pid);
					} catch {
						/* já tinha acabado */
					}
					const { lerTextos, gravarTextos } = await import('../entender/entender.js');
					const t = lerTextos(ctx);
					if (t.progresso) t.progresso = { ...t.progresso, estado: 'parado', fim: new Date().toISOString() };
					gravarTextos(ctx, t);
					fs.rmSync(path.join(ctx.dados, 'entender.lock'), { force: true });
					return send(res, 200, { parado: true });
				}
				case 'GET /api/mapa': {
					const { dadosMapa } = await import('../graph/mapa.js');
					return send(res, 200, await comGrafo((db) => dadosMapa(db, ctx)));
				}
				case 'GET /api/mapa/no': {
					const { detalheNo } = await import('../graph/mapa.js');
					const r = await comGrafo((db) => detalheNo(db, ctx, String(url.searchParams.get('id') || '')));
					return r ? send(res, 200, r) : send(res, 404, { erro: 'nó não encontrado' });
				}
				case 'GET /api/mapa/impacto': {
					const { impactoNo } = await import('../graph/mapa.js');
					const prof = Math.min(6, Math.max(1, Number(url.searchParams.get('prof')) || 3));
					const r = await comGrafo((db) => impactoNo(db, ctx, String(url.searchParams.get('id') || ''), prof));
					return r ? send(res, 200, r) : send(res, 404, { erro: 'nó não encontrado' });
				}
				default:
					return send(res, 404, { erro: 'não existe' });
			}
		} catch (e) {
			send(res, e.status || 500, { erro: e.message });
		}
	});

	try {
		await new Promise((ok, ko) => {
			server.once('error', ko);
			server.listen(port, '127.0.0.1', ok);
		});
	} catch (e) {
		if (e.code === 'EADDRINUSE') throw new Error(`a porta ${port} está ocupada por outro programa — muda "ui.porta" na configuração ou usa --porta`);
		throw e;
	}
	fs.mkdirSync(ctx.dados, { recursive: true });
	fs.writeFileSync(ficheiroUi(ctx), JSON.stringify({ porta: port, token, pid: process.pid, projeto: ctx.cfg.projeto, desde: INICIO }, null, 2));

	const endereco = enderecoDe(port, token);
	say(`faststunt · ${ctx.cfg.projeto} · painel:\n  ${endereco}\n(Ctrl+C para fechar; "faststunt ui --fundo" deixa-o a correr sem janela)`);
	if (abrir) abrirBrowser(endereco);
	return { server, endereco, token };
}
