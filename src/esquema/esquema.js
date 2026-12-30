// Página "Esquema": diferenças de estrutura da base de dados entre schemas,
// explicadas em linguagem simples, por ordem de resolução, e prontas a passar
// a um chat do projeto.
//
// Segurança: só corre o comando de "esquema.comando" (só no ficheiro de
// configuração, sem shell) e só lê. O painel nunca altera a base de dados.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const VALIDADE = 2 * 60 * 1000;
const caches = new Map(); // chave -> { quando, valor } | { promessa }

const subst = (ctx, s) =>
	String(s)
		.replaceAll('{raiz}', ctx.raiz)
		.replaceAll('{dados}', ctx.dados)
		.replaceAll('{repo}', ctx.abs(ctx.cfg.codigo?.repo || '.'));

/** O JSON vem depois de eventuais avisos na saída: começa na 1.ª linha que abre com "{". */
export function extrairJson(texto) {
	const limpo = String(texto).replace(ANSI, '');
	const m = /^\{/m.exec(limpo);
	if (!m) throw new Error('o comando não devolveu JSON');
	return JSON.parse(limpo.slice(m.index));
}

/** Corre esquema.comando (cache de 2 min). Devolve o JSON tal como veio. */
export const lerEsquema = (ctx, op = {}) => correrJson(ctx, ctx.cfg.esquema || {}, op);

/** Corre um comando só de leitura do ficheiro de configuração ({ comando, cwd }) e devolve { bruto, quando }. */
export function correrJson(ctx, e, { forcar = false, validade = VALIDADE } = {}) {
	if (!Array.isArray(e.comando) || !e.comando.length) return Promise.resolve({ semComando: true });
	const chave = JSON.stringify([e.comando, e.cwd, ctx.file]);
	const cache = caches.get(chave);
	if (cache) {
		if (cache.promessa) return cache.promessa;
		if (!forcar && Date.now() - cache.quando < validade) return Promise.resolve(cache.valor);
	}
	const [cmd, ...args] = e.comando.map((c) => subst(ctx, c));
	const promessa = new Promise((resolve) => {
		let saida = '';
		let erro = '';
		let filho;
		try {
			filho = spawn(cmd === 'node' ? process.execPath : cmd, args, { cwd: subst(ctx, e.cwd || '{repo}'), windowsHide: true, shell: false, env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' } });
		} catch (x) {
			return resolve({ erro: x.message });
		}
		const tempo = setTimeout(() => filho.kill(), 120000);
		filho.stdout.on('data', (b) => (saida += b.toString('utf-8')));
		filho.stderr.on('data', (b) => (erro += b.toString('utf-8')));
		filho.on('error', (x) => (clearTimeout(tempo), resolve({ erro: x.code === 'ENOENT' ? `comando não encontrado: ${e.comando[0]}` : x.message })));
		filho.on('close', () => {
			clearTimeout(tempo);
			try {
				resolve({ bruto: extrairJson(saida), quando: new Date().toISOString() });
			} catch (x) {
				resolve({ erro: `${x.message}${erro.trim() ? ' — ' + erro.trim().split('\n').slice(-3).join(' ') : ''}` });
			}
		});
	}).then((v) => {
		if (v.erro) caches.delete(chave);
		else caches.set(chave, { quando: Date.now(), valor: v });
		return v;
	});
	caches.set(chave, { promessa });
	return promessa;
}

/** Quem usa cada tabela no código, a partir do grafo do Mapa: nome (minúsculas) -> [{ nome, tipo }]. */
export function usoDasTabelas(mapa) {
	const nomeDe = new Map(mapa.nos.map((n) => [n.id, n]));
	const uso = new Map();
	for (const l of mapa.ligacoes) {
		const t = nomeDe.get(l.t);
		if (!t || (t.t !== 'tabela' && t.t !== 'view')) continue;
		const s = nomeDe.get(l.s);
		if (!s) continue;
		const k = t.n.toLowerCase();
		if (!uso.has(k)) uso.set(k, []);
		if (!uso.get(k).some((x) => x.nome === s.n)) uso.get(k).push({ id: s.id, nome: s.n, tipo: s.t });
	}
	return uso;
}

const PASSO = { coluna: 1, tipo: 2, vista: 3, usada: 4, parecida: 5, legado: 6 };

/**
 * Transforma o JSON do comando em pontos a resolver, cada um com explicação,
 * sugestão e passo do percurso. Puro: não lê nada.
 * @param {object} bruto { ambitos: [{ ambito, schemas, tipo, coluna, so_em, fix: { alterar, mao } }], vistas_alheias }
 * @param {Map<string, {nome:string, tipo:string}[]>} uso
 */
export function normalizar(bruto, uso = new Map()) {
	const pontos = [];
	const ambitos = [];
	const usoDe = (tabela) => {
		const t = String(tabela).toLowerCase();
		const exato = uso.get(t) || [];
		const sem = t.replace(/^[a-z]{2,4}_/, '');
		const parecida = !exato.length && sem !== t && uso.has(sem) ? { nome: sem, por: uso.get(sem) } : null;
		return { exato, parecida };
	};

	for (const a of bruto?.ambitos || []) {
		const schemas = a.schemas || [];
		ambitos.push({ ambito: a.ambito, schemas });
		const alterar = a.fix?.alterar || [];
		const mao = a.fix?.mao || [];
		const sqlDe = (tab, col) => alterar.filter((p) => p.tabela === tab && p.coluna === col).map((p) => ({ schema: p.schema, sql: p.sql, de: p.de, para: p.para }));
		const maoDe = (chave) => mao.find((m) => m.coluna === chave)?.motivo || null;

		for (const [chave, falta] of Object.entries(a.coluna || {})) {
			const [tabela, coluna] = chave.split('.');
			const fix = sqlDe(tabela, coluna);
			pontos.push({
				id: `coluna:${a.ambito}:${chave}`,
				tipo: 'coluna',
				ambito: a.ambito,
				tabela,
				coluna,
				tem: schemas.filter((s) => !falta.includes(s)),
				falta,
				fix,
				mao: maoDe(chave),
				uso: usoDe(tabela),
				passo: PASSO.coluna,
				explicar: `A coluna ${coluna} existe na tabela ${tabela} de ${schemas.length - falta.length} schema(s), mas falta em ${falta.join(', ')}. Uma consulta que a use falha nesses schemas.`,
				sugestao: fix.length ? 'O schema:fix trata disto: acrescenta a coluna com a mesma definição. Simular primeiro e aplicar com --aplicar.' : 'Acrescentar a coluna por migration, com a definição dos schemas que já a têm.',
			});
		}

		for (const [chave, assinaturas] of Object.entries(a.tipo || {})) {
			const [tabela, coluna] = chave.split('.');
			const fix = sqlDe(tabela, coluna);
			const motivo = maoDe(chave);
			pontos.push({
				id: `tipo:${a.ambito}:${chave}`,
				tipo: 'tipo',
				ambito: a.ambito,
				tabela,
				coluna,
				tem: Object.keys(assinaturas),
				falta: [],
				assinaturas,
				fix,
				mao: motivo,
				uso: usoDe(tabela),
				passo: PASSO.tipo,
				explicar: `A coluna ${tabela}.${coluna} não tem a mesma definição em todos os schemas. O mesmo código pode gravar num e ser recusado noutro.`,
				sugestao: fix.length ? 'O schema:fix alinha pela definição mais permissiva (não perde dados). Simular primeiro.' : `Fica para decidir à mão${motivo ? ': ' + motivo : ''}. Escolher a definição certa e escrever uma migration.`,
			});
		}

		for (const [tabela, tem] of Object.entries(a.so_em || {})) {
			const u = usoDe(tabela);
			const falta = schemas.filter((s) => !tem.includes(s));
			const tipo = u.exato.length ? 'usada' : u.parecida ? 'parecida' : 'legado';
			const ondeTem = tem.length === 1 ? `só existe em ${tem[0]}` : `existe em ${tem.join(', ')}`;
			pontos.push({
				id: `so_em:${a.ambito}:${tabela}`,
				tipo: 'so_em',
				ambito: a.ambito,
				tabela,
				tem,
				falta,
				fix: [],
				mao: null,
				uso: u,
				classe: tipo,
				passo: PASSO[tipo],
				explicar: `A tabela ${tabela} ${ondeTem} e falta em ${falta.join(', ')}.`,
				sugestao:
					tipo === 'usada'
						? `O código usa-a (${u.exato.length} classe(s)). Ver se falta uma migration que a crie nos outros schemas ou se o Model a devia ler de outro âmbito.`
						: tipo === 'parecida'
							? `O código usa «${u.parecida.nome}», com o mesmo nome sem prefixo. Esta parece a versão antiga: confirmar se os dados já passaram para a nova antes de a pôr de lado.`
							: 'Nenhuma classe do código analisado a usa: é provável que seja legado. Confirmar também no código antigo (fora do grafo) e, se for, renomear para apagar_ com backup.',
			});
		}
	}

	for (const [vista, schemas] of Object.entries(bruto?.vistas_alheias || {})) {
		pontos.push({
			id: `vista:${vista}`,
			tipo: 'vista',
			ambito: 'vistas',
			tabela: vista,
			tem: schemas,
			falta: [],
			fix: [],
			mao: null,
			uso: usoDe(vista.split('.').pop()),
			passo: PASSO.vista,
			explicar: `A vista ${vista} lê dados de schemas de outra empresa (${schemas.join(', ')}).`,
			sugestao: 'Rever se é intencional. Se não for, refazer a vista só com os schemas da própria empresa.',
		});
	}

	pontos.sort((x, y) => x.passo - y.passo || x.ambito.localeCompare(y.ambito) || x.tabela.localeCompare(y.tabela));
	const conta = {};
	for (const p of pontos) conta[p.classe || p.tipo] = (conta[p.classe || p.tipo] || 0) + 1;
	return { ambitos, pontos, conta, gerado: bruto?.gerado || null };
}

const lista = (arr, vazio = '—') => (arr.length ? arr.join(', ') : vazio);

/** Markdown para entregar a um chat do projeto. Puro. */
export function passagemMarkdown(dados, { projeto = '', regras = [], comando = [], quando = new Date().toISOString(), ids = null } = {}) {
	const pontos = ids ? dados.pontos.filter((p) => ids.includes(p.id)) : dados.pontos;
	const l = [];
	l.push(`# Alinhamento do esquema${projeto ? ' — ' + projeto : ''}`);
	l.push('');
	l.push(`Gerado pelo painel faststunt em ${quando.slice(0, 16).replace('T', ' ')}${dados.gerado ? ` (dados de ${String(dados.gerado).slice(0, 16).replace('T', ' ')})` : ''}.`);
	l.push('');
	l.push('## O pedido');
	l.push('');
	l.push('Resolver as diferenças de estrutura entre schemas listadas abaixo, uma a uma, pela ordem indicada.');
	l.push('Para cada ponto: confirmar o estado atual, propor a decisão e esperar aprovação antes de alterar o que quer que seja.');
	l.push('');
	if (regras.length) {
		l.push('## Regras do projeto');
		l.push('');
		for (const r of regras) l.push(`- ${r}`);
		l.push('');
	}
	l.push('## Estado');
	l.push('');
	for (const a of dados.ambitos) l.push(`- Âmbito **${a.ambito}**: ${lista(a.schemas)}`);
	const nomes = { coluna: 'colunas em falta', tipo: 'tipos diferentes', vista: 'vistas com schemas alheios', usada: 'tabelas só nalguns schemas, usadas no código', parecida: 'tabelas só nalguns schemas, com versão nova no código', legado: 'tabelas só nalguns schemas, sem uso no código' };
	const conta = {};
	for (const p of pontos) conta[p.classe || p.tipo] = (conta[p.classe || p.tipo] || 0) + 1;
	for (const [k, n] of Object.entries(conta)) l.push(`- ${n} ${nomes[k] || k}`);
	if (!pontos.length) l.push('- Tudo alinhado: nada a resolver.');
	l.push('');
	if (comando.length) {
		l.push(`Para conferir de novo: \`${comando.join(' ')}\` (só leitura).`);
		l.push('');
	}

	let passo = 0;
	let grupo = null;
	for (const p of pontos) {
		const g = nomes[p.classe || p.tipo];
		if (g !== grupo) {
			grupo = g;
			l.push(`## ${++passo}. ${g[0].toUpperCase() + g.slice(1)}`);
			l.push('');
		}
		l.push(`### ${p.coluna ? `${p.tabela}.${p.coluna}` : p.tabela} · ${p.ambito}`);
		l.push('');
		l.push(p.explicar);
		if (p.tem.length) l.push(`- Existe em: ${lista(p.tem)}`);
		if (p.falta.length) l.push(`- Falta em: ${lista(p.falta)}`);
		if (p.assinaturas) for (const [s, d] of Object.entries(p.assinaturas)) l.push(`- ${s}: \`${d}\``);
		const quem = p.uso.exato.map((u) => `${u.nome} (${u.tipo})`);
		if (quem.length) l.push(`- Usada por: ${quem.slice(0, 12).join(', ')}${quem.length > 12 ? ` e mais ${quem.length - 12}` : ''}`);
		else if (p.uso.parecida) l.push(`- O código usa «${p.uso.parecida.nome}»: ${p.uso.parecida.por.slice(0, 8).map((u) => u.nome).join(', ')}`);
		else l.push('- Usada por: nenhuma classe no código analisado');
		l.push(`- Sugestão: ${p.sugestao}`);
		if (p.fix.length) {
			l.push('');
			l.push('```sql');
			for (const f of p.fix) l.push(`-- ${f.schema}\n${f.sql}`);
			l.push('```');
		}
		l.push('');
	}
	l.push('---');
	l.push('O grafo de uso cobre só as pastas indexadas pelo faststunt: código fora delas (legado, crons, scripts) tem de ser confirmado à parte.');
	return l.join('\n') + '\n';
}

/** Grava a passagem em <dados>/passagens/ e devolve o caminho. */
export function gravarPassagem(ctx, texto, agora = new Date(), prefixo = 'esquema') {
	const pasta = path.join(ctx.dados, 'passagens');
	fs.mkdirSync(pasta, { recursive: true });
	const nome = `${prefixo}-${agora.toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})/, '$1-')}.md`;
	const f = path.join(pasta, nome);
	fs.writeFileSync(f, texto, 'utf-8');
	return f;
}
