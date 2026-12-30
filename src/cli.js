// faststunt — interface de linha de comandos.
// Códigos de saída: 0 ok · 1 erro · 2 não encontrado · 3 sem configuração
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';

const VALUE_FLAGS = new Set(['config', 'colecao', 'modo', 'porta', 'n', 'profundidade', 'adaptador', 'ficheiros', 'limite']);

export function parseArgs(argv) {
	const pos = [];
	const fl = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--') {
			pos.push(...argv.slice(i + 1));
			break;
		}
		if (a.startsWith('--') || (a.length === 2 && a[0] === '-' && /[a-z]/i.test(a[1]))) {
			const body = a.replace(/^--?/, '');
			const eq = body.indexOf('=');
			if (eq !== -1) fl[body.slice(0, eq)] = body.slice(eq + 1);
			else if (VALUE_FLAGS.has(body) && i + 1 < argv.length) fl[body] = argv[++i];
			else fl[body] = true;
		} else pos.push(a);
	}
	return { pos, fl };
}

const HELP = `faststunt — mapa de código, RAG, backup e hooks para projetos PHP

Uso: faststunt                  abre o painel (de qualquer pasta: lembra-se do último projeto)
     faststunt <comando> [argumentos] [--json] [--config <ficheiro>]

Projeto
  init [--adaptador php-mvc]     cria faststunt.config.json e instala os hooks do git
  doctor                        verifica Node, git, Chroma, Ollama, destinos do backup
  start                         arranque: grafo + RAG (em fundo) + relatório + painel
  ui [--fundo] [--sem-abrir]    painel (backup, agendamento, mapa 3D) em http://127.0.0.1
     [--parar] [--novo-codigo]  reaproveita o servidor se já estiver a correr

Recorte de código (sem ler ficheiros inteiros)
  mapa <ficheiro|pasta>         métodos com linhas e tokens (pasta: peso por ficheiro)
  metodo <ficheiro> <m> [...]   imprime o(s) método(s) [--skeleton] [--no-doc]
  grep <regex> [pasta]          métodos cujo nome ou corpo casa o padrão

Grafo
  grafo [--force]               atualiza o grafo (incremental)
  onde <nome>                   onde está definido (classe, método, rota)
  quem-chama <Classe::m|m|Classe|tabela:x|view:x> [--certos]
  chama <Classe::m|Classe>      o que esse método/classe chama
  rota <nome|/caminho>          rota -> controller -> models -> tabelas -> views
  impacto <Classe|Classe::m|tabela:x> [--profundidade 3]
  relatorio                     gera GRAPH_REPORT.md (hubs, rotas partidas, ...)
  entender [--force] [--limite N]  explicações em linguagem simples (Ollama local) para a página Entender

RAG (Chroma + Ollama)
  indexar [--colecao X] [--force] [--fundo]
  perguntar "<texto>" [--colecao X] [--n 5]

Backup e agendamento
  backup [--modo rapido|completo] [--simular] [--sem-sync] [--sem-preflight]
  agendar [--mostrar|--aplicar|--remover]   tarefas no Agendador do Windows

Hooks do git
  hooks instalar|remover|estado

Docker (o docker compose da pasta "docker.pasta")
  docker [estado]               motor, serviços, estado e portas
  docker arrancar|parar|reiniciar|reconstruir [serviço]
                                (arrancar sem serviço abre o Docker Desktop se for preciso)
  docker registo <serviço> [--linhas 200]
  docker desktop                abre o Docker Desktop e espera que responda

Ferramentas (as do projeto, definidas em "ferramentas" no config)
  ferramentas                   lista as ferramentas e o último resultado de cada uma
  ferramenta <id> [--chave=valor]  corre uma ferramenta (o resultado vai para o histórico)
  seguranca [--todos]           injeção, acessos, senhas no código, robôs… (0 em ordem · 1 com pontos a ver · 2 falhou)
  projetos [--atualizar]        o estado de todos os projetos de que o faststunt cuida (--atualizar verifica-os de novo)
  pontos [--todos]              o que há por corrigir em todo o projeto (0 em ordem · 1 com pontos a ver · 2 falhou)
  ambiente --container <nome> --url <endereço>  o ambiente está de pé? (containers a correr e saudáveis, sites a responder)
  sintaxe --js <pasta> --php <pasta> [--docker <container> --docker-dir <dir>] [--php-bin php]
                                erros de sintaxe em JS (node --check) e PHP (php -l)
`;

