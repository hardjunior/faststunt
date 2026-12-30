// Canal de avisos do painel (Server-Sent Events): em vez de a página perguntar de
// tantos em tantos segundos, o servidor diz-lhe quando algo mudou.
//
// Em repouso não corre nada: as mudanças chegam pelo próprio sistema de ficheiros
// (fs.watch) ou por quem as fez (ferramentas, Docker, agendamento → avisar()).
// Os vigias só existem enquanto houver uma página ligada; a página desliga-se do
// canal quando fica escondida e volta a ligar-se (e recarrega) quando volta a ver-se.
//
// Cada mensagem é só { tipo, dados? }: a página vai buscar os dados às rotas de sempre.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { avisos } from '../avisos.js';

export const PAUSA = { git: 1500, ia: 15000, config: 400, runs: 400, ferramentas: 300, tarefas: 400, docker: 600, entender: 2000 };
const SEM_PAUSA = new Set(['docker-vivo']);
const BATIMENTO_MS = 30000;

// no git só contam estes (o resto de .git é o próprio git a trabalhar: objects, logs, locks)
const GIT_CONTA = /^(HEAD|index|packed-refs|MERGE_HEAD|REBASE_HEAD|CHERRY_PICK_HEAD|refs[\\/].*)$/;
// na árvore de trabalho: o que nunca interessa ao estado do git
const IGNORAR = /(^|[\\/])(node_modules|vendor|\.cache|__pycache__|\.venv)([\\/]|$)/;

/**
 * Classifica uma mudança vista na pasta do repositório: 'git' ou null.
 * rel é o caminho relativo à raiz do repo, como o fs.watch o dá.
 */
export function classificarRepo(rel, { ignorar = [] } = {}) {
	if (!rel) return null;
	const r = String(rel);
	if (r === '.git' || r.startsWith('.git\\') || r.startsWith('.git/')) {
		const dentro = r.slice(5);
		if (dentro.endsWith('.lock')) return null;
		return GIT_CONTA.test(dentro) ? 'git' : null;
	}
	if (IGNORAR.test(r)) return null;
	const n = r.replace(/\\/g, '/');
	if (ignorar.some((p) => n === p || n.startsWith(p + '/'))) return null;
	return 'git';
}

/** Junta avisos repetidos: um aviso por tipo a cada PAUSA[tipo] ms (o fs.watch do Windows dispara em dobro). */
export function criarJuntador(enviar, pausas = PAUSA) {
	const pendentes = new Map();
	const fn = (tipo, dados) => {
		if (SEM_PAUSA.has(tipo)) return enviar(tipo, dados);
		const p = pendentes.get(tipo);
		if (p) {
			p.dados = dados ?? p.dados;
			return;
		}
		const novo = { dados };
		novo.t = setTimeout(() => {
			pendentes.delete(tipo);
			enviar(tipo, novo.dados);
		}, pausas[tipo] ?? 400);
		pendentes.set(tipo, novo);
	};
	fn.limpar = () => {
		for (const p of pendentes.values()) clearTimeout(p.t);
		pendentes.clear();
	};
	return fn;
}

function vigiar(alvo, opcoes, aoMudar) {
	try {
		const w = fs.watch(alvo, opcoes, (_ev, nome) => aoMudar(nome ? String(nome) : ''));
		w.on('error', () => w.close());
		return w;
	} catch {
		return null; // pasta que não existe ou sistema sem suporte: fica sem esse vigia
	}
}

/**
 * Cria o canal. obterCtx() devolve a configuração atual; quando há páginas ligadas
 * ou deixa de haver, chama semPaginas()/comPaginas() (o Docker ao vivo usa-os).
 */
