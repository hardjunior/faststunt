// Página "Por corrigir": junta num só sítio o que as outras páginas encontram
// (Segurança, Raias, Melhorias da base de dados, Esquema e Ferramentas) e guarda o que se
// decidiu sobre cada ponto.
//
// Só escreve em <dados>/pontos.json. Marcar um ponto não corrige nada: um ponto
// passa a "corrigido" sozinho, quando a sua origem é lida e já não o encontra.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIRMAR_RAIAS, RISCOS, RISCO_RAIAS, resumoRiscos, verificar } from '../seguranca/verificar.js';

export const ORIGENS = { seguranca: 'Segurança', raias: 'Código (Raias)', bd: 'Base de dados (Melhorias)', esquema: 'Esquema entre schemas', ferramentas: 'Ferramentas' };
export const ESTADOS = ['ver', 'corrigir', 'nao'];
const GRAV = { alta: 0, media: 1, baixa: 2 };
const NOME_GRAV = { alta: 'Ver primeiro', media: 'Médias', baixa: 'Pequenas' };
const NOVO_DIAS = 7;

const digerir = (...xs) => crypto.createHash('sha1').update(xs.map((x) => String(x ?? '').replace(/\s+/g, ' ').trim()).join('\0')).digest('hex').slice(0, 16);

// ------------------------------------------------------------------ origens (puras)
/** Um ponto por endereço e tipo de sinal. A impressão muda quando muda o código onde o sinal aparece. */
export function pontosRaias(g, percurso, areaDe = () => '') {
	const linhas = new Map();
	const corpo = (k) => {
		const m = g.metodos.get(k);
		if (!m) return '';
		if (!linhas.has(m.ficheiro)) linhas.set(m.ficheiro, (g.texto(m.ficheiro) || '').split('\n'));
		return linhas.get(m.ficheiro).slice(m.linha - 1, m.fim).join('\n');
	};
	const out = [];
	for (const r of g.rotas) {
		const p = percurso(g, r);
		if (!p.sinais.length) continue;
		const ini = p.passos.find((x) => x.inicio);
		const handler = r.handler.split('\\').pop();
		for (const s of p.sinais) {
			const ps = s.passos.map((i) => p.passos[i]);
			const metodos = [...new Set([ini?.titulo.toLowerCase(), ...ps.map((x) => x.de)].filter(Boolean))].sort();
			const onde = ps.find((x) => x.ficheiro) || ini;
			const risco = RISCO_RAIAS[s.tipo];
			out.push({
				...(risco ? { risco, perigo: RISCOS[risco].perigo, confirmar: CONFIRMAR_RAIAS[s.tipo] } : {}),
				id: `raias:${s.tipo}:${r.id}`, origem: 'raias', tipo: s.tipo, grav: s.grav, titulo: r.id, grupo: s.titulo, detalhe: handler,
				area: areaDe(handler.split(/[:@]/)[0]), motivo: s.motivo, sugestao: s.sugestao, ficheiro: onde?.ficheiro, linha: onde?.linha,
				ver: { pagina: 'diagramas', aba: 'raias', foco: r.id },
				impressao: digerir(s.tipo, r.antes.join(','), ...metodos.map(corpo)),
			});
		}
	}
	return out;
}

const GRUPO_BD = { 'sem-pk': 'Tabelas sem chave primária', tipo: 'A mesma informação com tipos diferentes', 'sem-indice': 'Ligações sem índice', 'sem-fk': 'Ligações sem chave estrangeira', motor: 'Tabelas MyISAM', 'indice-repetido': 'Índices repetidos', 'fk-lixo': 'Chaves para tabelas a apagar', 'trigger-unico': 'Triggers no lugar de uma chave única', 'trigger-repetido': 'Triggers repetidos', 'vista-partida': 'Vistas partidas', 'vista-lixo': 'Vistas sobre tabelas a apagar' };
export const idBd = (m) => `bd:${m.tipo}:${m.titulo}`;