function ctxFrom(fl) {
	return loadConfig(fl.config || null);
}

/** Lê todas as origens de um projeto, com o mapa do código em dia. */
async function juntarPontos(ctx, so = null) {
	const { recolher } = await import('./pontos/pontos.js');
	const { buildGraph } = await import('./graph/build.js');
	const { openGraph } = await import('./graph/store.js');
	await buildGraph(ctx, { log: () => {} });
	return recolher(ctx, async (fn) => {
		const db = openGraph(ctx.dados);
		try {
			return await fn(db);
		} finally {
			db.close();
		}
	}, { so });
}

function emit(fl, data, lines) {
	if (fl.json) console.log(JSON.stringify(data, null, 2));
	else for (const l of lines) console.log(l);
}

export async function main(argv) {
	const { pos, fl } = parseArgs(argv);
	let cmd = pos.shift();
	// "faststunt" sozinho abre o painel (em segundo plano), de qualquer pasta
	if (!cmd && !fl.help && !fl.h) {
		try {
			ctxFrom(fl);
			cmd = 'ui';
			fl.fundo = true;
		} catch {
			/* sem projeto conhecido: mostra a ajuda */
		}
	}
	if (!cmd || cmd === 'help' || fl.help || fl.h) {
		console.log(HELP);
		return 0;
	}

	switch (cmd) {
		// ------------------------------------------------------------ projeto
		case 'init': {
			const { init } = await import('./init.js');
			return init(process.cwd(), fl);
		}
		case 'doctor': {
			const { doctor } = await import('./doctor.js');
			const r = await doctor(ctxFrom(fl));
			emit(fl, r, r.map((c) => `${c.ok ? '[OK]   ' : c.aviso ? '[AVISO]' : '[ERRO] '} ${c.nome}: ${c.detalhe}${c.dica ? `\n          -> ${c.dica}` : ''}`));
			return r.some((c) => !c.ok && !c.aviso) ? 1 : 0;
		}
		case 'start': {
			const { start } = await import('./start.js');
			return start(ctxFrom(fl), fl);
		}
		case 'ui': {
			const { startUi } = await import('./ui/server.js');
			const r = await startUi(ctxFrom(fl), { porta: fl.porta ? Number(fl.porta) : undefined, abrir: !fl['sem-abrir'], fundo: !!fl.fundo, parar: !!fl.parar, novoCodigo: !!fl['novo-codigo'] });
			if (r.server) return new Promise(() => {}); // este processo é o servidor: fica a correr
			return r.ok === false ? 1 : 0; // já havia um a correr / lançado em segundo plano / parado
		}

		// ------------------------------------------------------- recorte php
		case 'mapa':
		case 'map':
		case 'metodo':
		case 'extract':
		case 'grep':
			return extractCmd(cmd, pos, fl);

		// -------------------------------------------------------------- grafo
		case 'grafo':
		case 'build': {
			const { buildGraph } = await import('./graph/build.js');
			const r = await buildGraph(ctxFrom(fl), { force: !!fl.force, log: fl.json ? () => {} : console.log });
			if (fl.json) console.log(JSON.stringify(r, null, 2));
			return r.erros ? 1 : 0;
		}
		case 'entender': {
			const ctx = ctxFrom(fl);
			const { acquireLock, startRun } = await import('./runs.js');
			const soltar = acquireLock(ctx.dados, 'entender');
			if (!soltar) {
				console.error('As explicações já estão a ser geradas noutro processo.');
				return 1;
			}
			const run = startRun(ctx.dados, 'entender', { quiet: !!fl.silencioso });
			try {
				const { gerarExplicacoes } = await import('./entender/entender.js');
				const { buildGraph } = await import('./graph/build.js');
				const { openGraph } = await import('./graph/store.js');
				const { dadosMapa } = await import('./graph/mapa.js');
				const abrir = async () => {
					await buildGraph(ctx, { log: () => {} });
					const db = openGraph(ctx.dados);
					return { db, mapa: dadosMapa(db, ctx), fechar: () => db.close() };
				};
				const r = await gerarExplicacoes(ctx, abrir, { force: !!fl.force, log: run.log, limite: fl.limite ? Number(fl.limite) : Infinity });
				run.end(r.falhas ? 'aviso' : 'ok', r);
				return 0;
			} catch (e) {
				run.log(`[ERRO] ${e.message}`);
				run.end('erro', { erro: e.message });
				return 1;
			} finally {
				soltar();
			}
		}
		case 'onde':
		case 'def':
		case 'quem-chama':
		case 'callers':
		case 'chama':
		case 'callees':
		case 'rota':
		case 'impacto':
		case 'relatorio':
		case 'report':
			return graphCmd(cmd, pos, fl);

		// ---------------------------------------------------------------- rag
		case 'indexar':
		case 'index': {
			const { indexar } = await import('./rag/index.js');
			return indexar(ctxFrom(fl), { colecao: fl.colecao, force: !!fl.force, fundo: !!fl.fundo, quiet: !!fl.silencioso });
		}
		case 'perguntar':
		case 'query': {
			const { perguntar } = await import('./rag/query.js');
			const texto = pos.join(' ');
			if (!texto) throw new Error('perguntar precisa de um texto');
			const r = await perguntar(ctxFrom(fl), texto, { colecao: fl.colecao, n: fl.n ? Number(fl.n) : 5 });
			emit(fl, r, r.flatMap((x, i) => [`#${i + 1}  ${x.fonte}  (distância ${x.distancia.toFixed(3)})`, x.texto.slice(0, 600), '']));
			return r.length ? 0 : 2;
		}

		// ------------------------------------------------------------- backup
		case 'backup': {
			const { runBackup } = await import('./backup/run.js');
			const r = await runBackup(ctxFrom(fl), { modo: fl.modo || 'rapido', simular: !!fl.simular, quiet: !!fl.silencioso, semSync: !!fl['sem-sync'], semPreflight: !!fl['sem-preflight'] });
			return r.estado === 'ok' || r.estado === 'sem-alteracoes' || r.estado === 'simulado' ? 0 : 1;
		}
		case 'agendar': {
			const sched = await import('./schedule/windows.js');
			const ctx = ctxFrom(fl);
			if (fl.aplicar) {
				const r = sched.aplicar(ctx);
				emit(fl, r, r.map((t) => `${t.ok ? '[OK]  ' : '[ERRO]'} ${t.acao} ${t.tarefa}${t.erro ? ' — ' + t.erro : ''}`));
				return r.every((t) => t.ok) ? 0 : 1;
			}
			if (fl.remover) {
				const r = sched.removerTodas(ctx);
				emit(fl, r, r.map((t) => `${t.ok ? '[OK]  ' : '[--]  '} remover ${t.tarefa}`));
				return 0;
			}
			const r = sched.planear(ctx);
			emit(fl, r, r.map((t) => (t.ativo ? `${t.tarefa}: ${t.descricao}\n  ${t.comando}` : `${t.tarefa}: desligada`)));
			return 0;
		}

		// -------------------------------------------------------------- hooks
		case 'hooks': {
			const hooks = await import('./hooks/git.js');
			const ctx = ctxFrom(fl);
			const sub = pos[0] || 'estado';
			if (sub === 'instalar') hooks.instalar(ctx, console.log);
			else if (sub === 'remover') hooks.remover(ctx, console.log);
			else {
				const r = hooks.estado(ctx);
				emit(fl, r, r.map((h) => `${h.hook}: ${h.estado}`));
			}
			return 0;
		}
		case 'hook': {
			const { correrHook } = await import('./hooks/git.js');
			return correrHook(ctxFrom(fl), pos[0], pos.slice(1));
		}

		// --------------------------------------------------------- ferramentas
		case 'sintaxe': {
			// --js e --php repetem-se: lidos à mão (o parseArgs guarda só o último)
			const o = { js: [], php: [] };
			for (let i = 1; i < argv.length; i++) {
				const [k, v] = argv[i].includes('=') ? argv[i].split(/=(.*)/s) : [argv[i], argv[i + 1]];
				const usaProx = !argv[i].includes('=');
				if (k === '--js') o.js.push(v);
				else if (k === '--php') o.php.push(v);
				else if (k === '--docker') o.docker = v;
				else if (k === '--docker-dir') o.dockerDir = v;
				else if (k === '--php-bin') o.phpBin = v;
				else continue;
				if (usaProx) i++;
			}
			const { sintaxe } = await import('./ferramentas/sintaxe.js');
			return sintaxe({ raiz: process.cwd(), ...o });
		}
		case 'projetos': {
			const { projetos } = await import('./projetos.js');
			let atual = null;
			try {
				atual = ctxFrom(fl);
			} catch {
				/* fora de um projeto: mostra os que conhece */
			}
			if (fl.atualizar) for (const x of projetos(atual)) {
				if (x.erro) continue;
				try {
					await juntarPontos(loadConfig(x.config), ['raias', 'seguranca']);
				} catch (e) {
					console.error(`[ERRO] ${x.nome}: ${e.message}`);
				}
			}
			const xs = projetos(atual);
			emit(fl, xs, xs.length ? xs.map((x) => `${x.nome}: ${x.erro ? `não se conseguiu ler (${x.erro})` : x.porVer ? 'segurança por verificar' : `segurança ${x.conta.seguranca.alta} a ver primeiro, ${x.conta.seguranca.media} médios, ${x.conta.seguranca.baixa} pequenos · ${x.conta.abertos} em aberto no total`}  (${x.pasta})`) : ['Ainda nenhum. Corre "faststunt init" na pasta de um projeto.']);
			return xs.some((x) => x.conta?.seguranca.alta) ? 1 : 0;
		}
		case 'seguranca':
		case 'pontos': {
			const ctx = ctxFrom(fl);
			const p = await import('./pontos/pontos.js');
			(await import('./projetos.js')).registar(ctx);
			const r = await juntarPontos(ctx, cmd === 'seguranca' ? ['raias', 'seguranca'] : null);
			if (cmd === 'seguranca') {
				emit(fl, { ...r.seguranca, pontos: r.pontos.filter((x) => x.risco), conta: r.conta.seguranca, erros: r.erros }, p.textoSeguranca(r, { todos: !!fl.todos }));
				return p.codigoSeguranca(r);
			}
			emit(fl, r, p.textoConsola(r, { todos: !!fl.todos }));
			return p.codigoSaida(r);
		}
		case 'ambiente': {
			const o = { containers: [], urls: [] };
			for (let i = 1; i < argv.length; i++) {
				const [k, v] = argv[i].includes('=') ? argv[i].split(/=(.*)/s) : [argv[i], argv[i + 1]];
				if (k === '--container') o.containers.push(v);
				else if (k === '--url') o.urls.push(v);
				else continue;
				if (!argv[i].includes('=')) i++;
			}
			const { ambiente } = await import('./ferramentas/ambiente.js');
			return ambiente(o);
		}
		case 'docker': {
			const d = await import('./docker/compose.js');
			const ctx = ctxFrom(fl);
			const sub = pos[0] || 'estado';
			if (sub === 'estado') {
				const e = await d.estado(ctx);
				const linhas = [`Motor: ${e.motor.ok ? `a correr (${e.motor.versao})` : e.motor.erro}`, `Pasta: ${e.pasta.pasta}${e.pasta.ok ? ` (${e.pasta.ficheiro})` : ` — ${e.pasta.erro}`}`];
				if (e.erro) linhas.push(`[AVISO] ${e.erro}`);
				for (const s of e.servicos) linhas.push(`  ${s.servico.padEnd(16)} ${(s.estado + (s.saude ? `, ${s.saude}` : '')).padEnd(22)} ${s.portas.map((p) => `${p.publicada}->${p.alvo}`).join(' ')}`);
				emit(fl, e, linhas);
				return e.motor.ok && e.pasta.ok ? 0 : 1;
			}
			if (sub === 'registo') {
				if (!pos[1]) throw new Error('docker registo precisa do nome do serviço');
				const r = await d.registo(ctx, pos[1], fl.linhas);
				emit(fl, r, r.linhas);
				return 0;
			}
			if (sub === 'desktop') {
				const r = await d.abrirDesktop(ctx, { esperar: 120 });
				console.log(r.pronto ? 'Docker Desktop pronto.' : 'O Docker Desktop foi aberto mas ainda não responde.');
				return r.pronto ? 0 : 1;
			}
			// "docker arrancar" sem serviço: abre o Docker Desktop se o motor estiver parado e arranca tudo
			if (sub === 'arrancar' && !pos[1]) return (await d.arrancarTudo(ctx)) ? 0 : 1;
			if (!d.ACOES[sub]) throw new Error(`docker: subcomando desconhecido "${sub}" (estado, arrancar, parar, reiniciar, reconstruir, registo, desktop)`);
			const { fim } = await d.acao(ctx, sub, pos[1], { eco: true });
			const r = await fim;
			return r.estado === 'ok' ? 0 : 1;
		}
		case 'ferramentas': {
			const f = await import('./ferramentas/executar.js');
			const ctx = ctxFrom(fl);
			const r = f.listaComEstado(ctx);
			emit(fl, r, r.length ? r.map((t) => `${t.id.padEnd(22)} ${t.nome}${t.ultimo ? `  — ${t.ultimo.estado}, ${t.ultimo.inicio}` : ''}`) : ['Sem ferramentas no config ("ferramentas.lista").']);
			return 0;
		}
		case 'ferramenta': {
			const f = await import('./ferramentas/executar.js');
			const ctx = ctxFrom(fl);
			const id = pos[0];
			if (!id) throw new Error('ferramenta precisa de um id (vê "faststunt ferramentas")');
			const valores = Object.fromEntries(Object.entries(fl).filter(([k]) => !['config', 'json'].includes(k)));
			const r = await f.correrUma(ctx, id, valores, { eco: true });
			return r.estado === 'ok' ? 0 : 1;
		}

		default:
			console.error(`comando desconhecido: ${cmd}\n`);
			console.log(HELP);
			return 1;
	}
}

