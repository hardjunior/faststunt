// Docker do projeto (docker compose na pasta "docker.pasta"): estado dos serviços,
// arrancar/parar/reiniciar/reconstruir, registo, comandos rápidos, consola e terminal.
//
// Segurança:
// - sem shell no anfitrião: cada comando é uma lista de argumentos (spawn shell:false);
// - o serviço tem de existir no compose da pasta configurada;
// - nunca há "down -v", "rm" nem "prune": nada que apague volumes (a base de dados);
// - comandos rápidos, consola livre, terminal e Docker Desktop só se definem no ficheiro;
// - a consola livre vem desligada ("docker.consolaLivre": true para a ligar) e corre
//   dentro do contentor (sh -lc), nunca no Windows.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { startRun } from '../runs.js';
import { avisar } from '../avisos.js';
import * as vivo from './aoVivo.js';

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SERVICO = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/;
const SHELL = /^[\w./-]{1,60}$/;
const PASTA_CONTENTOR = /^\/[\w./-]{0,200}$/;
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const FICHEIROS = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];
const DESKTOP_WIN = 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe';

export const ACOES = {
	arrancar: { nome: 'Arrancar', args: ['up', '-d'] },
	parar: { nome: 'Parar', args: ['stop'] },
	reiniciar: { nome: 'Reiniciar', args: ['restart'] },
	reconstruir: { nome: 'Reconstruir', args: ['up', '-d', '--build'] },
};

const emCurso = new Map(); // chave -> { runId, inicio, filho, nome }

