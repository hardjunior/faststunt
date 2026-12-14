// Ferramentas do projeto: comandos definidos em "ferramentas.lista" no config,
// corridos pelo painel (página Ferramentas) ou por `faststunt ferramenta <id>`.
//
// Segurança:
// - só corre o que está no ficheiro de configuração; o painel não pode criar nem
//   alterar ferramentas (o PUT /api/config recusa mudanças em "ferramentas");
// - sem shell: o comando é uma lista de argumentos (spawn com shell:false);
// - os valores escolhidos na página são validados (lista fechada, padrão ou interruptor);
// - uma lista de opções pode vir de um comando ("opcoesDe"), também do config.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startRun, lastRuns } from '../runs.js';
import { avisar } from '../avisos.js';

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin/faststunt.js');
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TEXTO = /^[\w.@:/,+=-]{1,120}$/;
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

const OPCOES_VALIDADE = 5 * 60 * 1000;
const opcoesCache = new Map(); // chave -> { opcoes, erro, quando } | { promessa }

const aCorrer = new Map(); // id -> { runId, inicio, filho }
let fila = []; // [{ id, valores }] à espera (Correr todas)

/** Lista do config, com valores por omissão. Ignora (e assinala) entradas inválidas. */
export function lista(ctx) {
	const l = ctx.cfg.ferramentas?.lista || [];
	return l
		.filter((f) => f && ID.test(f.id || '') && Array.isArray(f.comando) && f.comando.length)
		.map((f) => ({
			id: f.id,
			nome: f.nome || f.id,
			grupo: f.grupo || 'Outras',
			descricao: f.descricao || '',
			comando: f.comando.map(String),
			cwd: f.cwd || '{repo}',
			avisoSe: Array.isArray(f.avisoSe) ? f.avisoSe.map(Number) : [],
			relatorio: f.relatorio || null,
			argumentos: Array.isArray(f.argumentos) ? f.argumentos : [],
			confirmar: f.confirmar || null,
			tempoMax: Math.min(Math.max(Number(f.tempoMax) || 600, 5), 7200),
			validar: !!f.validar,
		}));
}

/** Erros de forma em "ferramentas" (usado pelo validateConfig). */
export function errosFerramentas(raw) {
	const erros = [];
	const l = raw?.lista;
	if (l === undefined) return erros;
	if (!Array.isArray(l)) return ['ferramentas.lista tem de ser uma lista'];
	const ids = new Set();
	l.forEach((f, i) => {
		const onde = `ferramentas.lista[${i}]`;
		if (!f || typeof f !== 'object') return erros.push(`${onde} tem de ser um objeto`);
		if (!ID.test(f.id || '')) erros.push(`${onde}.id: minúsculas, dígitos e hífen (até 40)`);
		else if (ids.has(f.id)) erros.push(`${onde}.id repetido: ${f.id}`);
		ids.add(f.id);
		if (!Array.isArray(f.comando) || !f.comando.length || f.comando.some((c) => typeof c !== 'string')) erros.push(`${onde}.comando: lista de textos, ex. ["python", "tools/x.py"]`);
		for (const [j, a] of (f.argumentos || []).entries()) {
			if (!a || !/^[a-z][\w-]*$/i.test(a.nome || '')) erros.push(`${onde}.argumentos[${j}].nome inválido`);
			if (!['escolha', 'texto', 'interruptor'].includes(a?.tipo)) erros.push(`${onde}.argumentos[${j}].tipo: escolha, texto ou interruptor`);
			if (a?.tipo === 'escolha' && !a.opcoesDe && (!Array.isArray(a.opcoes) || !a.opcoes.length)) erros.push(`${onde}.argumentos[${j}].opcoes (ou opcoesDe) em falta`);
			if (a?.opcoesDe) {
				const od = a.opcoesDe;
				if (!Array.isArray(od.comando) || !od.comando.length || od.comando.some((c) => typeof c !== 'string')) erros.push(`${onde}.argumentos[${j}].opcoesDe.comando: lista de textos`);
				try {
					new RegExp(od.padrao || '.+');
				} catch {
					erros.push(`${onde}.argumentos[${j}].opcoesDe.padrao: expressão regular inválida`);
				}
			}
		}
	});
	return erros;
}