/** O mesmo ponto em vários schemas é um só, com a lista dos schemas. analises: [{ schema, melhorias, tabelas }]. */
export function pontosBd(analises) {
	const por = new Map();
	for (const d of analises) {
		const area = new Map(d.tabelas.map((t) => [t.id, t.area]));
		for (const m of d.melhorias) {
			const id = idBd(m);
			const ja = por.get(id);
			if (ja) {
				if (!ja.schemas.includes(d.schema)) ja.schemas.push(d.schema);
				if (GRAV[m.grav] < GRAV[ja.grav]) ja.grav = m.grav;
				continue;
			}
			por.set(id, {
				id, origem: 'bd', tipo: m.tipo, grav: m.grav, titulo: m.titulo, grupo: GRUPO_BD[m.tipo] || m.tipo, detalhe: '', schemas: [d.schema],
				area: area.get(m.alvo) || '', motivo: m.motivo, sugestao: m.sugestao, sql: m.sql || undefined,
				ver: { pagina: 'diagramas', aba: 'bd', schema: d.schema, foco: m.alvo },
				impressao: digerir(m.tipo, m.motivo.replace(/cerca de [\d.\s]+ linhas/, '')), // o n.º de linhas muda todos os dias
			});
		}
	}
	return [...por.values()].map((p) => ({ ...p, detalhe: p.schemas.join(', ') }));
}

const ESQ = { coluna: ['alta', 'Colunas em falta'], vista: ['media', 'Vistas com schemas alheios'], tipo: ['media', 'Tipos diferentes entre schemas'], usada: ['media', 'Tabelas só nalguns schemas, usadas no código'], parecida: ['baixa', 'Tabelas só nalguns schemas, com versão nova'], legado: ['baixa', 'Tabelas só nalguns schemas, sem uso'] };
export function pontosEsquema(dados, areaDe = () => '') {
	return dados.pontos.map((p) => {
		const k = p.classe || p.tipo;
		return {
			id: `esquema:${p.id}`, origem: 'esquema', tipo: k, grav: ESQ[k][0], titulo: p.coluna ? `${p.tabela}.${p.coluna}` : p.tabela, grupo: ESQ[k][1], detalhe: `âmbito ${p.ambito}`,
			area: areaDe(p.tabela.split('.').pop()), motivo: p.explicar, sugestao: p.sugestao, sql: p.fix.map((f) => `-- ${f.schema}\n${f.sql}`).join('\n') || undefined,
			ver: { pagina: 'esquema', foco: p.id },
			impressao: digerir(k, [...p.tem].sort(), [...p.falta].sort(), JSON.stringify(p.assinaturas || '')),
		};
	});
}

/**
 * As ferramentas de validação cujo último resultado não ficou em ordem. Ficam de fora a
 * própria «pontos» e a que corre o mesmo comando da página Esquema (já vem ponto a ponto).
 * @returns {{ pontos: object[], desconhecidos: string[] }} desconhecidos: por correr, ou a correr agora
 */
export function pontosFerramentas(lista, comandoEsquema = []) {
	const esq = comandoEsquema.filter((x) => !x.startsWith('--')).join(' ');
	const pontos = [];
	const desconhecidos = [];
	for (const f of lista) {
		const cmd = f.comando.replace(/\s*\{args\}/g, '').split(' ').filter((x) => !x.startsWith('--')).join(' ');
		if (!f.validar || /^faststunt (pontos|seguranca)\b/.test(cmd) || (esq && cmd === esq)) continue;
		const id = `ferramentas:${f.id}`;
		const u = f.ultimo;
		if (f.aCorrer || !u) {
			desconhecidos.push(id);
			continue;
		}
		if (u.estado !== 'aviso' && u.estado !== 'erro') continue;
		pontos.push({
			id, origem: 'ferramentas', tipo: u.estado, grav: u.estado === 'erro' ? 'alta' : 'media', titulo: f.nome, grupo: u.estado === 'erro' ? 'Ferramentas que falharam' : 'Ferramentas com pontos a ver', detalhe: f.descricao, area: '',
			motivo: `${u.estado === 'erro' ? 'Falhou' : 'Ficou com pontos a ver'} na última vez que correu. ${u.resumo || ''}`.trim(),
			sugestao: 'Abrir o log, tratar do que lá está e correr a ferramenta de novo: se ficar em ordem, este ponto sai sozinho.',
			quando: u.inicio, run: { id: u.id, tipo: u.tipo, nome: f.nome, inicio: u.inicio },
			ver: { pagina: 'ferramentas' },
			impressao: digerir(u.estado, u.resumo),
		});
	}
	return { pontos, desconhecidos };
}

// ------------------------------------------------------------------ decisões (puras)
const vazio = () => ({ versao: 1, bases: {}, pontos: {} });