// ------------------------------------------------------------------ configuração
export function cfgDocker(ctx) {
	const d = ctx.cfg.docker || {};
	return {
		pasta: d.pasta || ctx.cfg.backup?.composeDir || 'docker',
		desktop: d.desktop || '',
		arrancarNoInicio: !!d.arrancarNoInicio,
		ligacoes: Array.isArray(d.ligacoes) ? d.ligacoes.filter((l) => l && /^https?:\/\//i.test(l.url || '')) : [],
		terminal: d.terminal && typeof d.terminal === 'object' ? d.terminal : {},
		comandos: (Array.isArray(d.comandos) ? d.comandos : [])
			.filter((c) => c && ID.test(c.id || '') && SERVICO.test(c.servico || '') && Array.isArray(c.comando) && c.comando.length)
			.map((c) => ({ id: c.id, nome: c.nome || c.id, descricao: c.descricao || '', servico: c.servico, pasta: PASTA_CONTENTOR.test(c.pasta || '') ? c.pasta : '', comando: c.comando.map(String), confirmar: c.confirmar || null, tempoMax: Math.min(Math.max(Number(c.tempoMax) || 600, 5), 7200) })),
		consolaLivre: d.consolaLivre === true,
	};
}

/** Erros de forma em "docker" (usado pelo validateConfig). */
export function errosDocker(d) {
	const erros = [];
	if (d === undefined) return erros;
	if (!d || typeof d !== 'object' || Array.isArray(d)) return ['docker tem de ser um objeto'];
	for (const k of ['pasta', 'desktop']) if (d[k] !== undefined && typeof d[k] !== 'string') erros.push(`docker.${k} tem de ser texto`);
	for (const k of ['arrancarNoInicio', 'consolaLivre']) if (d[k] !== undefined && typeof d[k] !== 'boolean') erros.push(`docker.${k} tem de ser true ou false`);
	if (d.ligacoes !== undefined) {
		if (!Array.isArray(d.ligacoes)) erros.push('docker.ligacoes tem de ser uma lista');
		else d.ligacoes.forEach((l, i) => (!l || typeof l.nome !== 'string' || !/^https?:\/\/\S+$/i.test(l.url || '')) && erros.push(`docker.ligacoes[${i}]: { "nome": "...", "url": "http(s)://..." }`));
	}
	if (d.terminal !== undefined) {
		if (!d.terminal || typeof d.terminal !== 'object' || Array.isArray(d.terminal)) erros.push('docker.terminal tem de ser um objeto { "serviço": "bash" }');
		else for (const [s, sh] of Object.entries(d.terminal)) if (!SERVICO.test(s) || !SHELL.test(String(sh))) erros.push(`docker.terminal.${s}: nome de shell inválido`);
	}
	if (d.comandos !== undefined) {
		if (!Array.isArray(d.comandos)) erros.push('docker.comandos tem de ser uma lista');
		else {
			const ids = new Set();
			d.comandos.forEach((c, i) => {
				const onde = `docker.comandos[${i}]`;
				if (!c || typeof c !== 'object') return erros.push(`${onde} tem de ser um objeto`);
				if (!ID.test(c.id || '')) erros.push(`${onde}.id: minúsculas, dígitos e hífen (até 40)`);
				else if (ids.has(c.id)) erros.push(`${onde}.id repetido: ${c.id}`);
				ids.add(c.id);
				if (!SERVICO.test(c.servico || '')) erros.push(`${onde}.servico: o nome do serviço no compose`);
				if (c.pasta !== undefined && !PASTA_CONTENTOR.test(c.pasta)) erros.push(`${onde}.pasta: caminho absoluto dentro do contentor, ex. "/var/www/html"`);
				if (!Array.isArray(c.comando) || !c.comando.length || c.comando.some((x) => typeof x !== 'string')) erros.push(`${onde}.comando: lista de textos, ex. ["npm", "run", "build"]`);
			});
		}
	}
	return erros;
}

export function pastaDocker(ctx, pasta) {
	return ctx.abs(pasta || cfgDocker(ctx).pasta);
}

/** O ficheiro compose da pasta (ou null). */
export function ficheiroCompose(dir) {
	for (const f of FICHEIROS) if (fs.existsSync(path.join(dir, f))) return f;
	return null;
}

export function verificarPasta(ctx, pasta) {
	const dir = pastaDocker(ctx, pasta);
	if (!fs.existsSync(dir)) return { ok: false, pasta: dir, erro: 'a pasta não existe' };
	const f = ficheiroCompose(dir);
	return f ? { ok: true, pasta: dir, ficheiro: f } : { ok: false, pasta: dir, erro: `não encontrei ${FICHEIROS.join(', ')} nesta pasta` };
}

// ------------------------------------------------------------------ leitura
function exec(args, { cwd, timeout = 20000 } = {}) {
	return new Promise((resolve) => {
		execFile('docker', args, { cwd, windowsHide: true, timeout, maxBuffer: 16 << 20, env: { ...process.env, NO_COLOR: '1' } }, (e, out, err) =>
			resolve({ ok: !e, out: String(out || ''), err: String(err || e?.message || '').trim(), enoent: e?.code === 'ENOENT' }),
		);
	});
}

/** Saída de "docker compose ps --format json": uma linha JSON por contentor (compose ≥ 2.21) ou uma lista (versões antigas). */
export function lerPs(texto) {
	const t = String(texto || '').trim();
	if (!t) return [];
	let itens;
	if (t.startsWith('[')) itens = JSON.parse(t);
	else itens = t.split(/\r?\n/).filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l));
	return itens.map((c) => {
		const portas = (c.Publishers || [])
			.filter((p) => p.PublishedPort)
			.map((p) => ({ endereco: p.URL || '0.0.0.0', publicada: p.PublishedPort, alvo: p.TargetPort, protocolo: p.Protocol || 'tcp' }))
			.filter((p, i, l) => l.findIndex((q) => q.publicada === p.publicada && q.protocolo === p.protocolo) === i);
		return {
			servico: c.Service,
			contentor: c.Name || c.Names,
			estado: String(c.State || '').toLowerCase(),
			saude: String(c.Health || '').toLowerCase(),
			estadoTxt: c.Status || '',
			imagem: c.Image || '',
			portas,
		};
	});
}