const subst = (ctx, s) =>
	String(s)
		.replaceAll('{raiz}', ctx.raiz)
		.replaceAll('{dados}', ctx.dados)
		.replaceAll('{repo}', ctx.abs(ctx.cfg.codigo?.repo || '.'));

/** "node" usa o Node do faststunt; "faststunt" usa o próprio faststunt (com o mesmo config). */
function resolver(ctx, partes) {
	let [cmd, ...args] = partes;
	if (cmd === 'node') cmd = process.execPath;
	else if (cmd === 'faststunt') {
		cmd = process.execPath;
		args = [BIN, ...args, '--config', ctx.file];
	}
	return { cmd, args };
}

const chaveOpcoes = (a) => JSON.stringify([a.opcoesDe.comando, a.opcoesDe.padrao || '', a.opcoesDe.cwd || '']);

/** Opções de um argumento: fixas (opcoes) ou as últimas lidas do comando (opcoesDe). */
function opcoesDo(a) {
	if (!a.opcoesDe) return (a.opcoes || []).map(String);
	return opcoesCache.get(chaveOpcoes(a))?.opcoes || [];
}

/** Corre os comandos "opcoesDe" que estejam por ler ou com mais de 5 min. Nunca lança. */
export async function prepararOpcoes(ctx, { forcar = false } = {}) {
	const pend = [];
	for (const f of lista(ctx))
		for (const a of f.argumentos) {
			if (!a.opcoesDe) continue;
			const k = chaveOpcoes(a);
			const c = opcoesCache.get(k);
			if (c?.promessa) pend.push(c.promessa);
			else if (forcar || !c || Date.now() - c.quando > OPCOES_VALIDADE) {
				const promessa = lerOpcoes(ctx, a.opcoesDe).then((r) => opcoesCache.set(k, { ...r, quando: Date.now() }));
				opcoesCache.set(k, { ...(c || {}), promessa });
				pend.push(promessa);
			}
		}
	await Promise.all(pend);
}