/**
 * Cruza o que se encontrou agora com o que estava guardado. Devolve o novo estado e a lista completa.
 * - novo ponto: «ver»;
 * - deixou de aparecer (e a origem foi lida): «corrigido», exceto se era «não é problema»;
 * - voltou depois de corrigido: «ver»;
 * - «não é problema» e o código mudou: volta a «ver», com o motivo antigo à vista.
 */
export function cruzar(encontrados, guardado, { lidas, desconhecidos = [], agora = new Date().toISOString() }) {
	const g = structuredClone(guardado || vazio());
	const vistos = new Set(desconhecidos);
	for (const o of lidas) g.bases[o] ??= agora;
	for (const p of encontrados) {
		vistos.add(p.id);
		const r = (g.pontos[p.id] ??= { estado: 'ver', primeira: agora });
		if (r.corrigido) {
			delete r.corrigido;
			r.estado = 'ver';
			r.reaberto = { quando: agora, porque: 'voltou' };
		} else if (r.estado === 'nao' && r.impressao !== p.impressao) {
			r.estado = 'ver';
			r.reaberto = { quando: agora, porque: 'mudou' };
		}
		delete r.saiu;
		Object.assign(r, { impressao: p.impressao, origem: p.origem, tipo: p.tipo, grav: p.grav, titulo: p.titulo, grupo: p.grupo, area: p.area, risco: p.risco });
	}
	for (const [id, r] of Object.entries(g.pontos)) {
		if (vistos.has(id) || r.corrigido || r.saiu || !lidas.includes(r.origem)) continue;
		if (r.estado === 'nao') r.saiu = agora;
		else r.corrigido = agora;
	}
	return g;
}

/** Junta a cada ponto o que se decidiu, mais os corrigidos (que já não têm explicação, só o nome). */
export function comEstado(encontrados, g, agora = Date.now()) {
	const pub = (r) => ({ estado: r.corrigido ? 'corrigido' : r.estado, motivoNao: r.motivo, nota: r.nota, decidido: r.decidido, reaberto: r.estado === 'ver' ? r.reaberto : undefined, corrigido: r.corrigido, primeira: r.primeira, novo: r.primeira !== g.bases[r.origem] && agora - Date.parse(r.primeira) < NOVO_DIAS * 864e5 });
	const ids = new Set(encontrados.map((p) => p.id));
	const lista = encontrados.map((p) => ({ ...p, impressao: undefined, ...pub(g.pontos[p.id]) }));
	// de uma origem que agora não se conseguiu ler fica o que se sabia
	for (const [id, r] of Object.entries(g.pontos)) if (!ids.has(id) && !r.saiu) lista.push({ id, origem: r.origem, tipo: r.tipo, grav: r.grav, titulo: r.titulo, grupo: r.grupo, area: r.area, risco: r.risco, detalhe: '', semDados: !r.corrigido, ...pub(r) });
	return lista.sort((a, b) => GRAV[a.grav] - GRAV[b.grav] || !!b.risco - !!a.risco || (a.grupo < b.grupo ? -1 : a.grupo > b.grupo ? 1 : a.titulo < b.titulo ? -1 : 1));
}

/** Contagens a partir do que está guardado. abertos = por ver + por corrigir. */
export function contar(g) {
	const c = { ver: 0, corrigir: 0, nao: 0, corrigido: 0, abertos: 0, aVer: 0, grav: { alta: 0, media: 0, baixa: 0 }, seguranca: { alta: 0, media: 0, baixa: 0 } };
	for (const r of Object.values(g?.pontos || {})) {
		if (r.saiu) continue;
		const e = r.corrigido ? 'corrigido' : r.estado;
		c[e]++;
		if (e !== 'ver' && e !== 'corrigir') continue;
		c.abertos++;
		c.grav[r.grav]++;
		if (r.risco) c.seguranca[r.grav]++;
		if (r.grav !== 'baixa') c.aVer++;
	}
	return c;
}