/** Junta os serviços do compose (config --services) com os contentores que existem (ps). */
export function juntarServicos(nomes, ps) {
	const porServico = new Map(ps.map((c) => [c.servico, c]));
	const todos = [...new Set([...nomes, ...ps.map((c) => c.servico)])].filter(Boolean);
	return todos.map((s) => porServico.get(s) || { servico: s, contentor: '', estado: 'por criar', saude: '', estadoTxt: '', imagem: '', portas: [] });
}

// ------------------------------------------------------------------ guardados (menos processos)
// - motor: 60 s, ou até um aviso do Docker / uma ação acabar;
// - serviços do compose: enquanto o ficheiro compose e o .env da pasta não mudarem;
// - "compose ps" nunca se guarda (é o que muda).
const MOTOR_MS = 60000;
let motorGuardado = { t: 0, v: null };
let servicosGuardados = { chave: '', v: null };

export function esquecerDocker() {
	motorGuardado = { t: 0, v: null };
}

export async function motor({ fresco = false } = {}) {
	if (!fresco && motorGuardado.v && Date.now() - motorGuardado.t < MOTOR_MS) return motorGuardado.v;
	const r = await exec(['version', '--format', '{{.Server.Version}}'], { timeout: 10000 });
	let v;
	if (r.enoent) v = { ok: false, erro: 'O comando docker não está instalado ou não está no PATH.' };
	else if (!r.ok || !r.out.trim()) v = { ok: false, erro: 'O Docker não está a correr.' };
	else v = { ok: true, versao: r.out.trim() };
	motorGuardado = { t: Date.now(), v };
	return v;
}

/** Chave da cache dos serviços: pasta + data de alteração do compose e do .env. */
function chaveServicos(pasta, ficheiro) {
	const m = (f) => {
		try {
			return fs.statSync(path.join(pasta, f)).mtimeMs;
		} catch {
			return 0;
		}
	};
	return `${pasta}|${ficheiro}|${m(ficheiro)}|${m('.env')}`;
}

/** Nomes dos serviços (compose config --services), guardados enquanto os ficheiros não mudarem. */
async function nomesServicos(p) {
	const chave = chaveServicos(p.pasta, p.ficheiro);
	if (servicosGuardados.chave === chave) return servicosGuardados.v;
	const r = await exec(['compose', 'config', '--services'], { cwd: p.pasta });
	const v = r.ok ? { ok: true, nomes: r.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) } : { ok: false, enoent: r.enoent, erro: r.err.split('\n')[0] || 'o docker compose não leu o ficheiro' };
	if (v.ok) servicosGuardados = { chave, v };
	return v;
}

// ------------------------------------------------------------------ ao vivo (opcional)
export function ligarVivo(ctx) {
	const p = verificarPasta(ctx);
	if (!p.ok) throw new Error(`Pasta do Docker: ${p.erro} (${p.pasta}).`);
	return vivo.ligar(p.pasta, (tipo, dados) => {
		if (tipo === 'docker') esquecerDocker();
		avisar(tipo, dados);
	});
}
export const desligarVivo = () => vivo.desligar();
export const estadoVivo = () => vivo.estadoVivo();

export function caminhoDesktop(ctx) {
	const c = cfgDocker(ctx).desktop || (process.platform === 'win32' ? DESKTOP_WIN : '');
	return c ? { caminho: c, existe: fs.existsSync(c) } : null;
}

