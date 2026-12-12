// Perguntas ao grafo. Tudo devolve dados simples (para --json) e as funções
// de formatação ficam no cli.
//
// Certeza das chamadas:
//   'certa'    -> $this->m(), Classe::m(), new Classe() (classe conhecida)
//   'provável' -> $obj->m() (o recetor é uma variável: o tipo não se sabe sem
//                 inferência; listamos à parte para não enganar)

function norm(alvo) {
	return String(alvo).trim().replace('->', '::').replace(/\(\)$/, '').toLowerCase();
}

export function splitTarget(alvo) {
	const a = norm(alvo);
	const i = a.indexOf('::');
	return i === -1 ? { cls: null, m: a, full: a } : { cls: a.slice(0, i), m: a.slice(i + 2), full: a };
}

function parseMeta(r) {
	if (r && r.meta) {
		try {
			r.meta = JSON.parse(r.meta);
		} catch {
			/* fica texto */
		}
	}
	return r;
}

export function onde(db, alvo) {
	const t = splitTarget(alvo);
	const rows = t.cls
		? db.prepare('SELECT file, kind, name, sline, eline, meta FROM symbols WHERE name_l = ?').all(t.full)
		: db
				.prepare(
					`SELECT file, kind, name, sline, eline, meta FROM symbols
					 WHERE name_l = ? OR name_l = 'rota:' || ? OR name_l = 'model:' || ?
					    OR (kind = 'method' AND name_l LIKE '%::' || ?)
					 ORDER BY CASE kind WHEN 'class' THEN 0 WHEN 'interface' THEN 0 WHEN 'trait' THEN 0 ELSE 1 END, file, sline`,
				)
				.all(t.full, t.full, t.full, t.m);
	return rows.map(parseMeta);
}

/** Classes descendentes de cls (minúsculas), recursivo. */
function subclasses(db, cls) {
	const out = new Set();
	const q = db.prepare("SELECT src_l FROM edges WHERE kind = 'extends' AND dst_l = ?");
	const stack = [cls];
	while (stack.length) {
		const c = stack.pop();
		for (const r of q.all(c)) if (!out.has(r.src_l)) {
			out.add(r.src_l);
			stack.push(r.src_l);
		}
	}
	return out;
}

function definedIn(db, cls, m) {
	return !!db.prepare('SELECT 1 FROM symbols WHERE name_l = ? LIMIT 1').get(`${cls}::${m}`);
}

function isClass(db, name) {
	return !!db.prepare("SELECT 1 FROM symbols WHERE name_l = ? AND kind IN ('class','interface','trait','enum') LIMIT 1").get(name);
}

export function quemChama(db, alvo, { incertos = true } = {}) {
	const t = splitTarget(alvo);
	const sel = 'SELECT src, dst, kind, file, line FROM edges WHERE ';
	let rows = [];
	if (t.full.startsWith('tabela:') || t.full.startsWith('view:')) {
		rows = db.prepare(sel + 'dst_l = ?').all(t.full).map((r) => ({ ...r, certeza: 'certa' }));
	} else if (t.cls) {
		// Chamadas diretas + via subclasses que herdam o método sem o redefinir
		const alvos = [t.full];
		for (const s of subclasses(db, t.cls)) if (!definedIn(db, s, t.m)) alvos.push(`${s}::${t.m}`);
		const q = db.prepare(sel + 'dst_l = ?');
		for (const a of alvos) rows.push(...q.all(a).map((r) => ({ ...r, certeza: 'certa' })));
		if (incertos) rows.push(...q.all(`*::${t.m}`).map((r) => ({ ...r, certeza: 'provável' })));
	} else if (isClass(db, t.full)) {
		rows = db
			.prepare(sel + "(dst_l = ? AND kind IN ('new','extends','implements')) OR dst_l LIKE ? ESCAPE '\\'")
			.all(t.full, `${t.full.replace(/[%_\\]/g, '\\$&')}::%`)
			.map((r) => ({ ...r, certeza: 'certa' }));
	} else {
		rows = db
			.prepare(sel + "dst_l LIKE ? ESCAPE '\\' OR (kind = 'fn' AND dst_l = ?)")
			.all(`%::${t.m.replace(/[%_\\]/g, '\\$&')}`, t.m)
			.map((r) => ({ ...r, certeza: r.dst.startsWith('*::') ? 'provável' : 'certa' }));
		if (!incertos) rows = rows.filter((r) => r.certeza === 'certa');
	}
	// a própria classe a chamar-se via $this não é "quem usa a classe"
	return dedupe(rows);
}