/** Aplica uma decisão a vários pontos. Lança Error com texto para a pessoa. */
export function decidir(guardado, { ids, estado, motivo, nota }, agora = new Date().toISOString()) {
	if (!Array.isArray(ids) || !ids.length || ids.length > 3000) throw new Error('Nenhum ponto escolhido.');
	if (estado !== undefined && !ESTADOS.includes(estado)) throw new Error(`Estado desconhecido: ${estado}`);
	if (estado === undefined && typeof nota !== 'string') throw new Error('Nada para guardar.');
	const m = String(motivo ?? '').trim().slice(0, 500);
	if (estado === 'nao' && m.length < 3) throw new Error('Diz porque não é problema: fica guardado para quem vier depois.');
	const g = structuredClone(guardado);
	const falta = ids.filter((id) => !Object.hasOwn(g.pontos, id));
	if (falta.length) throw Object.assign(new Error('Há pontos que já não existem: atualiza a página.'), { falta });
	for (const id of ids) {
		const r = g.pontos[id];
		if (estado) {
			if (r.corrigido) throw new Error('Um ponto já corrigido não se marca: se voltar a aparecer, reabre sozinho.');
			Object.assign(r, { estado, decidido: agora });
			if (estado === 'nao') r.motivo = m;
			delete r.reaberto;
		}
		if (typeof nota === 'string') {
			if (nota.trim()) r.nota = nota.trim().slice(0, 500);
			else delete r.nota;
		}
	}
	return g;
}

// ------------------------------------------------------------------ ficheiro
export const ficheiro = (ctx) => path.join(ctx.dados, 'pontos.json');

