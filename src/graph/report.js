// GRAPH_REPORT.md: o retrato do código para um agente (ou pessoa) se orientar
// sem ler ficheiros — onde está o acoplamento e o que está partido.
import fs from 'node:fs';
import path from 'node:path';
import { getMeta } from './store.js';
import { symbolAt } from './query.js';

export function relatorio(db, ctx) {
	const kinds = db.prepare('SELECT kind, COUNT(*) n FROM symbols GROUP BY kind ORDER BY n DESC').all();
	const edgeKinds = db.prepare('SELECT kind, COUNT(*) n FROM edges GROUP BY kind ORDER BY n DESC').all();

	// "God nodes": classes de que mais métodos distintos dependem
	// (calculado em JS: um JOIN com LIKE seria classes × arestas)
	const classes = new Map(db.prepare("SELECT name_l, name, file FROM symbols WHERE kind IN ('class','interface','trait','enum')").all().map((r) => [r.name_l, r]));
	const deps = new Map();
	const calledShort = new Set();
	for (const e of db.prepare('SELECT src_l, dst_l, kind FROM edges').iterate()) {
		const i = e.dst_l.indexOf('::');
		if (i !== -1) calledShort.add(e.dst_l.slice(i + 2));
		else if (e.kind === 'fn') calledShort.add(e.dst_l);
		let c = null;
		if (e.kind === 'new' || e.kind === 'extends' || e.kind === 'implements') c = e.dst_l;
		else if ((e.kind === 'static' || e.kind === 'calls') && i > 0 && !e.dst_l.startsWith('*::')) c = e.dst_l.slice(0, i);
		if (!c || !classes.has(c) || e.src_l.startsWith(c + '::')) continue;
		if (!deps.has(c)) deps.set(c, new Set());
		deps.get(c).add(e.src_l);
	}
	const hubs = [...deps]
		.map(([c, s]) => ({ classe: classes.get(c).name, file: classes.get(c).file, dependentes: s.size }))
		.sort((a, b) => b.dependentes - a.dependentes)
		.slice(0, 20);

	// Rotas cujo Controller::metodo não existe no código analisado
	// (o método pode vir de uma classe-pai: symbolAt sobe pela herança)
	const rotasPartidas = db
		.prepare(
			`SELECT e.src AS rota, e.dst AS handler, e.file, e.line FROM edges e
			 WHERE e.kind = 'rota' AND NOT EXISTS (SELECT 1 FROM symbols s WHERE s.name_l = e.dst_l)
			 ORDER BY e.file, e.line`,
		)
		.all()
		.filter((r) => !symbolAt(db, r.handler));

	// Views referenciadas sem ficheiro
	const viewsDir = ctx.cfg.adaptador?.views ? ctx.abs(ctx.cfg.adaptador.views) : null;
	const viewsFalta = [];
	if (viewsDir) {
		for (const r of db.prepare("SELECT DISTINCT dst, file, line, src FROM edges WHERE kind = 'view'").all()) {
			const v = r.dst.slice(5);
			if (!fs.existsSync(path.join(viewsDir, v + '.php'))) viewsFalta.push({ view: v, em: r.src, file: r.file, line: r.line });
		}
	}

	// Métodos públicos sem nenhuma chamada detetada (nem rota, nem $obj->m)
	// Nenhuma chamada com esse nome em lado nenhum (critério largo de propósito:
	// $obj->nome() de qualquer classe conta como uso, para não haver falsos "mortos")
	const semUso = db
		.prepare("SELECT name, name_l, file, sline FROM symbols WHERE kind = 'method' ORDER BY file, sline")
		.all()
		.filter((s) => {
			const m = s.name_l.slice(s.name_l.indexOf('::') + 2);
			return !m.startsWith('__') && !calledShort.has(m);
		})
		.slice(0, 200);

	const models = db.prepare("SELECT name, file, meta FROM symbols WHERE kind = 'model'").all();
	const modelsSemTabela = models.filter((m) => {
		try {
			return !(JSON.parse(m.meta)?.tabelas || []).length;
		} catch {
			return false;
		}
	});

	return { atualizado: getMeta(db, 'atualizado'), kinds, edgeKinds, hubs, rotasPartidas, viewsFalta, semUso, modelsSemTabela: modelsSemTabela.map((m) => ({ model: m.name.slice(6), file: m.file })) };
}

export function relatorioMarkdown(r, projeto) {
	const L = [];
	L.push(`# GRAPH_REPORT — ${projeto}`);
	L.push('');
	L.push(`Gerado pelo faststunt a ${r.atualizado || '?'}. Regenerar: \`faststunt relatorio\`.`);
	L.push('');
	L.push('## Totais');
	L.push('');
	L.push('| Símbolos | n |\n|---|---|');
	for (const k of r.kinds) L.push(`| ${k.kind} | ${k.n} |`);
	L.push('');
	L.push('| Arestas | n |\n|---|---|');
	for (const k of r.edgeKinds) L.push(`| ${k.kind} | ${k.n} |`);
	L.push('');
	L.push('## Classes mais ligadas ("god nodes")');
	L.push('');
	L.push('Mudar uma destas mexe com muito código: ver `faststunt impacto <Classe>` antes.');
	L.push('');
	L.push('| Classe | Métodos dependentes | Ficheiro |\n|---|---|---|');
	for (const h of r.hubs) L.push(`| ${h.classe} | ${h.dependentes} | ${h.file} |`);
	L.push('');
	L.push(`## Rotas com handler inexistente (${r.rotasPartidas.length})`);
	L.push('');
	if (!r.rotasPartidas.length) L.push('Nenhuma.');
	for (const x of r.rotasPartidas) L.push(`- \`${x.rota.slice(5)}\` → \`${x.handler}\` — ${x.file}:${x.line}`);
	L.push('');
	L.push(`## Views referenciadas sem ficheiro (${r.viewsFalta.length})`);
	L.push('');
	if (!r.viewsFalta.length) L.push('Nenhuma.');
	for (const x of r.viewsFalta) L.push(`- \`${x.view}\` em \`${x.em}\` — ${x.file}:${x.line}`);
	L.push('');
	L.push(`## Models sem tabela detetada (${r.modelsSemTabela.length})`);
	L.push('');
	for (const x of r.modelsSemTabela) L.push(`- ${x.model} — ${x.file}`);
	L.push('');
	L.push(`## Métodos sem chamada detetada (${r.semUso.length}${r.semUso.length === 200 ? '+' : ''})`);
	L.push('');
	L.push('Candidatos a código morto — confirmar com grep: chamadas dinâmicas (`$this->$nome()`, callbacks em texto, views) não aparecem no grafo.');
	L.push('');
	for (const x of r.semUso) L.push(`- \`${x.name}\` — ${x.file}:${x.sline}`);
	L.push('');
	return L.join('\n');
}