export async function estado(ctx, { fresco = false } = {}) {
	const c = cfgDocker(ctx);
	const p = verificarPasta(ctx);
	const m = await motor({ fresco });
	let servicos = [];
	let erro = null;
	if (m.ok && p.ok) {
		const [cfgR, psR] = await Promise.all([nomesServicos(p), exec(['compose', 'ps', '--all', '--format', 'json'], { cwd: p.pasta })]);
		if (!cfgR.ok) erro = cfgR.erro;
		// se o motor parou depois de guardado, o ps falha: deixa de confiar no guardado
		if (!psR.ok) esquecerDocker();
		try {
			servicos = juntarServicos(cfgR.ok ? cfgR.nomes : [], psR.ok ? lerPs(psR.out) : []);
		} catch (e) {
			erro = `não percebi a resposta do docker compose ps: ${e.message}`;
		}
	}
	return {
		motor: m,
		pasta: p,
		desktop: caminhoDesktop(ctx),
		servicos,
		erro,
		ligacoes: c.ligacoes,
		comandos: c.comandos.map(({ id, nome, descricao, servico, pasta, comando, confirmar }) => ({ id, nome, descricao, servico, pasta, comando: comando.join(' '), confirmar })),
		consolaLivre: c.consolaLivre,
		arrancarNoInicio: c.arrancarNoInicio,
		emCurso: [...emCurso].map(([chave, e]) => ({ chave, runId: e.runId, inicio: e.inicio, nome: e.nome })),
		vivo: vivo.estadoVivo(),
	};
}

async function servicosDe(ctx) {
	const p = verificarPasta(ctx);
	if (!p.ok) throw new Error(`Pasta do Docker: ${p.erro} (${p.pasta}).`);
	const r = await nomesServicos(p);
	if (!r.ok) throw new Error(r.enoent ? 'O comando docker não está instalado ou não está no PATH.' : r.erro);
	return { pasta: p.pasta, nomes: r.nomes };
}

async function validarServico(ctx, servico) {
	const s = await servicosDe(ctx);
	if (!SERVICO.test(servico || '') || !s.nomes.includes(servico)) throw new Error(`"${servico}" não é um serviço do compose (${s.nomes.join(', ')}).`);
	return s.pasta;
}

// ------------------------------------------------------------------ argumentos (puros, testados)
export function argsAcao(acao, servico) {
	const a = ACOES[acao];
	if (!a) throw new Error(`ação desconhecida: ${acao}`);
	if (servico !== undefined && servico !== null && servico !== '' && !SERVICO.test(servico)) throw new Error('nome de serviço inválido');
	return ['compose', ...a.args, ...(servico ? [servico] : [])];
}

export function argsComando(c) {
	return ['compose', 'exec', '-T', ...(c.pasta ? ['-w', c.pasta] : []), c.servico, ...c.comando];
}

export function argsConsola(servico, texto) {
	const t = String(texto || '').trim();
	if (!t) throw new Error('Escreve o comando a correr.');
	if (t.length > 2000) throw new Error('O comando é demasiado comprido (máximo 2000 caracteres).');
	if (/[\r\n\0]/.test(t)) throw new Error('Um comando de cada vez, numa só linha.');
	return ['compose', 'exec', '-T', servico, 'sh', '-lc', t];
}

export function shellDe(ctx, servico) {
	const sh = String(cfgDocker(ctx).terminal[servico] || 'bash');
	if (!SHELL.test(sh)) throw new Error(`docker.terminal.${servico}: nome de shell inválido`);
	return sh;
}