/** Um ficheiro estragado dá erro em vez de se perderem as decisões por baixo de um novo. */
export function ler(ctx) {
	const f = ficheiro(ctx);
	if (!fs.existsSync(f)) return vazio();
	try {
		const j = JSON.parse(fs.readFileSync(f, 'utf-8'));
		if (!j || typeof j.pontos !== 'object') throw new Error('sem «pontos»');
		return { ...vazio(), ...j };
	} catch (e) {
		throw new Error(`Não consegui ler as decisões em ${f} (${e.message}). Corrige ou move o ficheiro: não o vou substituir.`);
	}
}
export function gravar(ctx, g) {
	fs.mkdirSync(ctx.dados, { recursive: true });
	const f = ficheiro(ctx);
	const tmp = `${f}.${process.pid}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify(g, null, 1));
	fs.renameSync(tmp, f);
}

// ------------------------------------------------------------------ recolha
/**
 * Lê todas as origens. Uma que falhe não estraga as outras: fica em erros e os seus pontos mantêm-se.
 * @param so só estas origens (a base de dados e o esquema correm comandos do projeto, mais lentos)
 * @param comGrafo função que abre o grafo já atualizado: (fn(db)) => Promise
 */
export async function recolher(ctx, comGrafo, { forcar = false, so = null } = {}) {
	const { lerEsquema, correrJson, normalizar, usoDasTabelas } = await import('../esquema/esquema.js');
	const erros = {};
	const lidas = [];
	const encontrados = [];
	const tentar = async (origem, fn) => {
		if (so && !so.includes(origem)) return;
		try {
			const r = await fn();
			if (!r) return; // origem por configurar
			encontrados.push(...r);
			lidas.push(origem);
		} catch (e) {
			erros[origem] = e.message;
		}
	};
	const deComando = (r) => {
		if (r.erro) throw new Error(r.erro);
		return r.semComando ? null : r.bruto;
	};

	const [bdLido, esqLido] = so ? [] : await Promise.all([correrJson(ctx, ctx.cfg.diagrama || {}, { forcar, validade: 15 * 60 * 1000 }), lerEsquema(ctx, { forcar })]);
	let est = null;
	let uso = new Map();
	let g0 = null; // o mapa das rotas, também para a Segurança
	let percursoDe = null;
	let areaDe = () => '';
	await tentar('raias', () =>
		comGrafo(async (db) => {
			const { dadosMapa } = await import('../graph/mapa.js');
			const { baseEntender } = await import('../entender/entender.js');
			const { carregar, leitorTexto, percurso } = await import('../diagrama/raias.js');
			const mapa = dadosMapa(db, ctx);
			est = baseEntender(db, ctx, mapa).est;
			uso = usoDasTabelas(mapa);
			const g = carregar(db, { ler: leitorTexto(ctx.raiz), opcoes: ctx.cfg.diagrama?.raias || {} });
			const areas = new Map(est.nos.filter((n) => n.dominio && n.tipo !== 'tabela').map((n) => [n.nome.toLowerCase(), n.dominio]));
			areaDe = (c) => areas.get(c.toLowerCase()) || '';
			[g0, percursoDe] = [g, percurso];
			if (!g.rotas.length) return null; // sem rotas não se conclui que está tudo corrigido
			return pontosRaias(g, percurso, areaDe);
		}),
	);
	let seg = { abertos: [], falta: {}, publica: [], ficheiros: 0 };
	await tentar('seguranca', () => {
		// sem o mapa do código, os endereços pareceriam todos corrigidos
		if (erros.raias) throw new Error(`falta o mapa do código (${erros.raias})`);
		seg = verificar(ctx, g0, percursoDe);
		return seg.pontos.map((p) => ({ ...p, area: areaDe((/^\w+(?=::)/.exec(p.titulo) || /^\w+(?=::)/.exec(p.detalhe) || [(p.ficheiro || '').split('/').pop().replace(/\.\w+$/, '')])[0]) }));
	});
	const areaTab = new Map((est?.nos || []).filter((n) => n.tipo === 'tabela' && n.dominio).map((n) => [n.nome.toLowerCase(), n.dominio]));
	await tentar('bd', async () => {
		const bruto = deComando(bdLido);
		if (!bruto) return null;
		const { analisar, areasDasTabelas } = await import('../diagrama/bd.js');
		const principal = ctx.cfg.diagrama?.schema;
		const schemas = Object.keys(bruto.schemas || {}).sort((a, b) => (b === principal) - (a === principal) || (a < b ? -1 : 1));
		if (!schemas.length) return null;
		return pontosBd(schemas.map((s) => {
			const d = analisar(bruto, s, { mestres: ctx.cfg.diagrama.mestres });
			areasDasTabelas(d.tabelas, est, ctx.cfg.entender?.dominios || []);
			return d;
		}));
	});
	await tentar('esquema', () => {
		const bruto = deComando(esqLido);
		return bruto && pontosEsquema(normalizar(bruto, uso), (t) => areaTab.get(t.toLowerCase()) || '');
	});
	let desconhecidos = [];
	await tentar('ferramentas', async () => {
		const { listaComEstado } = await import('../ferramentas/executar.js');
		const r = pontosFerramentas(listaComEstado(ctx), ctx.cfg.esquema?.comando || []);
		desconhecidos = r.desconhecidos;
		return r.pontos;
	});

	// daqui para baixo não há esperas: ler, cruzar e gravar é um só passo
	const antes = ler(ctx);
	const g = cruzar(encontrados, antes, { lidas, desconhecidos });
	if (JSON.stringify(g) !== JSON.stringify(antes)) gravar(ctx, g);
	const pontos = comEstado(encontrados, g);
	return { pontos, conta: contar(g), erros, lidas, lido: new Date().toISOString(), seguranca: { riscos: resumoRiscos(pontos, seg.falta), abertos: seg.abertos, publica: seg.publica, ficheiros: seg.ficheiros } };
}

// ------------------------------------------------------------------ textos
const NOME_ESTADO = { ver: 'por ver', corrigir: 'confirmado: por corrigir', nao: 'marcado como não sendo problema', corrigido: 'corrigido' };
export const PASSAGEM_MAX = 60;

/** Markdown para uma conversa do projeto, com o que já se decidiu. */
export function passagemPontos(pontos, { projeto = '', regras = [] } = {}) {
	const vao = pontos.slice(0, PASSAGEM_MAX);
	const l = [`# Pontos por corrigir${projeto ? ' — ' + projeto : ''}`, '', `${vao.length} ${vao.length === 1 ? 'ponto' : 'pontos'}${pontos.length > vao.length ? ` (os primeiros de ${pontos.length})` : ''}, do mais grave para o menos grave. Os que estão «por ver» são pistas: nenhuma é uma falha provada.`, '', '## O pedido', '', 'Para cada ponto: confirmar no código ou na base de dados se é mesmo um problema, propor a alteração e esperar aprovação antes de mexer. Quando não for problema, dizer porquê numa frase, para ficar registado na página «Por corrigir».', ''];
	if (regras.length) l.push('## Regras do projeto', '', ...regras.map((r) => `- ${r}`), '');
	let grav = '';
	for (const p of vao) {
		if (p.grav !== grav) l.push(`## ${NOME_GRAV[(grav = p.grav)]}`, '');
		l.push(`### ${p.grupo}: ${p.titulo}`, '', `- Origem: ${ORIGENS[p.origem]}${p.detalhe ? ` · ${p.detalhe}` : ''}`, `- Estado: ${NOME_ESTADO[p.estado]}`);
		if (p.ficheiro) l.push(`- Onde: \`${p.ficheiro}:${p.linha}\``);
		if (p.motivoNao) l.push(`- Dado antes como «não é problema»: ${p.motivoNao}`);
		if (p.nota) l.push(`- Nota: ${p.nota}`);
		if (p.motivo) l.push('', p.motivo, ...(p.perigo ? ['', `O que pode acontecer: ${p.perigo}`] : []), ...(p.confirmar ? ['', `Como confirmar: ${p.confirmar}`] : []), '', `Sugestão: ${p.sugestao}`);
		if (p.exemplo) l.push('', '```', p.exemplo, '```');
		if (p.sql) l.push('', '```sql', p.sql, '```');
		l.push('');
	}
	return l.join('\n') + '\n';
}

