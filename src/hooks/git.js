// Hooks do git: depois de commit, merge, checkout e rebase/amend o grafo
// atualiza-se (incremental, ~ms) e o RAG reindexa em segundo plano.
// Os hooks NUNCA falham a operação do git (terminam sempre com 0) e são
// escritos num bloco marcado, para conviver com hooks que já existam.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildGraph } from '../graph/build.js';
import { startRun } from '../runs.js';

export const HOOKS = ['post-commit', 'post-merge', 'post-checkout', 'post-rewrite'];
const INI = '# >>> faststunt (gerido por "faststunt hooks"; não editar entre as marcas)';
const FIM = '# <<< faststunt';

// a pasta dos hooks não muda enquanto o painel corre: um "git rev-parse" por repositório
const pastas = new Map();

function hooksDir(ctx) {
	const repo = ctx.abs(ctx.cfg.codigo.repo || '.');
	if (pastas.has(repo)) return pastas.get(repo);
	let dir;
	try {
		dir = execFileSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: repo, encoding: 'utf-8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	} catch {
		throw new Error(`${repo} não é um repositório git (codigo.repo no config)`);
	}
	pastas.set(repo, path.resolve(repo, dir));
	return pastas.get(repo);
}

const fwd = (p) => p.replace(/\\/g, '/');

function bloco(ctx, hook) {
	const bin = fwd(fileURLToPath(new URL('../../bin/faststunt.js', import.meta.url)));
	return [INI, `"${fwd(process.execPath)}" "${bin}" hook ${hook} --config "${fwd(ctx.file)}" "$@" || true`, FIM].join('\n');
}

function tirarBloco(txt) {
	const re = new RegExp(`\\n?${INI.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${FIM}\\n?`, 'g');
	return txt.replace(re, '\n');
}

export function instalar(ctx, log = console.log) {
	const dir = hooksDir(ctx);
	fs.mkdirSync(dir, { recursive: true });
	for (const h of HOOKS) {
		const f = path.join(dir, h);
		const atual = fs.existsSync(f) ? fs.readFileSync(f, 'utf-8') : '';
		let novo;
		if (!atual.trim()) novo = `#!/bin/sh\n${bloco(ctx, h)}\n`;
		else novo = tirarBloco(atual).replace(/\s*$/, '\n') + bloco(ctx, h) + '\n';
		fs.writeFileSync(f, novo.replace(/\r\n/g, '\n'), { mode: 0o755 });
		log(`[hooks] ${h}: ${atual.trim() ? 'bloco faststunt atualizado (conteúdo existente mantido)' : 'criado'}`);
	}
	log(`[hooks] instalados em ${dir}`);
}

export function remover(ctx, log = console.log) {
	const dir = hooksDir(ctx);
	for (const h of HOOKS) {
		const f = path.join(dir, h);
		if (!fs.existsSync(f)) continue;
		const resto = tirarBloco(fs.readFileSync(f, 'utf-8'));
		if (!resto.replace('#!/bin/sh', '').trim()) {
			fs.rmSync(f);
			log(`[hooks] ${h}: removido`);
		} else {
			fs.writeFileSync(f, resto);
			log(`[hooks] ${h}: bloco faststunt removido (resto mantido)`);
		}
	}
}

export function estado(ctx) {
	const dir = hooksDir(ctx);
	return HOOKS.map((h) => {
		const f = path.join(dir, h);
		if (!fs.existsSync(f)) return { hook: h, estado: 'não instalado' };
		return { hook: h, estado: fs.readFileSync(f, 'utf-8').includes(INI) ? 'instalado' : 'existe sem faststunt' };
	});
}

/** Corre dentro do hook. Sempre 0: um erro aqui não pode bloquear o git. */
export async function correrHook(ctx, nome, args) {
	// post-checkout de ficheiro (git checkout -- f): 3.º argumento = 0. Não muda o HEAD,
	// mas pode mudar ficheiros: o grafo é barato, por isso corre na mesma.
	const run = startRun(ctx.dados, `hook-${nome}`, { quiet: true });
	try {
		const st = await buildGraph(ctx, { log: run.log });
		const msg = `[faststunt] grafo: ${st.reanalisados} ficheiro(s) em ${st.ms} ms`;
		run.log(msg);
		console.log(msg);
		if (ctx.cfg.rag.ativo && ctx.cfg.hooks.ragEmSegundoPlano && (st.reanalisados || st.removidos || nome !== 'post-checkout')) {
			const { lancarEmFundo } = await import('../rag/index.js');
			lancarEmFundo(ctx, null, false);
		}
		run.end('ok', { args, ...st });
	} catch (e) {
		run.log(`erro: ${e.message}`);
		run.end('erro');
		console.log(`[faststunt] hook ${nome} falhou (git não foi afetado): ${e.message}`);
	}
	return 0;
}
