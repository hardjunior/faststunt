// Página "Diagramas", parte da base de dados: das tabelas, chaves, vistas,
// procedimentos e triggers (JSON do comando "diagrama.comando") tira
//   - as ligações: chave estrangeira real, JOIN escrito numa vista, ou nome da coluna;
//   - o que cada vista lê e une, e o que cada procedimento e trigger faz;
//   - as melhorias possíveis, por gravidade, com o motivo.
// Funções puras: não lê ficheiros nem fala com a base de dados.

const semTextos = (sql) => String(sql || '').replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^'\\]|\\.|'')*'/g, "''");
const uniq = (xs) => [...new Set(xs)];
const chaveDe = (schema, tabela) => `${schema}.${tabela}`;

/** Parte um SELECT nos UNION do nível de fora. */
export function partirUnioes(sql) {
	const t = semTextos(sql);
	const partes = [];
	let nivel = 0;
	let ini = 0;
	let tudo = true;
	const re = /[()]|\bunion\b(\s+all\b)?/gi;
	for (let m; (m = re.exec(t)); ) {
		if (m[0] === '(') nivel++;
		else if (m[0] === ')') nivel--;
		else if (nivel === 0) {
			partes.push(t.slice(ini, m.index));
			ini = re.lastIndex;
			if (!m[1]) tudo = false;
		}
	}
	partes.push(t.slice(ini));
	return { partes, tudo };
}