async function extractCmd(cmd, pos, fl) {
	const ex = await import('./php/extract.js');
	let r;
	if (cmd === 'grep') {
		const pattern = pos[0];
		if (!pattern) throw new Error('grep precisa de um padrão');
		let alvo = pos[1];
		if (!alvo) {
			try {
				const ctx = ctxFrom(fl);
				alvo = ctx.abs(ctx.cfg.codigo.pastas[0]);
			} catch {
				alvo = '.';
			}
		}
		r = ex.actionGrep(ex.collectPhpFiles(alvo), pattern, !!fl['no-doc']);
	} else {
		const alvo = pos[0];
		if (!alvo || !fs.existsSync(alvo)) {
			console.error(`erro: caminho não existe: ${alvo || '(nenhum)'}`);
			return 1;
		}
		const files = ex.collectPhpFiles(alvo);
		if (!files.length) {
			console.error(`erro: nenhum .php em ${alvo}`);
			return 1;
		}
		const wanted = pos.slice(1);
		if (cmd === 'mapa' || cmd === 'map' || !wanted.length) r = ex.actionMap(files);
		else if (fs.statSync(alvo).isDirectory()) {
			console.error('erro: extração por nome requer um ficheiro, não uma pasta.\n      usa grep <regex> <pasta> para procurar em toda a pasta.');
			return 1;
		} else r = ex.actionExtract(alvo, wanted, { skeleton: !!fl.skeleton, noDoc: !!fl['no-doc'] });
	}
	if (fl.json) console.log(JSON.stringify({ codigo: r.code, ...(Array.isArray(r.data) ? { resultados: r.data } : r.data), erros: r.err }, null, 2));
	else {
		for (const l of r.out) console.log(l);
		for (const l of r.err) console.error(l);
	}
	return r.code;
}