function lerOpcoes(ctx, od) {
	const { cmd, args } = resolver(ctx, od.comando.map((c) => subst(ctx, c)));
	const re = new RegExp(od.padrao || '^(.+)$');
	return new Promise((resolve) => {
		let saida = '';
		let filho;
		try {
			filho = spawn(cmd, args, { cwd: subst(ctx, od.cwd || '{repo}'), windowsHide: true, shell: false, env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' } });
		} catch (e) {
			return resolve({ opcoes: [], erro: e.message });
		}
		const tempo = setTimeout(() => filho.kill(), 30000);
		filho.stdout.on('data', (b) => (saida += b.toString('utf-8')));
		filho.on('error', (e) => (clearTimeout(tempo), resolve({ opcoes: [], erro: e.code === 'ENOENT' ? `comando não encontrado: ${od.comando[0]}` : e.message })));
		filho.on('close', () => {
			clearTimeout(tempo);
			const opcoes = [];
			for (const l of saida.replace(ANSI, '').split(/\r?\n/)) {
				const m = re.exec(l);
				const v = m && (m[1] ?? m[0]).trim();
				if (v && !opcoes.includes(v)) opcoes.push(v);
			}
			resolve({ opcoes, erro: opcoes.length ? null : 'o comando não devolveu opções' });
		});
	});
}

/** Comando final (cmd, args, cwd), com os valores escolhidos validados. Lança Error com texto para a pessoa. */
export function montar(ctx, f, valores = {}) {
	const extra = [];
	for (const a of f.argumentos) {
		let v = valores[a.nome];
		// um interruptor desligado de propósito (false) não volta ao padrão
		if (v === undefined || v === '' || (v === false && a.tipo !== 'interruptor')) v = a.padrao;
		if (v === undefined || v === '' || v === false || v === null) {
			if (a.obrigatorio) throw new Error(`Falta "${a.rotulo || a.nome}".`);
			continue;
		}
		if (a.tipo === 'interruptor') {
			if (v === true || v === 'true' || v === '1') extra.push(...String(a.forma || `--${a.nome}`).split(' '));
			continue;
		}
		v = String(v);
		if (a.tipo === 'escolha') {
			const ops = opcoesDo(a);
			if (!ops.length && a.opcoesDe) throw new Error(`Ainda não tenho a lista de "${a.rotulo || a.nome}". Tenta de novo daqui a pouco.`);
			if (!ops.includes(v)) throw new Error(`"${v}" não é uma opção de "${a.rotulo || a.nome}".`);
		}
		if (a.tipo === 'texto' && !(a.padraoValido ? new RegExp(a.padraoValido) : TEXTO).test(v))
			throw new Error(a.padraoValido ? `"${v}" não tem o formato de "${a.rotulo || a.nome}"${a.dica ? ` (${a.dica})` : ''}.` : `"${a.rotulo || a.nome}" só aceita letras, números e . _ - / : , + = @`);
		extra.push(...String(a.forma || `--${a.nome}={v}`).split(' ').map((p) => p.replaceAll('{v}', v)));
	}
	let partes = f.comando.map((c) => subst(ctx, c));
	const iArgs = partes.indexOf('{args}');
	partes = iArgs >= 0 ? [...partes.slice(0, iArgs), ...extra, ...partes.slice(iArgs + 1)] : [...partes, ...extra];
	return { ...resolver(ctx, partes), cwd: subst(ctx, f.cwd) };
}

/** O comando como se escreveria, para mostrar (e confirmar) antes de correr. */
export function textoComando(cmd, args) {
	const nos = path.basename(cmd) === path.basename(process.execPath);
	const a = nos && args[0] === BIN ? ['faststunt', ...args.slice(1).filter((x, i, l) => !(x === '--config' || l[i - 1] === '--config'))] : [nos ? 'node' : cmd, ...args];
	return a.map((x) => (/[\s"]/.test(x) ? `"${x.replaceAll('"', '\\"')}"` : x)).join(' ');
}

export async function previa(ctx, id, valores = {}) {
	const f = lista(ctx).find((x) => x.id === id);
	if (!f) throw new Error(`ferramenta desconhecida: ${id}`);
	await prepararOpcoes(ctx);
	const { cmd, args, cwd } = montar(ctx, f, valores);
	return { comando: textoComando(cmd, args), cwd };
}

function ultimos(ctx) {
	const m = new Map();
	for (const r of lastRuns(ctx.dados, 600)) if (r.tipo?.startsWith('ferramenta-') && !m.has(r.ferramenta)) m.set(r.ferramenta, r);
	return m;
}

export function listaComEstado(ctx) {
	const u = ultimos(ctx);
	return lista(ctx).map((f) => {
		const rel = f.relatorio ? subst(ctx, f.relatorio) : null;
		return {
			id: f.id,
			nome: f.nome,
			grupo: f.grupo,
			descricao: f.descricao,
			comando: f.comando.join(' '),
			argumentos: f.argumentos.map((a) => ({
				nome: a.nome,
				rotulo: a.rotulo || a.nome,
				tipo: a.tipo,
				opcoes: a.tipo === 'escolha' ? opcoesDo(a) : null,
				opcoesErro: a.opcoesDe ? opcoesCache.get(chaveOpcoes(a))?.erro || null : null,
				padrao: a.padrao ?? null,
				obrigatorio: !!a.obrigatorio,
				dica: a.dica || null,
				semConfirmar: !!a.semConfirmar,
			})),
			confirmar: f.confirmar,
			validar: f.validar,
			temRelatorio: !!(rel && fs.existsSync(rel)),
			ultimo: u.get(f.id) || null,
			aCorrer: aCorrer.has(f.id) ? { runId: aCorrer.get(f.id).runId, inicio: aCorrer.get(f.id).inicio } : null,
			naFila: fila.some((x) => x.id === f.id),
		};
	});
}

/** Corre uma ferramenta até ao fim. eco: também escreve na consola (CLI). */
export async function correrUma(ctx, id, valores = {}, { eco = false } = {}) {
	const f = lista(ctx).find((x) => x.id === id);
	if (!f) throw new Error(`ferramenta desconhecida: ${id}`);
	if (aCorrer.has(id)) throw new Error(`"${f.nome}" já está a correr.`);
	await prepararOpcoes(ctx);
	const { cmd, args, cwd } = montar(ctx, f, valores);
	const run = startRun(ctx.dados, `ferramenta-${id}`, { quiet: !eco });
	const inicio = new Date().toISOString();
	run.log(`$ ${textoComando(cmd, args)}`);
	run.log(`  (pasta: ${cwd})`);
	run.log('');
	return new Promise((resolve) => {
		let ultima = '';
		let resto = '';
		let acabou = false;
		const linha = (l) => {
			run.log(l);
			if (l.trim()) ultima = l.trim();
		};
		const escrever = (txt) => {
			resto += txt.replace(/\r\n?/g, '\n').replace(ANSI, '');
			const linhas = resto.split('\n');
			resto = linhas.pop(); // a última pode estar a meio
			linhas.forEach(linha);
		};
		let filho;
		try {
			filho = spawn(cmd, args, {
				cwd,
				windowsHide: true,
				shell: false,
				env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
			});
		} catch (e) {
			run.log(`Não consegui lançar: ${e.message}`);
			return resolve(run.end('erro', { ferramenta: id, nome: f.nome, codigo: null, resumo: e.message }));
		}
		aCorrer.set(id, { runId: run.id, inicio, filho });
		avisar('ferramentas');
		const tempo = setTimeout(() => {
			run.log(`\nTempo máximo (${f.tempoMax} s) esgotado: a parar.`);
			filho.kill();
		}, f.tempoMax * 1000);
		filho.stdout.on('data', (b) => escrever(b.toString('utf-8')));
		filho.stderr.on('data', (b) => escrever(b.toString('utf-8')));
		const fim = (codigo, erro) => {
			if (acabou) return;
			acabou = true;
			clearTimeout(tempo);
			if (resto) linha(resto);
			aCorrer.delete(id);
			avisar('ferramentas');
			if (erro) {
				const nao = erro.code === 'ENOENT';
				const msg = nao ? `Comando não encontrado: "${f.comando[0]}". Está instalado e no PATH?` : erro.message;
				run.log(msg);
				ultima = msg;
			}
			const estado = codigo === 0 ? 'ok' : f.avisoSe.includes(codigo) ? 'aviso' : 'erro';
			run.log(`\n— terminou com o código ${codigo ?? '(sem código)'}: ${estado === 'ok' ? 'em ordem' : estado === 'aviso' ? 'com pontos a ver' : 'falhou'}`);
			resolve(run.end(estado, { ferramenta: id, nome: f.nome, codigo, resumo: ultima.slice(0, 240) }));
		};
		filho.on('error', (e) => fim(null, e));
		filho.on('close', (code) => fim(code));
	});
}

/** Lança em segundo plano, pela ordem: [{ id, valores }]. Valida tudo antes de começar. */
export async function lancar(ctx, pedidos) {
	await prepararOpcoes(ctx);
	const ls = lista(ctx);
	for (const p of pedidos) {
		const f = ls.find((x) => x.id === p.id);
		if (!f) throw new Error(`ferramenta desconhecida: ${p.id}`);
		montar(ctx, f, p.valores || {}); // lança se um valor for inválido
	}
	const novos = pedidos.filter((p) => !aCorrer.has(p.id) && !fila.some((x) => x.id === p.id));
	const vazia = !fila.length;
	fila.push(...novos);
	if (novos.length) avisar('ferramentas');
	if (vazia) {
		(async () => {
			while (fila.length) {
				const p = fila[0];
				await correrUma(ctx, p.id, p.valores || {}).catch(() => {});
				fila = fila.filter((x) => x !== p);
			}
		})();
	}
	return { lancadas: novos.map((p) => p.id) };
}

export function parar(id) {
	fila = fila.filter((x) => x.id !== id);
	avisar('ferramentas');
	const a = aCorrer.get(id);
	if (!a) return false;
	a.filho.kill();
	return true;
}

/** Caminho do relatório HTML de uma ferramenta, se existir. */
export function relatorio(ctx, id) {
	const f = lista(ctx).find((x) => x.id === id);
	if (!f?.relatorio) return null;
	const p = subst(ctx, f.relatorio);
	return fs.existsSync(p) ? p : null;
}
