// Modo "Entender": junta a estrutura (estrutura.js) com os textos (textos.js) e
// gera as explicações com o Ollama local, de forma incremental.
//
// <dados>/entender.json guarda só os textos da IA e o progresso:
//   { versao, modelo, nos: { id: { resumo, etiquetas, conceito, imp } },
//     dominios: { nome: { resumo, etiquetas, imp } }, projeto: { resumo, imp },
//     tour: { passoId: { texto, imp } }, progresso: { estado, fase, feitos, total, ... } }
// "imp" é a impressão digital do que a IA recebeu: se a classe, as ligações ou o
// modelo não mudaram, o texto fica; se mudaram, é escrito de novo.
import fs from 'node:fs';
import path from 'node:path';
import { montarEstrutura, TIPOS_IA } from './estrutura.js';
import { impressao, lerClasse, textoBase, pedidoClasse, pedidoDominio, pedidoProjeto, pedidoPasso, limparResposta, perguntarOllama, ptPt, VERSAO_PEDIDO, filtrarEtiquetas, frases, nomeTipo, ficheiroDe } from './textos.js';

export const ficheiroTextos = (ctx) => path.join(ctx.dados, 'entender.json');

export function opcoesEntender(ctx) {
	const e = ctx.cfg.entender || {};
	return {
		ollama: e.ollama || ctx.cfg.rag?.ollama || 'http://localhost:11434',
		modelo: e.modelo || 'qwen2.5-coder:1.5b',
		descricao: typeof e.descricao === 'string' ? e.descricao : '',
		regras: Array.isArray(e.dominios) ? e.dominios : [],
		ocultar: Array.isArray(e.ocultar) ? e.ocultar : ['migracao', 'teste'],
		hub: Number(ctx.cfg.ui?.mapa?.hub) || 25,
	};
}

export function lerTextos(ctx) {
	try {
		const j = JSON.parse(fs.readFileSync(ficheiroTextos(ctx), 'utf-8'));
		return { versao: 1, nos: {}, dominios: {}, projeto: null, tour: {}, ...j };
	} catch {
		return { versao: 1, nos: {}, dominios: {}, projeto: null, tour: {}, progresso: null };
	}
}

export function gravarTextos(ctx, t) {
	fs.mkdirSync(ctx.dados, { recursive: true });
	const f = ficheiroTextos(ctx);
	fs.writeFileSync(f + '.tmp', JSON.stringify(t));
	fs.renameSync(f + '.tmp', f);
}

/** Map id -> { usadoPor: [{id,nome,tipo,w,como}], usa: [...] }, do mais ligado para o menos. */
export function vizinhos(mapa) {
	const porId = new Map(mapa.nos.map((n) => [n.id, n]));
	const v = new Map();
	const de = (id) => {
		if (!v.has(id)) v.set(id, { usadoPor: [], usa: [] });
		return v.get(id);
	};
	for (const l of mapa.ligacoes) {
		const a = porId.get(l.s);
		const b = porId.get(l.t);
		if (!a || !b) continue;
		de(l.s).usa.push({ id: b.id, nome: b.n, tipo: b.t, w: l.w, como: l.k });
		de(l.t).usadoPor.push({ id: a.id, nome: a.n, tipo: a.t, w: l.w, como: l.k });
	}
	for (const x of v.values()) for (const arr of [x.usadoPor, x.usa]) arr.sort((p, q) => q.w - p.w || (p.nome < q.nome ? -1 : 1));
	return v;
}

/** Tamanho das classes (linhas e n.º de métodos), a partir do grafo. */
export function tamanhosDoGrafo(db) {
	const t = new Map();
	for (const s of db.prepare("SELECT name_l, sline, eline FROM symbols WHERE kind IN ('class','interface','trait','enum')").all()) if (!t.has(s.name_l)) t.set(s.name_l, { linhas: Math.max(1, (s.eline || s.sline) - s.sline + 1), metodos: 0 });
	for (const m of db.prepare("SELECT cls_l, COUNT(*) AS n FROM symbols WHERE kind = 'method' AND cls_l IS NOT NULL GROUP BY cls_l").all()) if (t.has(m.cls_l)) t.get(m.cls_l).metodos = m.n;
	return t;
}

const VAZIO = { usadoPor: [], usa: [] };