// ------------------------------------------------------------------ execução com registo no histórico
function correr(ctx, chave, nome, args, { cwd, tempoMax = 600, eco = false } = {}) {
	if (emCurso.has(chave)) throw new Error(`«${emCurso.get(chave).nome}» ainda está a correr.`);
	const run = startRun(ctx.dados, chave.startsWith('acao') ? 'docker-acao' : chave.startsWith('consola') ? 'docker-consola' : 'docker-comando', { quiet: !eco });
	const inicio = new Date().toISOString();
	run.log(`$ docker ${args.map((x) => (/[\s"]/.test(x) ? `"${x.replaceAll('"', '\\"')}"` : x)).join(' ')}`);
	run.log(`  (pasta: ${cwd})`);
	run.log('');
	const fim = new Promise((resolve) => {
		let resto = '';
		let ultima = '';
		let acabou = false;
		const linha = (l) => {
			run.log(l);
			if (l.trim()) ultima = l.trim();
		};
		const escrever = (txt) => {
			resto += txt.replace(/\r\n?/g, '\n').replace(ANSI, '');
			const ls = resto.split('\n');
			resto = ls.pop();
			ls.forEach(linha);
		};
		let filho;
		try {
			filho = spawn('docker', args, { cwd, windowsHide: true, shell: false, env: { ...process.env, NO_COLOR: '1', COMPOSE_ANSI: 'never', COMPOSE_PROGRESS: 'plain' } });
		} catch (e) {
			run.log(`Não consegui lançar: ${e.message}`);
			return resolve(run.end('erro', { nome, codigo: null, resumo: e.message }));
		}
		emCurso.set(chave, { runId: run.id, inicio, filho, nome });
		avisar('docker');
		const tempo = setTimeout(() => {
			run.log(`\nTempo máximo (${tempoMax} s) esgotado: a parar.`);
			filho.kill();
		}, tempoMax * 1000);
		filho.stdout.on('data', (b) => escrever(b.toString('utf-8')));
		filho.stderr.on('data', (b) => escrever(b.toString('utf-8')));
		const terminar = (codigo, erro) => {
			if (acabou) return;
			acabou = true;
			clearTimeout(tempo);
			if (resto) linha(resto);
			emCurso.delete(chave);
			esquecerDocker();
			avisar('docker');
			if (erro) linha(erro.code === 'ENOENT' ? 'O comando docker não está instalado ou não está no PATH.' : erro.message);
			const est = codigo === 0 ? 'ok' : 'erro';
			run.log(`\n— terminou com o código ${codigo ?? '(sem código)'}: ${est === 'ok' ? 'em ordem' : 'falhou'}`);
			resolve(run.end(est, { nome, codigo, resumo: ultima.slice(0, 240) }));
		};
		filho.on('error', (e) => terminar(null, e));
		filho.on('close', (code) => terminar(code));
	});
	return { runId: run.id, inicio, fim };
}

/** arrancar | parar | reiniciar | reconstruir, de um serviço ou de todos. Uma ação de cada vez. */
export async function acao(ctx, nomeAcao, servico, { eco = false } = {}) {
	const args = argsAcao(nomeAcao, servico);
	const cwd = servico ? await validarServico(ctx, servico) : (await servicosDe(ctx)).pasta;
	const ocupada = [...emCurso.keys()].find((k) => k.startsWith('acao'));
	if (ocupada) throw new Error(`Espera que «${emCurso.get(ocupada).nome}» acabe.`);
	const nome = `${ACOES[nomeAcao].nome} ${servico || 'todos os serviços'}`;
	return correr(ctx, `acao:${nomeAcao}:${servico || '*'}`, nome, args, { cwd, tempoMax: nomeAcao === 'reconstruir' ? 3600 : 600, eco });
}

export async function comando(ctx, id) {
	const c = cfgDocker(ctx).comandos.find((x) => x.id === id);
	if (!c) throw new Error(`comando desconhecido: ${id}`);
	const cwd = await validarServico(ctx, c.servico);
	return correr(ctx, `comando:${id}`, c.nome, argsComando(c), { cwd, tempoMax: c.tempoMax });
}

export async function consola(ctx, servico, texto) {
	if (!cfgDocker(ctx).consolaLivre) throw new Error('A consola livre está desligada. Para a usar, põe "docker.consolaLivre": true no ficheiro de configuração.');
	const args = argsConsola(servico, texto);
	const cwd = await validarServico(ctx, servico);
	return correr(ctx, `consola:${servico}`, `Consola ${servico}`, args, { cwd, tempoMax: 600 });
}

export function pararExecucao(chave) {
	const e = emCurso.get(chave);
	if (!e) return false;
	e.filho.kill();
	return true;
}

/** As últimas linhas do registo de um serviço. */
export async function registo(ctx, servico, linhas = 200) {
	const cwd = await validarServico(ctx, servico);
	const n = Math.min(Math.max(Number(linhas) || 200, 10), 2000);
	const r = await exec(['compose', 'logs', '--no-color', '--timestamps', '--tail', String(n), servico], { cwd, timeout: 30000 });
	const texto = (r.out + (r.err && !r.ok ? `\n${r.err}` : '')).replace(ANSI, '');
	return { linhas: texto.split(/\r?\n/).filter((l, i, a) => l || i < a.length - 1) };
}