export function criarCanal({ obterCtx, pastasIa = () => [], semPaginas = () => {}, comPaginas = () => {}, antesDeEnviar = () => {} }) {
	const clientes = new Set();
	let vigias = [];
	let batimento = null;
	let ultimaLeituraGit = 0;

	const enviarJa = (tipo, dados) => {
		antesDeEnviar(tipo); // ex.: esquecer o que estava guardado antes de a página o pedir de novo
		const msg = `data: ${JSON.stringify(dados === undefined ? { tipo } : { tipo, dados })}\n\n`;
		for (const res of clientes) res.write(msg);
	};
	const avisar = criarJuntador(enviarJa);
	const ouvir = ({ tipo, dados }) => avisar(tipo, dados);

	function iniciarVigias() {
		const ctx = obterCtx();
		const repo = ctx.abs(ctx.cfg.codigo?.repo || '.');
		const dados = path.relative(repo, ctx.dados).replace(/\\/g, '/');
		const ignorar = dados && !dados.startsWith('..') ? [dados] : [];
		// o que o .gitignore exclui (logs, uploads, caches) não muda o estado do git: uma consulta ao abrir
		if (process.platform === 'win32' || process.platform === 'darwin')
			execFile('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { cwd: repo, windowsHide: true, timeout: 20000, maxBuffer: 16 << 20 }, (e, out) => {
				if (e) return;
				for (const p of String(out).split('\0').slice(0, 20000)) if (p) ignorar.push(p.replace(/\/$/, ''));
			});
		// git: no Windows e no macOS um só vigia recursivo cobre a árvore toda (barato);
		// no Linux o recursivo abre um vigia por pasta, por isso só se vigia o .git
		const recursivo = process.platform === 'win32' || process.platform === 'darwin';
		if (recursivo)
			vigias.push(
				vigiar(repo, { recursive: true, persistent: false }, (rel) => {
					if (!classificarRepo(rel, { ignorar })) return;
					// o "git status" da própria página reescreve o index: não é uma mudança
					if (/^\.git[\\/]index$/.test(rel) && Date.now() - ultimaLeituraGit < 3000) return;
					avisar('git');
				}),
			);
		else {
			vigias.push(vigiar(path.join(repo, '.git'), { persistent: false }, (n) => GIT_CONTA.test(n) && !(n === 'index' && Date.now() - ultimaLeituraGit < 3000) && avisar('git')));
			vigias.push(vigiar(path.join(repo, '.git', 'refs'), { recursive: true, persistent: false }, () => avisar('git')));
		}
		// execuções (backups, indexação, tarefas agendadas) e estado do backup
		// e o progresso das explicações do Entender (entender.json, escrito pelo "faststunt entender")
		vigias.push(
			vigiar(ctx.dados, { persistent: false }, (n) => {
				if (n === 'runs.jsonl' || n === 'backup-estado.json') avisar('runs');
				else if (n === 'entender.json') avisar('entender');
			}),
		);
		// configuração mudada à mão
		const nomeCfg = path.basename(ctx.file);
		vigias.push(vigiar(path.dirname(ctx.file), { persistent: false }, (n) => n === nomeCfg && avisar('config')));
		// conversas de IA (página Git)
		for (const p of pastasIa(ctx)) vigias.push(vigiar(p, { recursive: recursivo, persistent: false }, () => avisar('ia')));
		vigias = vigias.filter(Boolean);
		avisos.on('aviso', ouvir);
		batimento = setInterval(() => {
			for (const res of clientes) res.write(': ok\n\n');
		}, BATIMENTO_MS);
		batimento.unref();
	}

	function pararVigias() {
		for (const w of vigias) w.close();
		vigias = [];
		avisos.off('aviso', ouvir);
		clearInterval(batimento);
		avisar.limpar();
	}

	return {
		/** GET /api/eventos: fica aberto até a página se desligar. */
		ligar(req, res) {
			res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Content-Type-Options': 'nosniff' });
			res.write(': ligado\n\n');
			if (!clientes.size) {
				iniciarVigias();
				comPaginas();
			}
			clientes.add(res);
			req.on('close', () => {
				clientes.delete(res);
				if (!clientes.size) {
					pararVigias();
					semPaginas();
				}
			});
		},
		/** A rota do git chama isto antes de correr o git status (ver nota do index acima). */
		leituraGit() {
			ultimaLeituraGit = Date.now();
		},
		paginas: () => clientes.size,
		vigias: () => vigias.length,
		fechar() {
			for (const res of clientes) res.end();
			clientes.clear();
			pararVigias();
		},
	};
}