async function graphCmd(cmd, pos, fl) {
	const ctx = ctxFrom(fl);
	const { buildGraph } = await import('./graph/build.js');
	// O grafo atualiza-se antes de cada pergunta: é incremental (ms) e evita
	// respostas sobre código que já mudou.
	if (!fl['sem-atualizar']) await buildGraph(ctx, {});
	const { openGraph } = await import('./graph/store.js');
	const q = await import('./graph/query.js');
	const db = openGraph(ctx.dados);
	try {
		const alvo = pos.join(' ');
		const need = () => {
			if (!alvo) throw new Error(`${cmd} precisa de um alvo`);
		};
		const prof = fl.profundidade ? Number(fl.profundidade) : 3;
		switch (cmd) {
			case 'onde':
			case 'def': {
				need();
				const r = q.onde(db, alvo);
				emit(fl, r, r.length ? r.map((s) => `${s.kind.padEnd(9)} ${s.name}  ${s.file}:${s.sline}-${s.eline}${s.meta?.caminho ? `  ${s.meta.verbo} ${s.meta.caminho} -> ${s.meta.handler}` : ''}`) : [`não encontrado: ${alvo}`]);
				return r.length ? 0 : 2;
			}
			case 'quem-chama':
			case 'callers': {
				need();
				const r = q.quemChama(db, alvo, { incertos: !fl.certos });
				const certos = r.filter((x) => x.certeza === 'certa');
				const prov = r.filter((x) => x.certeza !== 'certa');
				const lines = [`# ${certos.length} chamada(s) certa(s)${prov.length ? `, ${prov.length} provável(eis) ($obj->metodo, tipo desconhecido)` : ''}`];
				for (const x of certos) lines.push(`  ${x.src}  [${x.kind}]  ${x.file}:${x.line}`);
				if (prov.length) {
					lines.push('# prováveis');
					for (const x of prov.slice(0, 60)) lines.push(`  ${x.src}  ${x.file}:${x.line}`);
					if (prov.length > 60) lines.push(`  ... e mais ${prov.length - 60} (usa --json para todas)`);
				}
				emit(fl, r, lines);
				return r.length ? 0 : 2;
			}
			case 'chama':
			case 'callees': {
				need();
				const r = q.chama(db, alvo);
				emit(fl, r, r.length ? r.map((x) => `  ${x.dst}  [${x.kind}]  ${x.file}:${x.line}`) : [`nada encontrado para ${alvo}`]);
				return r.length ? 0 : 2;
			}
			case 'rota': {
				need();
				const r = q.rota(db, alvo, { profundidade: prof });
				const lines = [];
				for (const x of r) {
					lines.push(`rota ${x.rota}  ${x.verbo || ''} ${x.caminho || ''}  (${x.ficheiro}:${x.linha})`);
					lines.push(`  handler: ${x.handler || x.meta?.handler || '?'}${x.handlerExiste ? '' : '  <-- NÃO EXISTE no código'}`);
					for (const m of x.metodos || []) lines.push(`  ${'  '.repeat(m.nivel)}${m.metodo}${m.ficheiro ? `  ${m.ficheiro}:${m.linhas[0]}-${m.linhas[1]}` : ''}`);
					if (x.models?.length) lines.push(`  models: ${x.models.map((m) => `${m.model} -> ${m.tabelas.join(', ')}`).join(' | ')}`);
					if (x.views?.length) lines.push(`  views: ${x.views.join(', ')}`);
					lines.push('');
				}
				emit(fl, r, r.length ? lines : [`rota não encontrada: ${alvo}`]);
				return r.length ? 0 : 2;
			}
			case 'impacto': {
				need();
				const r = q.impacto(db, alvo, { profundidade: prof });
				const lines = [`# impacto de ${alvo}: ${r.afetados.length} método(s), ${r.rotas.length} rota(s)`];
				for (const a of r.afetados) lines.push(`  ${'  '.repeat(a.nivel - 1)}${a.nome}  ${a.ficheiro}:${a.linha}`);
				if (r.rotas.length) {
					lines.push('# rotas');
					for (const x of r.rotas) lines.push(`  ${x.rota} -> ${x.handler}`);
				}
				emit(fl, r, lines);
				return 0;
			}
			case 'relatorio':
			case 'report': {
				const { relatorio, relatorioMarkdown } = await import('./graph/report.js');
				const r = relatorio(db, ctx);
				const md = relatorioMarkdown(r, ctx.cfg.projeto);
				const out = path.join(ctx.dados, 'GRAPH_REPORT.md');
				fs.writeFileSync(out, md, 'utf-8');
				emit(fl, r, [`GRAPH_REPORT.md -> ${out}`, `hubs: ${r.hubs.slice(0, 5).map((h) => `${h.classe}(${h.dependentes})`).join(', ')}`, `rotas partidas: ${r.rotasPartidas.length} · views em falta: ${r.viewsFalta.length} · métodos sem chamada: ${r.semUso.length}`]);
				return 0;
			}
		}
	} finally {
		db.close();
	}
	return 1;
}