/** Estrutura + vizinhos + leitura das classes (docblock e métodos). Guardado enquanto o grafo não mudar. */
let cacheBase = null;
export function baseEntender(db, ctx, mapa) {
	const op = opcoesEntender(ctx);
	const chave = `${mapa.atualizado}|${JSON.stringify(op.regras)}|${op.ocultar}|${op.hub}`;
	if (cacheBase?.chave === chave && cacheBase.raiz === ctx.raiz) return cacheBase.valor;
	const est = montarEstrutura(mapa, tamanhosDoGrafo(db), op);
	const viz = vizinhos(mapa);
	const info = new Map();
	for (const n of est.nos) if (TIPOS_IA.has(n.tipo) && n.ficheiro) info.set(n.id, lerClasse(ficheiroDe(ctx, n), n.nome));
	const valor = { est, viz, info };
	cacheBase = { chave, raiz: ctx.raiz, valor };
	return valor;
}

function contextoPasso(passo, est, porId, textosDom, resumoProjeto) {
	const linha = (id) => {
		const n = porId.get(id);
		return n ? `- ${n.nome} (${nomeTipo(n.tipo)}): ${frases(n.resumo, 1, 160)}` : null;
	};
	if (passo.id === 'passo:visao') return [resumoProjeto ? `Resumo do projeto: ${resumoProjeto}` : '', 'Camadas:', ...est.camadas.filter((c) => !c.oculta).map((c) => `- ${c.nome} (${c.total}): ${c.papel}`)].filter(Boolean).join('\n');
	if (passo.id === 'passo:pedido') {
		const ex = porId.get(passo.exemplo);
		return ['Caminho: rota -> controller -> model -> tabela, e o controller escolhe o ecrã.', ex ? `Exemplo real: ${ex.nome}: ${frases(ex.resumo, 2, 260)}` : ''].filter(Boolean).join('\n');
	}
	if (passo.id === 'passo:dados') return est.camadas.filter((c) => ['models', 'tabelas', 'migracoes'].includes(c.chave)).map((c) => `- ${c.nome} (${c.total}): ${c.papel}`).join('\n');
	const d = est.dominios.find((x) => x.id === passo.dominio);
	if (!d) return '';
	return [`Resumo da área: ${textosDom[d.nome]?.resumo || d.resumoConfig || ''}`, 'Peças principais:', ...d.principais.map(linha).filter(Boolean), d.tabelas.length ? `Tabelas: ${d.tabelas.slice(0, 12).join(', ')}` : ''].join('\n');
}

function textoPassoBase(passo, est, porId) {
	if (passo.id === 'passo:visao') {
		const vis = est.camadas.filter((c) => !c.oculta);
		return `O projeto tem ${vis.reduce((s, c) => s + c.total, 0)} peças em ${vis.length} camadas. Lê de cima para baixo: o pedido entra pelas rotas, passa pelos controllers e acaba nas tabelas. Faz duplo clique numa camada para ver o que tem dentro.`;
	}
	if (passo.id === 'passo:pedido') {
		const ex = porId.get(passo.exemplo);
		return `Cada endereço do site está registado numa rota, que aponta para um método de um controller. O controller usa models para ler e gravar nas tabelas e escolhe o ecrã a mostrar.${ex ? ` Um bom exemplo para abrir é ${ex.nome}.` : ''}`;
	}
	if (passo.id === 'passo:dados') return 'Os models são a única porta para as tabelas: cada um declara a tabela que usa. As migrações guardam o histórico das alterações à estrutura e são aplicadas pela consola.';
	const d = est.dominios.find((x) => x.id === passo.dominio);
	if (!d) return '';
	const prin = d.principais.map((id) => porId.get(id)?.nome).filter(Boolean);
	return `Esta área junta ${d.total} peças${d.tabelas.length ? ` e ${d.tabelas.length} tabela(s)` : ''}.${prin.length ? ` Começa por ${prin[0]}, a peça mais ligada${prin.length > 1 ? `, e depois ${prin.slice(1, 3).join(' e ')}` : ''}.` : ''}`;
}