/** Tabelas que um SELECT lê e pares de colunas que junta (resolvendo os alias). */
export function lerSelect(sql) {
	const t = semTextos(sql);
	const alias = new Map();
	const fontes = [];
	const re = /(?:\bfrom|\bjoin|,)[\s(]*`([^`]+)`\.`([^`]+)`(?!\.)(?:\s+(?:as\s+)?`([^`]+)`)?(?=\s|\)|$|,)/gi;
	for (let m; (m = re.exec(t)); ) {
		// numa lista de colunas "`a`.`b` AS `c`" também há vírgulas: só conta depois de um FROM/JOIN
		if (m[0][0] === ',' && !/\bfrom\b(?:(?!\b(?:select|where|on|group|order)\b)[\s\S])*$/i.test(t.slice(0, m.index))) continue;
		fontes.push({ schema: m[1], tabela: m[2] });
		alias.set(m[3] || m[2], { schema: m[1], tabela: m[2] });
	}
	const juncoes = [];
	const col = '(?:`[^`]+`\\.)?`([^`]+)`\\.`([^`]+)`';
	const ig = new RegExp(`${col}\\s*=\\s*${col}`, 'g');
	for (let m; (m = ig.exec(t)); ) {
		const a = alias.get(m[1]);
		const b = alias.get(m[3]);
		if (a && b && chaveDe(a.schema, a.tabela) !== chaveDe(b.schema, b.tabela)) juncoes.push([{ ...a, coluna: m[2] }, { ...b, coluna: m[4] }]);
	}
	const vistas = new Set();
	return { fontes: fontes.filter((f) => !vistas.has(chaveDe(f.schema, f.tabela)) && vistas.add(chaveDe(f.schema, f.tabela))), juncoes };
}

/** Tabelas que o corpo de um procedimento ou trigger lê e escreve. */
export function lerCorpo(sql, schema) {
	const t = semTextos(sql);
	const nome = '`?([A-Za-z_]\\w*)`?(?:\\.`?([A-Za-z_]\\w*)`?)?';
	const achar = (rx) => uniq([...t.matchAll(new RegExp(rx + nome, 'gi'))].map((m) => (m[2] ? chaveDe(m[1], m[2]) : chaveDe(schema, m[1]))));
	const escreve = achar('\\b(?:insert\\s+(?:ignore\\s+)?into|replace\\s+into|delete\\s+from|(?<!key\\s)(?<!for\\s)update)\\s+');
	return { escreve, le: achar('\\b(?:(?<!delete\\s)from|join)\\s+').filter((x) => !escreve.includes(x)), define: uniq([...t.matchAll(/\bset\s+new\.`?(\w+)/gi)].map((m) => m[1])) };
}

const chaveUnica = (t, col) => t.indices.some((i) => i.unico && !i.parcial && i.colunas.length === 1 && i.colunas[0].toLowerCase() === col.toLowerCase());
const temIndice = (t, col) => t.indices.some((i) => i.colunas[0]?.toLowerCase() === col.toLowerCase());
const primaria = (t) => t.indices.find((i) => i.nome === 'PRIMARY')?.colunas || [];
const coluna = (t, c) => t.colunas.find((x) => x.nome.toLowerCase() === c.toLowerCase());
const familia = (tipo) => (/int|decimal|float|double|bit/i.test(tipo) ? 'número' : /char|text|enum|set/i.test(tipo) ? 'texto' : /date|time|year/i.test(tipo) ? 'data' : 'outro');
const contem = (sql, nome) => new RegExp(`\\b${nome}\\b`, 'i').test(sql);

/** A 1.ª tabela mestra que existe. nomes: "tabela", "schema.tabela" ou uma lista deles. */
const mestre = (nomes, schema, tabs) => [nomes].flat().map((n) => tabs.get(n.includes('.') ? n : chaveDe(schema, n))).find((t) => t && !t.lixo);

/** A tabela para onde aponta uma coluna, pelo nome (ou null). mestres: { coluna: "tabela" | [..] }. */
function paiPeloNome(tabela, col, schema, tabs, geral, mestres) {
	const c = col.nome.toLowerCase();
	if (mestres[c]) {
		const pai = mestre(mestres[c], schema, tabs);
		return pai && pai !== tabela && coluna(pai, c) ? { pai, ref: coluna(pai, c).nome } : null;
	}
	const base = /^(?:cod|codigo|id)_(.+)$/.exec(c)?.[1] || /^(.+)_(?:cod|codigo|id)$/.exec(c)?.[1];
	if (!base) return null;
	for (const s of uniq([schema, geral]))
		for (const n of [base, base + 's', base + 'es']) {
			const pai = tabs.get(chaveDe(s, n));
			const pk = pai && primaria(pai);
			// sem chave primária ainda se reconhece o destino pela coluna "codigo"/"id"
			const ref = pk?.length === 1 ? pk[0] : pai && !pk.length ? (coluna(pai, 'codigo') || coluna(pai, 'id'))?.nome : null;
			if (pai && pai !== tabela && ref) return { pai, ref };
		}
	return null;
}

const APAGAR = /^apagar/i;
const GRAV = { alta: 0, media: 1, baixa: 2 };

/**
 * Analisa um schema.
 * @param bruto   { geral, schemas: { nome: { tabelas, vistas, rotinas, triggers } } }
 * @param schema  o schema a desenhar
 * @param opcoes  { mestres: { num_func: "registo" } }
 */
export function analisar(bruto, schema, { mestres = {} } = {}) {
	const tudo = bruto.schemas || {};
	if (!tudo[schema]) throw new Error(`schema desconhecido: ${schema}`);
	// o que está marcado para apagar não se desenha nem se analisa; só se avisa quando algo em uso ainda depende dele
	const este = { ...tudo[schema], vistas: tudo[schema].vistas.filter((v) => !APAGAR.test(v.nome)), rotinas: tudo[schema].rotinas.filter((r) => !APAGAR.test(r.nome)), triggers: tudo[schema].triggers.filter((g) => !APAGAR.test(g.nome) && !APAGAR.test(g.tabela)) };
	const tabs = new Map();
	for (const [s, d] of Object.entries(tudo)) for (const t of d.tabelas) tabs.set(chaveDe(s, t.nome), Object.assign(t, { id: chaveDe(s, t.nome), schema: s, lixo: t.lixo || APAGAR.test(t.nome) }));
	const saoMestras = new Set(Object.values(mestres).map((n) => mestre(n, schema, tabs)?.id));
	const nomesVista = new Set(Object.entries(tudo).flatMap(([s, d]) => d.vistas.map((v) => chaveDe(s, v.nome))));

	// ---------------------------------------------------------------- ligações
	const ligs = new Map();
	const ligar = (filho, cols, pai, refs, origem, extra = {}) => {
		const id = `${filho.id}(${cols.join(',')})>${pai.id}(${refs.join(',')})`.toLowerCase();
		const ja = ligs.get(id);
		if (ja) {
			if (extra.vista && !ja.vistas.includes(extra.vista)) ja.vistas.push(extra.vista);
			return;
		}
		ligs.set(id, { id, s: filho.id, t: pai.id, cols, refs, origem, vistas: extra.vista ? [extra.vista] : [], card: cols.length === 1 && chaveUnica(filho, cols[0]) ? '1:1' : 'N:1', ...(extra.fk ? { fk: extra.fk } : {}) });
	};
	for (const t of este.tabelas)
		for (const k of t.chaves) {
			const pai = tabs.get(chaveDe(k.schema, k.tabela));
			if (pai) ligar(t, k.colunas, pai, k.refs, 'fk', { fk: { nome: k.nome, aoApagar: k.ao_apagar, aoMudar: k.ao_mudar } });
		}
	const vistas = este.vistas.map((v) => {
		const { partes, tudo: todas } = partirUnioes(v.sql);
		const lidas = partes.map(lerSelect);
		for (const p of lidas)
			for (const [a, b] of p.juncoes) {
				const A = tabs.get(chaveDe(a.schema, a.tabela));
				const B = tabs.get(chaveDe(b.schema, b.tabela));
				if (!A || !B || (A.schema !== schema && B.schema !== schema)) continue; // vistas sobre vistas, outros schemas
				// o pai é o lado cuja coluna não se repete; sem isso não se sabe a direção
				// (se nenhum dos dois se repete, o pai é a tabela mestra)
				const uB = chaveUnica(B, b.coluna) && !(chaveUnica(A, a.coluna) && saoMestras.has(A.id) && !saoMestras.has(B.id));
				if (uB) ligar(A, [a.coluna], B, [b.coluna], 'vista', { vista: v.nome });
				else if (chaveUnica(A, a.coluna)) ligar(B, [b.coluna], A, [a.coluna], 'vista', { vista: v.nome });
			}
		const fontes = lidas.map((p) => p.fontes.map((f) => chaveDe(f.schema, f.tabela)));
		return { id: chaveDe(schema, v.nome), nome: v.nome, partes: fontes, uniao: partes.length > 1 ? (todas ? 'UNION ALL' : 'UNION') : null, juncoes: lidas.reduce((n, p) => n + p.juncoes.length, 0), le: uniq(fontes.flat()) };
	});
	for (const t of este.tabelas) {
		if (t.lixo) continue;
		for (const c of t.colunas) {
			if ([...ligs.values()].some((l) => l.s === t.id && l.cols.length === 1 && l.cols[0].toLowerCase() === c.nome.toLowerCase())) continue;
			const p = paiPeloNome(t, c, schema, tabs, bruto.geral, mestres);
			if (p && !p.pai.lixo) ligar(t, [c.nome], p.pai, [p.ref], 'nome');
		}
	}
	const ligacoes = [...ligs.values()];

	// ---------------------------------------------------------------- rotinas e triggers
	const rotinas = este.rotinas.map((r) => ({ id: chaveDe(schema, r.nome) + '()', nome: r.nome, tipo: r.tipo, parametros: r.parametros, sql: r.sql, ...lerCorpo(r.sql, schema) }));
	const triggers = este.triggers.map((g) => ({ id: chaveDe(schema, g.nome) + '#', nome: g.nome, tabela: chaveDe(schema, g.tabela), quando: g.quando, evento: g.evento, ordem: g.ordem, sql: g.sql, ...lerCorpo(g.sql, schema) }));

	// ---------------------------------------------------------------- melhorias
	const m = [];
	const add = (tipo, grav, alvo, titulo, motivo, sugestao, sql = '') => m.push({ id: `${tipo}:${alvo}:${m.length}`, tipo, grav, alvo, titulo, motivo, sugestao, sql });
	const q = (t) => `\`${t.schema}\`.\`${t.nome}\``;
	for (const t of este.tabelas) {
		if (t.lixo) continue;
		if (!primaria(t).length) {
			const c = coluna(t, 'codigo') || coluna(t, 'id');
			const auto = c && /auto_increment/i.test(c.extra);
			add('sem-pk', 'alta', t.id, `${t.nome} não tem chave primária`,
				`Sem chave primária podem entrar linhas repetidas e um UPDATE ou DELETE pelo ${c ? `«${c.nome}»` : 'código'} pode apanhar mais do que uma.${c && !auto ? ` O «${c.nome}» também não tem AUTO_INCREMENT: quem grava sem o indicar fica com 0 ou com erro.` : ''}`,
				c ? `Confirmar primeiro que «${c.nome}» não tem repetidos, nulos nem zeros (a consulta tem de vir vazia). Só depois criar a chave, por migration.` : 'Escolher a coluna (ou o par de colunas) que identifica cada linha.',
				c ? `-- só leitura: tem de vir vazia\nSELECT \`${c.nome}\`, COUNT(*) FROM ${q(t)} GROUP BY \`${c.nome}\` HAVING COUNT(*) > 1 OR \`${c.nome}\` IS NULL OR \`${c.nome}\` = 0;` : '');
		}
		if (/myisam/i.test(t.motor || '')) add('motor', 'media', t.id, `${t.nome} usa MyISAM`, 'O MyISAM não tem transações nem chaves estrangeiras, e uma falha a meio de uma gravação pode estragar a tabela.', 'Passar para InnoDB, por migration.', `ALTER TABLE ${q(t)} ENGINE=InnoDB;`);
		for (const i of t.indices) {
			const maior = !i.unico && !i.parcial && i.tipo === 'BTREE' && t.indices.find((o) => o !== i && o.tipo === 'BTREE' && !o.parcial && i.colunas.every((c, n) => o.colunas[n] === c) && (o.colunas.length > i.colunas.length || o.unico || o.nome < i.nome));
			if (maior) add('indice-repetido', 'baixa', t.id, `${t.nome}: o índice ${i.nome} está a mais`, `O índice ${maior.nome} (${maior.colunas.join(', ')}) já serve as pesquisas por ${i.colunas.join(', ')}. Cada índice a mais atrasa as gravações.`, 'Remover o índice repetido, depois de confirmar que nenhuma consulta o força pelo nome.', `ALTER TABLE ${q(t)} DROP INDEX \`${i.nome}\`;`);
		}
	}
	const vistos = new Set();
	for (const l of ligacoes) {
		const f = tabs.get(l.s);
		const p = tabs.get(l.t);
		if (l.origem === 'fk') {
			if (p.lixo && !f.lixo) add('fk-lixo', 'media', f.id, `${f.nome} depende de ${p.nome}, marcada para apagar`, `A chave ${l.fk.nome} liga uma tabela em uso a uma cópia ou tabela a apagar: impede a limpeza e valida contra dados mortos.`, 'Reapontar a chave para a tabela certa, por migration, antes de apagar.');
			continue;
		}
		if (f.lixo || p.lixo || f.schema !== schema || vistos.has(`${f.id}.${l.cols[0]}`.toLowerCase())) continue;
		const a = coluna(f, l.cols[0]);
		const b = coluna(p, l.refs[0]);
		if (!a || !b) continue;
		vistos.add(`${f.id}.${l.cols[0]}`.toLowerCase());
		const fonte = l.origem === 'vista' ? `a vista ${l.vistas[0]} junta-as` : 'pelo nome da coluna';
		const palpite = l.origem === 'nome' && !mestres[a.nome.toLowerCase()]; // cod_x -> x pode ser outra coisa (ex.: um número)
		const fa = familia(a.tipo);
		const fb = familia(b.tipo);
		const orfaos = `-- só leitura: quantas linhas não têm correspondência\nSELECT COUNT(*) FROM ${q(f)} f LEFT JOIN ${q(p)} p ON p.\`${b.nome}\` = f.\`${a.nome}\` WHERE f.\`${a.nome}\` IS NOT NULL AND p.\`${b.nome}\` IS NULL;`;
		if (fa !== fb) add('tipo', palpite ? 'media' : 'alta', f.id, `${f.nome}.${a.nome} é ${fa} e ${p.nome}.${b.nome} é ${fb}`, `${palpite ? 'Se forem a mesma informação (é um palpite pelo nome: confirmar primeiro), está' : `São a mesma informação (${fonte}),`} guardada de duas formas (${a.tipo} e ${b.tipo}): a comparação converte linha a linha, não usa o índice e pode juntar mal.`, 'Medir os valores que não convertem e depois igualar os tipos, por migration.', orfaos);
		else if (a.collation && b.collation && a.collation !== b.collation) add('tipo', 'media', f.id, `${f.nome}.${a.nome} e ${p.nome}.${b.nome} têm collations diferentes`, `${a.collation} e ${b.collation}: ao juntá-las (${fonte}) a base de dados converte os valores e pode deixar de usar o índice.`, 'Igualar a collation à da tabela principal, por migration.');
		if (!temIndice(f, a.nome)) add('sem-indice', f.linhas > 5000 ? 'media' : 'baixa', f.id, `${f.nome}.${a.nome} não tem índice`, `Aponta para ${p.nome}.${b.nome} (${fonte}) e sem índice cada pesquisa por esta coluna lê a tabela toda (cerca de ${f.linhas} linhas).`, 'Criar o índice, por migration, se houver consultas que filtrem ou juntem por esta coluna.', `ALTER TABLE ${q(f)} ADD INDEX \`idx_${f.nome}_${a.nome}\` (\`${a.nome}\`);`);
		if (f.schema === p.schema && l.origem === 'vista') add('sem-fk', 'baixa', f.id, `${f.nome}.${a.nome} → ${p.nome}: ligação sem chave estrangeira`, `A vista ${l.vistas[0]} confia nesta ligação, mas nada impede valores que não existem em ${p.nome}.`, 'Começar por medir as linhas sem correspondência. A chave só se cria quando forem 0 e as gravações já validarem o valor.', orfaos);
	}
	const porEvento = new Map();
	for (const g of triggers) {
		if (tabs.get(g.tabela)?.lixo) continue;
		const k = `${g.tabela}|${g.quando}|${g.evento}`;
		porEvento.set(k, [...(porEvento.get(k) || []), g]);
		const dup = /\bsignal\b/i.test(g.sql) && [...g.sql.matchAll(/where\s+`?(\w+)`?\s*=\s*new\.`?\1`?/gi)].map((x) => x[1]);
		if (dup?.length) add('trigger-unico', 'media', g.tabela, `${g.nome} faz o trabalho de uma chave única`, `O trigger procura repetidos em ${uniq(dup).join(', ')} antes de gravar. Duas gravações ao mesmo tempo passam ambas, porque nenhuma vê a outra${g.evento === 'INSERT' ? ', e as alterações (UPDATE) não são verificadas' : ''}.`, 'Uma chave UNIQUE por coluna garante o mesmo sem falhas. Os vazios têm de passar a NULL, porque dois textos vazios contam como repetidos.');
	}
	for (const gs of porEvento.values()) {
		gs.sort((a, b) => a.ordem - b.ordem);
		gs.forEach((g, i) => {
			const depois = gs.slice(i + 1).find((o) => g.define.length && g.define.every((c) => o.define.includes(c)));
			if (depois) add('trigger-repetido', 'media', g.tabela, `${g.nome} é refeito por ${depois.nome}`, `Os dois correm em cada ${g.evento} e definem ${g.define.join(', ')}. Só fica o valor do último; o primeiro só gasta tempo e confunde quem lê.`, `Comparar as duas fórmulas e ficar só com ${depois.nome}, por migration.`);
		});
	}
	for (const v of vistas) {
		const lixo = v.le.filter((x) => tabs.get(x)?.lixo);
		const falta = v.le.filter((x) => !tabs.has(x) && !nomesVista.has(x) && tudo[x.split('.')[0]]);
		if (falta.length) add('vista-partida', 'alta', v.id, `${v.nome} lê tabelas que não existem`, `Faltam: ${falta.join(', ')}. A vista dá erro quando é usada.`, 'Refazer a vista ou retirá-la, se ninguém a usa.');
		if (lixo.length) add('vista-lixo', 'media', v.id, `${v.nome} lê tabelas marcadas para apagar`, `Lê ${lixo.join(', ')}: quando forem apagadas a vista parte.`, 'Apontar a vista para as tabelas atuais.');
	}
	m.sort((a, b) => GRAV[a.grav] - GRAV[b.grav] || (a.tipo < b.tipo ? -1 : a.tipo > b.tipo ? 1 : a.titulo < b.titulo ? -1 : 1));

	const emUso = (x) => !tabs.get(x)?.lixo;
	const ligs2 = ligacoes.filter((l) => emUso(l.s) && emUso(l.t));
	const limpo = (o) => ({ ...o, le: o.le.filter(emUso), ...(o.escreve ? { escreve: o.escreve.filter(emUso) } : {}), ...(o.partes ? { partes: o.partes.map((p) => p.filter(emUso)) } : {}) });
	const trigs = triggers.filter((g) => emUso(g.tabela));
	// tabelas de outros schemas que as ligações referem entram resumidas
	const fora = uniq(ligs2.flatMap((l) => [l.s, l.t])).filter((x) => tabs.get(x).schema !== schema);
	const resumo = (t) => ({
		id: t.id, nome: t.nome, schema: t.schema, linhas: t.linhas, motor: t.motor, collation: t.collation, semPk: !primaria(t).length, fora: t.schema !== schema,
		colunas: t.colunas.map((c) => ({ nome: c.nome, tipo: c.tipo, nulo: c.nulo, auto: /auto_increment/i.test(c.extra), pk: primaria(t).includes(c.nome), unica: chaveUnica(t, c.nome), indice: temIndice(t, c.nome), liga: ligs2.some((l) => l.s === t.id && l.cols.includes(c.nome)), fk: ligs2.some((l) => l.origem === 'fk' && l.s === t.id && l.cols.includes(c.nome)) })),
		indices: t.indices,
	});
	return {
		schema,
		tabelas: [...este.tabelas.filter((t) => !t.lixo), ...fora.map((x) => tabs.get(x))].map(resumo),
		ligacoes: ligs2, vistas: vistas.map(limpo), rotinas: rotinas.map(limpo), triggers: trigs.map(limpo), melhorias: m,
		conta: { tabelas: este.tabelas.filter((t) => !t.lixo).length, lixo: este.tabelas.filter((t) => t.lixo).length, semPk: este.tabelas.filter((t) => !t.lixo && !primaria(t).length).length, fk: ligs2.filter((l) => l.origem === 'fk').length, provaveis: ligs2.filter((l) => l.origem !== 'fk').length, vistas: vistas.length, unioes: vistas.filter((v) => v.uniao).length, rotinas: rotinas.length, triggers: trigs.length },
	};
}

const NOME_GRAV = { alta: 'Importantes', media: 'Médias', baixa: 'Pequenas' };

/** Markdown das melhorias, para entregar a uma conversa do projeto. */
export function passagemMelhorias(d, { projeto = '', regras = [], ids = null, gerado = '' } = {}) {
	const pontos = ids ? d.melhorias.filter((x) => ids.includes(x.id)) : d.melhorias;
	const l = [`# Melhorias da base de dados — ${projeto ? projeto + ' · ' : ''}${d.schema}`, '', `Dados lidos em ${String(gerado).slice(0, 16).replace('T', ' ')}. São sugestões automáticas a partir da estrutura: ninguém leu as linhas das tabelas.`, '', '## O pedido', '', 'Para cada ponto: confirmar o estado atual, dizer se faz sentido, propor a alteração e esperar aprovação antes de mexer.', ''];
	if (regras.length) l.push('## Regras do projeto', '', ...regras.map((r) => `- ${r}`), '');
	for (const g of Object.keys(GRAV)) {
		const xs = pontos.filter((p) => p.grav === g);
		if (!xs.length) continue;
		l.push(`## ${NOME_GRAV[g]} (${xs.length})`, '');
		for (const p of xs) {
			l.push(`### ${p.titulo}`, '', p.motivo, '', `Sugestão: ${p.sugestao}`, '');
			if (p.sql) l.push('```sql', p.sql, '```', '');
		}
	}
	return l.join('\n') + '\n';
}

/** Área do negócio de cada tabela (escreve t.area) e a lista das áreas, da maior para a menor. */
export function areasDasTabelas(tabelas, est, regras = []) {
	const doGrafo = new Map((est?.nos || []).filter((n) => n.tipo === 'tabela' && n.dominio).map((n) => [n.nome.toLowerCase(), n.dominio]));
	const conta = new Map();
	for (const t of tabelas) {
		const r = regras.find((x) => new RegExp(x.padrao, 'i').test(t.nome));
		t.area = doGrafo.get(t.nome.toLowerCase()) || r?.nome || 'Outros';
		if (!t.fora) conta.set(t.area, (conta.get(t.area) || 0) + 1);
	}
	return [...conta].map(([nome, total]) => ({ nome, total })).sort((a, b) => (a.nome === 'Outros') - (b.nome === 'Outros') || b.total - a.total);
}