function dedupe(rows) {
	const seen = new Set();
	return rows.filter((r) => {
		const k = `${r.src}|${r.dst}|${r.file}|${r.line}`;
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}

export function chama(db, alvo) {
	const t = splitTarget(alvo);
	const fns = new Set(db.prepare("SELECT name_l FROM symbols WHERE kind = 'function'").all().map((r) => r.name_l));
	const rows = t.cls
		? db.prepare('SELECT src, dst, kind, file, line FROM edges WHERE src_l = ? ORDER BY line').all(t.full)
		: db.prepare("SELECT src, dst, kind, file, line FROM edges WHERE src_l = ? OR src_l LIKE ? ESCAPE '\\' ORDER BY file, line").all(t.full, `${t.full.replace(/[%_\\]/g, '\\$&')}::%`);
	// funções nativas do PHP (count, array_map...) são ruído: só as do projeto
	return rows.filter((r) => r.kind !== 'fn' || fns.has(r.dst.toLowerCase()));
}

function tabelasDe(db, cls) {
	return db.prepare("SELECT DISTINCT dst FROM edges WHERE src_l = ? AND kind IN ('tabela','usa')").all(cls).map((r) => r.dst.slice(7));
}

/** Símbolo de Classe::m, subindo pela herança quando o método vem do pai. */
export function symbolAt(db, name) {
	const q = db.prepare('SELECT name, file, sline, eline, kind FROM symbols WHERE name_l = ? LIMIT 1');
	const direct = q.get(name.toLowerCase());
	if (direct || !name.includes('::')) return direct || null;
	const [c0, m] = name.toLowerCase().split('::');
	const up = db.prepare("SELECT dst_l FROM edges WHERE src_l = ? AND kind = 'extends' LIMIT 1");
	const visto = new Set([c0]);
	let c = c0;
	for (let i = 0; i < 10; i++) {
		const p = up.get(c)?.dst_l;
		if (!p || visto.has(p)) return null;
		visto.add(p);
		const s = q.get(`${p}::${m}`);
		if (s) return { ...s, herdado: true };
		c = p;
	}
	return null;
}

/** Caminho completo de uma rota: handler -> métodos -> models -> tabelas -> views. */
export function rota(db, alvo, { profundidade = 3 } = {}) {
	const a = norm(alvo).replace(/^rota:/, '');
	const rotas = db
		.prepare("SELECT file, name, sline, meta FROM symbols WHERE kind = 'rota' AND (name_l = ? OR json_extract(meta, '$.caminho') = ? OR name_l LIKE ? ESCAPE '\\')")
		.all(`rota:${a}`, alvo, `rota:%${a.replace(/[%_\\]/g, '\\$&')}%`)
		.map(parseMeta);
	const exact = rotas.filter((r) => r.name.toLowerCase() === `rota:${a}` || r.meta?.caminho === alvo);
	const lista = exact.length ? exact : rotas;
	return lista.slice(0, 10).map((r) => {
		const h = db.prepare("SELECT dst FROM edges WHERE src_l = ? AND kind = 'rota'").get(r.name.toLowerCase());
		const handler = h ? h.dst : null;
		return { rota: r.name.slice(5), ficheiro: r.file, linha: r.sline, ...r.meta, ...(handler ? percorrer(db, handler, profundidade) : { handlerExiste: false }) };
	});
}

export function percorrer(db, inicio, profundidade = 3) {
	const handlerSym = symbolAt(db, inicio);
	const metodos = [];
	const classes = new Map(); // cls_l -> nome
	const views = new Set();
	const incertas = new Set();
	const visto = new Set([inicio.toLowerCase()]);
	let fila = [inicio];
	const addClass = (c) => {
		const l = c.toLowerCase();
		if (!classes.has(l)) classes.set(l, c);
	};
	for (let d = 0; d <= profundidade && fila.length; d++) {
		const prox = [];
		for (const m of fila) {
			const s = symbolAt(db, m);
			metodos.push({ metodo: s?.herdado ? `${m} (herdado de ${s.name})` : m, nivel: d, ficheiro: s?.file || null, linhas: s ? [s.sline, s.eline] : null });
			if (m.includes('::')) addClass(m.split('::')[0]);
			for (const e of chama(db, s?.name || m)) {
				if (e.kind === 'view') views.add(e.dst.slice(5));
				else if (e.kind === 'new') addClass(e.dst);
				else if (e.dst.startsWith('*::')) incertas.add(e.dst.slice(3));
				else if (e.kind === 'calls' || e.kind === 'static' || e.kind === 'fn') {
					const l = e.dst.toLowerCase();
					if (e.dst.includes('::')) addClass(e.dst.split('::')[0]);
					if (!visto.has(l) && symbolAt(db, e.dst)) {
						visto.add(l);
						prox.push(e.dst);
					}
				}
			}
		}
		fila = prox;
	}
	const models = [];
	for (const [l, nome] of classes) {
		const t = tabelasDe(db, l);
		if (t.length) models.push({ model: nome, tabelas: t });
	}
	return {
		handler: inicio,
		handlerExiste: !!handlerSym,
		metodos,
		models,
		tabelas: [...new Set(models.flatMap((m) => m.tabelas))],
		views: [...views],
		chamadasSemClasse: [...incertas].slice(0, 30),
	};
}

/** Quem é afetado se `alvo` mudar (BFS inverso). Aceita Classe, Classe::m, tabela:x. */
export function impacto(db, alvo, { profundidade = 3 } = {}) {
	const t = splitTarget(alvo);
	let inicio = [t.full];
	if (t.full.startsWith('tabela:')) {
		inicio = db.prepare("SELECT DISTINCT src FROM edges WHERE dst_l = ? AND kind IN ('tabela','usa')").all(t.full).map((r) => r.src);
	}
	const afetados = new Map(); // nome_l -> {nome, nivel, via}
	const rotas = new Map();
	const visto = new Set(inicio.map((x) => x.toLowerCase()));
	let fila = inicio;
	for (let d = 1; d <= profundidade && fila.length; d++) {
		const prox = [];
		for (const n of fila) {
			for (const r of quemChama(db, n, { incertos: false })) {
				if (r.src.startsWith('rota:')) {
					rotas.set(r.src, { rota: r.src.slice(5), handler: r.dst, ficheiro: r.file, linha: r.line });
					continue;
				}
				// sobe de método para a sua classe quando a mudança é numa classe
				const l = r.src.toLowerCase();
				if (visto.has(l)) continue;
				visto.add(l);
				afetados.set(l, { nome: r.src, nivel: d, via: n, ficheiro: r.file, linha: r.line });
				prox.push(r.src);
			}
		}
		fila = prox;
	}
	return { alvo, inicio, afetados: [...afetados.values()], rotas: [...rotas.values()] };
}