/** Linhas para o terminal. A última é o resumo (é o que o painel mostra na ferramenta). */
export function textoConsola(r, { todos = false } = {}) {
	const l = [];
	const abertos = r.pontos.filter((p) => p.estado === 'ver' || p.estado === 'corrigir');
	for (const g of Object.keys(GRAV)) {
		const xs = abertos.filter((p) => p.grav === g);
		if (!xs.length) continue;
		l.push(`${NOME_GRAV[g]} (${xs.length})`);
		for (const nome of [...new Set(xs.map((p) => p.grupo))]) {
			const ys = xs.filter((p) => p.grupo === nome);
			l.push(`  ${nome} (${ys.length})`);
			if (g === 'baixa' && !todos) continue;
			const n = todos || g === 'alta' ? ys.length : 10;
			for (const p of ys.slice(0, n)) l.push(`    ${p.estado === 'corrigir' ? '*' : '-'} ${p.titulo}${p.ficheiro ? `  ${p.ficheiro}:${p.linha}` : p.detalhe ? `  (${p.detalhe.slice(0, 80)})` : ''}`);
			if (ys.length > n) l.push(`    … e mais ${ys.length - n} (--todos mostra todos)`);
		}
		l.push('');
	}
	for (const [o, e] of Object.entries(r.erros)) l.push(`[ERRO] Não consegui ler «${ORIGENS[o]}»: ${e}`);
	const c = r.conta;
	l.push(`${c.abertos} em aberto (${c.grav.alta} a ver primeiro, ${c.grav.media} médios, ${c.grav.baixa} pequenos) · ${c.corrigir} por corrigir · ${c.nao} não são problema · ${c.corrigido} corrigidos`);
	return l;
}
/** Terminal: só a segurança, por risco. A última linha é o resumo. */
export function textoSeguranca(r, { todos = false } = {}) {
	const l = [];
	const SINAL = { alta: '!!', ver: '! ', ok: 'ok', nao: '- ' };
	for (const x of r.seguranca.riscos) {
		l.push(`[${SINAL[x.estado]}] ${x.nome}: ${x.abertos ? `${x.abertos} em aberto` : x.estado === 'nao' ? 'por verificar' : 'nada encontrado'}`);
		for (const p of x.provas) if (p.estado === 'nao') l.push(`       por verificar: ${p.nome} (${p.porque})`);
		const xs = r.pontos.filter((p) => p.risco === x.id && (p.estado === 'ver' || p.estado === 'corrigir'));
		const n = todos ? xs.length : Math.max(8, xs.filter((p) => p.grav === 'alta').length);
		for (const p of xs.slice(0, n)) l.push(`     ${p.grav === 'alta' ? '!' : '-'} ${p.grupo}: ${p.titulo}${p.ficheiro ? `  ${p.ficheiro}:${p.linha}` : ''}`);
		if (xs.length > n) l.push(`     … e mais ${xs.length - n} (--todos mostra todos)`);
	}
	for (const o of ['raias', 'seguranca']) if (r.erros[o]) l.push(`[ERRO] ${ORIGENS[o]}: ${r.erros[o]}`);
	const s = r.conta.seguranca;
	l.push('', `Segurança: ${s.alta} a ver primeiro, ${s.media} médios, ${s.baixa} pequenos`);
	return l;
}
export const codigoSeguranca = (r) => (r.erros.raias || r.erros.seguranca ? 2 : r.conta.seguranca.alta + r.conta.seguranca.media ? 1 : 0);
/** 0 em ordem · 1 com pontos altos ou médios em aberto · 2 houve uma origem que não se conseguiu ler */
export const codigoSaida = (r) => (Object.keys(r.erros).length ? 2 : r.conta.aVer ? 1 : 0);