/** Tudo o que a página precisa: estrutura + textos (da IA quando existem, do grafo quando não). */
export function dadosEntender(db, ctx, mapa) {
	const { est, viz, info } = baseEntender(db, ctx, mapa);
	const tx = lerTextos(ctx);
	const op = opcoesEntender(ctx);
	const ocultos = new Set(op.ocultar);
	const nos = est.nos.map((n) => {
		// migrações e testes: só contam (a página escreve o texto); poupa ~metade do JSON
		if (ocultos.has(n.tipo)) return { ...n, fonte: 'grafo' };
		const t = tx.nos[n.id];
		const o = { ...n, resumo: t?.resumo ? ptPt(t.resumo) : textoBase(n, viz.get(n.id) || VAZIO, info.get(n.id)), fonte: t?.resumo ? 'ia' : 'grafo' };
		if (t?.etiquetas?.length) o.etiquetas = filtrarEtiquetas(t.etiquetas);
		if (t?.conceito) o.conceito = ptPt(t.conceito);
		if (t?.resumo && info.get(n.id)?.doc) o.doc = frases(info.get(n.id).doc, 3, 500); // o comentário do autor, ao lado do texto da IA
		return o;
	});
	const porId = new Map(nos.map((n) => [n.id, n]));
	// tabela: "para que serve" vem do model que a usa
	for (const n of nos) {
		if (n.tipo !== 'tabela') continue;
		const m = (viz.get(n.id)?.usadoPor || []).map((x) => porId.get(x.id)).find((x) => x?.tipo === 'model' && x.fonte === 'ia');
		if (m) n.serve = frases(m.resumo, 1, 220);
	}
	const dominios = est.dominios.map((d) => {
		const t = tx.dominios[d.nome];
		const prin = d.principais.map((id) => porId.get(id)?.nome).filter(Boolean);
		const base = d.resumoConfig || `Junta ${d.total} peças${d.tabelas.length ? `, com ${d.tabelas.length} tabela(s)` : ''}.${prin.length ? ` As mais ligadas são ${prin.slice(0, 3).join(', ')}.` : ''}`;
		return { ...d, resumo: t?.resumo ? ptPt(t.resumo) : base, etiquetas: filtrarEtiquetas(t?.etiquetas), fonte: t?.resumo ? 'ia' : 'grafo' };
	});
	const tour = est.tour.map((p) => ({ ...p, texto: tx.tour[p.id]?.texto ? ptPt(tx.tour[p.id].texto) : textoPassoBase(p, est, porId), fonte: tx.tour[p.id]?.texto ? 'ia' : 'grafo' }));
	const ligacoes = mapa.ligacoes.map((l) => ({ s: l.s, t: l.t, w: l.w, k: l.k }));
	return {
		projeto: ctx.cfg.projeto,
		raiz: ctx.raiz,
		atualizado: mapa.atualizado,
		modelo: op.modelo,
		resumoProjeto: tx.projeto?.resumo ? ptPt(tx.projeto.resumo) : null,
		progresso: tx.progresso || null,
		contagem: { total: nos.filter((n) => TIPOS_IA.has(n.tipo)).length, comIa: nos.filter((n) => n.fonte === 'ia').length },
		camadas: est.camadas,
		ligacoesCamadas: est.ligacoesCamadas,
		dominios,
		ligacoesDominios: est.ligacoesDominios,
		nos,
		ligacoes,
		tour,
	};
}

/**
 * Gera (ou atualiza) as explicações com o Ollama. Incremental: só pede o que mudou.
 * @param abrirGrafo async () => { db, mapa, fechar }
 */