/** Comando para abrir um terminal interativo dentro do serviço. */
export function argsTerminal(pasta, servico, shell) {
	return { cwd: pasta, args: ['compose', 'exec', servico, shell], texto: `docker compose exec ${servico} ${shell}` };
}

/** Abre uma janela de terminal (Windows Terminal, ou a consola clássica) já dentro do contentor. */
export async function terminal(ctx, servico) {
	const pasta = await validarServico(ctx, servico);
	const t = argsTerminal(pasta, servico, shellDe(ctx, servico));
	if (process.platform !== 'win32') return { aberto: false, comando: `cd "${pasta}" && ${t.texto}` };
	// a linha de comando do terminal é lida pelo próprio terminal (o ";" separa separadores no Windows Terminal,
	// "& | < > ^ %" são do cmd): uma pasta com estes caracteres não segue para lá
	if (/[;&|<>^%"!]/.test(pasta)) throw new Error('A pasta do Docker tem caracteres que o terminal não aceita (; & | < > ^ % " !). Muda a pasta para abrir o terminal daqui.');
	const wt = await new Promise((r) => execFile('where', ['wt.exe'], { windowsHide: true }, (e) => r(!e)));
	// janela visível de propósito: o terminal que a pessoa pediu
	if (wt) spawn('wt.exe', ['-w', 'new', '--title', `${servico} · faststunt`, '-d', pasta, 'docker', ...t.args], { detached: true, stdio: 'ignore' }).unref();
	else {
		// sem Windows Terminal: "start" do cmd abre a consola clássica (serviço, shell e pasta já validados)
		// janela visível de propósito
		spawn('cmd.exe', ['/c', `start "${servico}" /D "${pasta}" docker ${t.args.join(' ')}`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
	}
	return { aberto: true, comando: t.texto };
}

/** Abre o Docker Desktop (Windows) e, com esperar, aguarda até o motor responder. */
export async function abrirDesktop(ctx, { esperar = 0 } = {}) {
	const d = caminhoDesktop(ctx);
	if (!d) throw new Error('Não sei onde está o Docker Desktop neste sistema: indica-o em "docker.desktop" no ficheiro de configuração.');
	if (!d.existe) throw new Error(`Não encontrei o Docker Desktop em ${d.caminho}. Se está noutro sítio, indica-o em "docker.desktop" no ficheiro de configuração.`);
	spawn(d.caminho, [], { detached: true, stdio: 'ignore' }).unref(); // janela visível de propósito: o Docker Desktop
	for (let t = 0; t < esperar; t += 3) {
		await new Promise((r) => setTimeout(r, 3000));
		if ((await motor({ fresco: true })).ok) return { aberto: true, pronto: true };
	}
	return { aberto: true, pronto: false };
}

/** Para o arranque do dia: liga o motor (se preciso) e arranca os serviços. */
export async function arrancarTudo(ctx, log = console.log) {
	const p = verificarPasta(ctx);
	if (!p.ok) return log(`[AVISO] docker: ${p.erro} (${p.pasta})`), false;
	if (!(await motor({ fresco: true })).ok) {
		if (process.platform !== 'win32') return log('[AVISO] docker: o motor não está a correr'), false;
		log('[..] a abrir o Docker Desktop (até 2 min)…');
		try {
			const r = await abrirDesktop(ctx, { esperar: 120 });
			if (!r.pronto) return log('[AVISO] docker: o Docker Desktop ainda não respondeu; arranca os serviços na página Docker'), false;
		} catch (e) {
			return log(`[AVISO] docker: ${e.message}`), false;
		}
	}
	const { fim } = await acao(ctx, 'arrancar');
	const r = await fim;
	log(r.estado === 'ok' ? '[OK] docker: serviços arrancados' : `[AVISO] docker compose up devolveu ${r.codigo}: ${r.resumo}`);
	return r.estado === 'ok';
}
