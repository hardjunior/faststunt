// faststunt start — o arranque do dia (o que o STARTUP.bat fazia, mais rápido):
//   1. verificação do ambiente (só mostra o que falha)
//   2. grafo incremental + GRAPH_REPORT.md
//   3. RAG em segundo plano (não prende o arranque)
//   4. hooks do git reinstalados se faltarem
// Com docker.arrancarNoInicio, antes de tudo abre o Docker Desktop (se preciso) e faz compose up -d.
import fs from 'node:fs';
import path from 'node:path';
import { doctor } from './doctor.js';
import { buildGraph } from './graph/build.js';
import { openGraph } from './graph/store.js';
import { relatorio, relatorioMarkdown } from './graph/report.js';

export async function start(ctx, fl = {}) {
	const t0 = Date.now();
	console.log(`== faststunt start · ${ctx.cfg.projeto}`);

	if (ctx.cfg.docker?.arrancarNoInicio && !fl['sem-docker']) {
		const { arrancarTudo } = await import('./docker/compose.js');
		await arrancarTudo(ctx);
	}

	const checks = await doctor(ctx);
	const maus = checks.filter((c) => !c.ok);
	for (const c of maus) console.log(`${c.aviso ? '[AVISO]' : '[ERRO] '} ${c.nome}: ${c.detalhe}${c.dica ? `\n          -> ${c.dica}` : ''}`);
	if (!maus.length) console.log('[OK] ambiente sem problemas');

	if (ctx.cfg.hooks.git && checks.some((c) => c.nome === 'Hooks do git' && !c.ok)) {
		try {
			const { instalar } = await import('./hooks/git.js');
			instalar(ctx, () => {});
			console.log('[OK] hooks do git (re)instalados');
		} catch (e) {
			console.log(`[AVISO] hooks: ${e.message}`);
		}
	}

	const st = await buildGraph(ctx, { log: console.log });
	const db = openGraph(ctx.dados);
	try {
		const r = relatorio(db, ctx);
		fs.writeFileSync(path.join(ctx.dados, 'GRAPH_REPORT.md'), relatorioMarkdown(r, ctx.cfg.projeto), 'utf-8');
		const alertas = [];
		if (r.rotasPartidas.length) alertas.push(`${r.rotasPartidas.length} rota(s) com handler inexistente`);
		if (r.viewsFalta.length) alertas.push(`${r.viewsFalta.length} view(s) referenciada(s) sem ficheiro`);
		console.log(`[OK] GRAPH_REPORT.md${alertas.length ? ' — a rever: ' + alertas.join(', ') : ''}`);
	} finally {
		db.close();
	}

	const ragOk = ctx.cfg.rag.ativo && !checks.some((c) => (c.nome === 'Chroma' || c.nome === 'Ollama') && !c.ok);
	if (ragOk && !fl['sem-rag']) {
		const { lancarEmFundo } = await import('./rag/index.js');
		lancarEmFundo(ctx, null, false);
	} else if (ctx.cfg.rag.ativo) console.log('[AVISO] RAG não lançado (Chroma/Ollama indisponível)');

	// painel sempre disponível (reaproveita o que já estiver a correr)
	if (!fl['sem-painel']) {
		try {
			const { startUi } = await import('./ui/server.js');
			const r = await startUi(ctx, { fundo: true, abrir: false, silencioso: true });
			if (r.endereco) console.log(`[OK] painel: ${r.endereco}`);
		} catch (e) {
			console.log(`[AVISO] painel não arrancou: ${e.message}`);
		}
	}

	console.log(`== pronto em ${((Date.now() - t0) / 1000).toFixed(1)} s (grafo: ${st.reanalisados} ficheiro(s) atualizados)`);
	return maus.some((c) => !c.aviso) ? 1 : 0;
}