export async function gerarExplicacoes(ctx, abrirGrafo, { force = false, log = () => {}, perguntar = perguntarOllama, limite = Infinity } = {}) {
	const op = opcoesEntender(ctx);
	const g = await abrirGrafo();
	let base;
	try {
		base = baseEntender(g.db, ctx, g.mapa);
	} finally {
		g.fechar();
	}
	const { est, viz, info } = base;
	const tx = lerTextos(ctx);
	tx.modelo = op.modelo;
	const porId = new Map(est.nos.map((n) => [n.id, { ...n, resumo: tx.nos[n.id]?.resumo || textoBase(n, viz.get(n.id) || VAZIO, info.get(n.id)) }]));

	const classes = est.nos.filter((n) => TIPOS_IA.has(n.tipo) && n.ficheiro && !op.ocultar.includes(n.tipo));
	const pedidosClasse = [];
	for (const n of classes) {
		const { prompt, entrada } = pedidoClasse(porId.get(n.id), info.get(n.id), viz.get(n.id) || VAZIO);
		const imp = impressao(op.modelo, VERSAO_PEDIDO, entrada);
		if (!force && tx.nos[n.id]?.imp === imp) continue;
		pedidosClasse.push({ id: n.id, nome: n.nome, prompt, imp });
	}
	// os ids que já não existem saem
	const vivos = new Set(est.nos.map((n) => n.id));
	for (const id of Object.keys(tx.nos)) if (!vivos.has(id)) delete tx.nos[id];

	const inicio = new Date().toISOString();
	const prog = (extra) => {
		tx.progresso = { estado: 'a correr', inicio, pid: process.pid, modelo: op.modelo, ...tx.progresso, ...extra, atualizado: new Date().toISOString() };
		gravarTextos(ctx, tx);
	};
	tx.progresso = null;
	const totalClasses = Math.min(pedidosClasse.length, limite);
	prog({ fase: 'classes', feitos: 0, total: totalClasses, falhas: 0 });
	log(`Entender: ${classes.length} classes, ${pedidosClasse.length} por explicar (modelo ${op.modelo} em ${op.ollama}).`);

	let falhas = 0;
	let seguidas = 0;
	let feitos = 0;
	const t0 = Date.now();
	for (const p of pedidosClasse.slice(0, limite)) {
		try {
			const r = limparResposta(await perguntar(op.ollama, op.modelo, p.prompt));
			if (!r.resumo) throw new Error('resposta sem resumo');
			tx.nos[p.id] = { ...r, imp: p.imp };
			porId.get(p.id).resumo = r.resumo;
			seguidas = 0;
		} catch (e) {
			falhas++;
			seguidas++;
			log(`  [aviso] ${p.nome}: ${e.message}`);
			if (seguidas >= 3 && /Ollama|modelo/.test(e.message)) {
				prog({ estado: 'erro', erro: e.message, fim: new Date().toISOString(), feitos, falhas });
				throw new Error(e.message);
			}
		}
		feitos++;
		const s = (Date.now() - t0) / feitos / 1000;
		prog({ feitos, falhas, atual: p.nome, segPorItem: Math.round(s * 10) / 10 });
		if (feitos % 25 === 0) log(`  ${feitos}/${totalClasses} (${s.toFixed(1)} s cada)`);
	}

	// áreas do negócio
	const doms = est.dominios.filter((d) => d.nome !== 'Outros');
	prog({ fase: 'dominios', feitos: 0, total: doms.length + 1 + est.tour.length, atual: null });
	let n2 = 0;
	for (const d of doms) {
		const membros = est.nos.filter((n) => n.dominio === d.nome && TIPOS_IA.has(n.tipo)).map((n) => porId.get(n.id)).sort((a, b) => b.ligacoes - a.ligacoes);
		const { prompt, entrada } = pedidoDominio(d, membros);
		const imp = impressao(op.modelo, VERSAO_PEDIDO, entrada);
		if (force || tx.dominios[d.nome]?.imp !== imp) {
			try {
				const r = limparResposta(await perguntar(op.ollama, op.modelo, prompt));
				if (r.resumo) tx.dominios[d.nome] = { resumo: r.resumo, etiquetas: r.etiquetas || [], imp };
			} catch (e) {
				log(`  [aviso] área ${d.nome}: ${e.message}`);
			}
		}
		prog({ feitos: ++n2, atual: d.nome });
	}
	for (const nome of Object.keys(tx.dominios)) if (!est.dominios.some((d) => d.nome === nome)) delete tx.dominios[nome];

	// o projeto
	const domsTx = doms.filter((d) => d.nome !== 'Base comum').map((d) => ({ ...d, resumo: tx.dominios[d.nome]?.resumo || '' }));
	{
		const { prompt, entrada } = pedidoProjeto(ctx.cfg.projeto, domsTx, op.descricao);
		const imp = impressao(op.modelo, VERSAO_PEDIDO, entrada);
		if (force || tx.projeto?.imp !== imp) {
			try {
				const r = limparResposta(await perguntar(op.ollama, op.modelo, prompt));
				if (r.resumo) tx.projeto = { resumo: r.resumo, imp };
			} catch (e) {
				log(`  [aviso] resumo do projeto: ${e.message}`);
			}
		}
		prog({ feitos: ++n2, atual: 'resumo do projeto' });
	}

	// o tour
	for (const p of est.tour) {
		const contexto = contextoPasso(p, est, porId, tx.dominios, tx.projeto?.resumo);
		const { prompt, entrada } = pedidoPasso(p, contexto);
		const imp = impressao(op.modelo, VERSAO_PEDIDO, entrada);
		if (force || tx.tour[p.id]?.imp !== imp) {
			try {
				const r = limparResposta(await perguntar(op.ollama, op.modelo, prompt));
				if (r.texto || r.resumo) tx.tour[p.id] = { texto: r.texto || r.resumo, imp };
			} catch (e) {
				log(`  [aviso] passo ${p.titulo}: ${e.message}`);
			}
		}
		prog({ feitos: ++n2, atual: p.titulo });
	}
	for (const id of Object.keys(tx.tour)) if (!est.tour.some((p) => p.id === id)) delete tx.tour[id];

	prog({ estado: 'ok', fase: 'fim', fim: new Date().toISOString(), atual: null, explicadas: feitos - falhas, falhas });
	log(`Entender: ${feitos - falhas} classes explicadas${falhas ? `, ${falhas} com aviso` : ''}; ${doms.length} áreas; tour com ${est.tour.length} passos.`);
	return { classes: feitos - falhas, falhas, dominios: doms.length, passos: est.tour.length };
}
