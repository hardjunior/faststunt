// Dados do "Mapa" da página: o grafo ao nível das classes (não dos métodos),
// para se poder ver e navegar num projeto com milhares de ficheiros.
//
//   nós:      classes (tipo pela pasta/nome), tabelas, views, grupos de rotas
//   ligações: agregadas por par de nós, com peso (n.º de chamadas) e tipo
//   grupos:   por pasta, por tipo ou por comunidade (propagação de rótulos,
//             o equivalente leve aos "subsistemas" do Graphify)
//
// Os métodos só aparecem no detalhe de cada nó (detalheNo).
import fs from 'node:fs';
import path from 'node:path';
import { getMeta } from './store.js';
import { impacto } from './query.js';

// Tipos por omissão: o primeiro padrão que casar com o caminho decide.
// Configurável em ui.mapa.tipos: [{ "tipo": "repositorio", "padrao": "/Repositories?/" }]
const TIPOS_BASE = [
	['controller', /\/Controllers?\//i],
	['model', /\/Models?\//i],
	['service', /\/Services?\//i],
	['helper', /\/(Helpers?|Support|Utils?)\//i],
	['migracao', /\/(Migrations?|Database)\//i],
	['teste', /\/tests?\//i],
];

const CLASSE_KINDS = new Set(['class', 'interface', 'trait', 'enum']);

function tipoDe(sym, isModel, extra) {
	if (isModel) return 'model';
	for (const [tipo, rx] of extra) if (rx.test('/' + sym.file)) return tipo;
	if (/Controller$/.test(sym.name)) return 'controller';
	for (const [tipo, rx] of TIPOS_BASE) if (rx.test('/' + sym.file)) return tipo;
	return sym.kind === 'class' ? 'classe' : sym.kind; // interface | trait | enum
}

function tiposExtra(cfg) {
	const out = [];
	for (const t of cfg.ui?.mapa?.tipos || []) {
		try {
			const m = /^\/(.*)\/([a-z]*)$/.exec(t.padrao);
			out.push([String(t.tipo), m ? new RegExp(m[1], m[2]) : new RegExp(t.padrao, 'i')]);
		} catch {
			/* padrão inválido: ignora */
		}
	}
	return out;
}

const pastaDe = (file) => path.posix.dirname(file).split('/').slice(-2).join('/');

/** Propagação de rótulos (determinística): agrupa nós muito ligados entre si. */
function comunidades(ids, viz) {
	const rot = new Map(ids.map((id, i) => [id, i]));
	const ordem = [...ids].sort();
	for (let it = 0; it < 15; it++) {
		let mudou = 0;
		for (const id of ordem) {
			const conta = new Map();
			for (const [v, w] of viz.get(id) || []) conta.set(rot.get(v), (conta.get(rot.get(v)) || 0) + w);
			if (!conta.size) continue;
			let melhor = rot.get(id);
			let max = -1;
			for (const [r, w] of conta) if (w > max || (w === max && r < melhor)) [melhor, max] = [r, w];
			if (melhor !== rot.get(id)) {
				rot.set(id, melhor);
				mudou++;
			}
		}
		if (!mudou) break;
	}
	return rot;
}

let cache = null;

export function dadosMapa(db, ctx) {
	const atualizado = getMeta(db, 'atualizado');
	const chave = `${atualizado}|${ctx.cfg.ui?.mapa?.hub}|${JSON.stringify(ctx.cfg.ui?.mapa?.tipos || [])}`;
	if (cache?.chave === chave && cache.dados === ctx.dados) return cache.valor;

	const extra = tiposExtra(ctx.cfg);
	const models = new Set(db.prepare("SELECT name_l FROM symbols WHERE kind = 'model'").all().map((r) => r.name_l.slice(6)));
	const nos = new Map();
	for (const s of db.prepare("SELECT name, name_l, kind, file, sline, eline FROM symbols WHERE kind IN ('class','interface','trait','enum')").all()) {
		if (nos.has(s.name_l)) continue; // nome repetido em 2 ficheiros: fica o 1.º
		nos.set(s.name_l, { id: s.name_l, n: s.name, t: tipoDe(s, models.has(s.name_l), extra), f: s.file, l: s.sline, p: pastaDe(s.file) });
	}

	// rotas -> grupo pelo 1.º segmento do caminho ("/viatura/{id}" -> "/viatura")
	const grupoRota = new Map();
	for (const r of db.prepare("SELECT name_l, meta FROM symbols WHERE kind = 'rota'").all()) {
		let caminho = '/';
		try {
			caminho = JSON.parse(r.meta)?.caminho || '/';
		} catch {
			/* sem meta */
		}
		const seg = '/' + (String(caminho).split('/').filter(Boolean)[0] || '');
		const id = 'rotas:' + seg.toLowerCase();
		grupoRota.set(r.name_l, id);
		if (!nos.has(id)) nos.set(id, { id, n: `rotas ${seg}`, t: 'rota', q: 0, p: 'rotas' });
		nos.get(id).q++;
	}

	// métodos chamados (para "métodos sem chamada detetada" por classe)
	const chamados = new Set();
	const lig = new Map();
	const addLig = (a, b, k) => {
		if (a === b) return;
		const key = a + '\u0000' + b;
		const e = lig.get(key);
		if (e) e.w++;
		else lig.set(key, { s: a, t: b, k, w: 1 });
	};
	const clsDe = (x) => {
		const i = x.indexOf('::');
		return i === -1 ? x : x.slice(0, i);
	};
	for (const e of db.prepare('SELECT src_l, dst_l, kind FROM edges').iterate()) {
		const i = e.dst_l.indexOf('::');
		if (i !== -1) chamados.add(e.dst_l.slice(i + 2));
		let a;
		if (e.src_l.startsWith('rota:')) a = grupoRota.get(e.src_l);
		else a = clsDe(e.src_l);
		if (!a || !nos.has(a)) continue;
		let b = null;
		if (e.kind === 'tabela' || e.kind === 'usa' || e.kind === 'view') {
			b = e.dst_l;
			if (!nos.has(b)) {
				const nome = e.dst_l.slice(e.dst_l.indexOf(':') + 1);
				nos.set(b, { id: b, n: nome, t: e.kind === 'view' ? 'view' : 'tabela', p: e.kind === 'view' ? 'views' : 'tabelas' });
			}
		} else if (e.kind === 'fn' || e.dst_l.startsWith('*::')) continue;
		else b = clsDe(e.dst_l);
		if (b && nos.has(b)) addLig(a, b, e.kind);
	}

	// views em falta e métodos sem chamada (avisos por nó)
	const viewsDir = ctx.cfg.adaptador?.views ? ctx.abs(ctx.cfg.adaptador.views) : null;
	for (const n of nos.values()) {
		if (n.t === 'view' && viewsDir && !fs.existsSync(path.join(viewsDir, n.n + '.php'))) n.a = ['view em falta'];
	}
	for (const m of db.prepare("SELECT cls_l, name_l FROM symbols WHERE kind = 'method' AND cls_l IS NOT NULL").iterate()) {
		const curto = m.name_l.slice(m.name_l.indexOf('::') + 2);
		if (curto.startsWith('__') || chamados.has(curto)) continue;
		const n = nos.get(m.cls_l);
		if (n) n.u = (n.u || 0) + 1;
	}

	// grau + comunidades
	// (a herança conta para o grau mas não para as comunidades: todos os
	// controllers herdam de Controller e acabariam num só grupo)
	// Os "hubs" (Controller, Log, Mailer...) ligam-se a tudo: são pontes, não
	// membros de um subsistema, por isso também ficam fora da propagação.
	const viz = new Map();
	for (const e of lig.values()) {
		for (const [x, y] of [[e.s, e.t], [e.t, e.s]]) {
			if (!viz.has(x)) viz.set(x, []);
			viz.get(x).push([y, e.w]);
		}
	}
	const HUB = Math.max(3, Number(ctx.cfg.ui?.mapa?.hub) || 25);
	const hub = (x) => (viz.get(x) || []).length >= HUB;
	const vizCom = new Map();
	for (const e of lig.values()) {
		const heranca = e.k === 'extends' || e.k === 'implements';
		for (const [x, y] of [[e.s, e.t], [e.t, e.s]]) {
			if (heranca || hub(x) || hub(y)) continue;
			if (!vizCom.has(x)) vizCom.set(x, []);
			vizCom.get(x).push([y, e.w]);
		}
	}
	const ids = [...nos.keys()];
	const rot = comunidades(ids, vizCom);
	const porRot = new Map();
	for (const id of ids) {
		const n = nos.get(id);
		n.d = (viz.get(id) || []).length;
		const r = rot.get(id);
		if (!porRot.has(r)) porRot.set(r, []);
		porRot.get(r).push(n);
	}
	// nome de cada comunidade = o membro (classe) mais ligado
	for (const membros of porRot.values()) {
		const lider = [...membros].sort((x, y) => (x.t === 'tabela' || x.t === 'view') - (y.t === 'tabela' || y.t === 'view') || y.d - x.d)[0];
		// sozinho: ou é uma ponte (liga muitos subsistemas) ou não liga a nada
		const nome = membros.length > 1 ? lider.n : hub(lider.id) ? 'pontes' : 'isolados';
		for (const m of membros) m.c = nome;
	}

	const valor = {
		atualizado,
		nos: [...nos.values()],
		ligacoes: [...lig.values()],
	};
	cache = { chave, dados: ctx.dados, valor };
	return valor;
}

/** Detalhe de um nó, para o painel lateral. */
export function detalheNo(db, ctx, id) {
	const mapa = dadosMapa(db, ctx);
	const no = mapa.nos.find((n) => n.id === id);
	if (!no) return null;
	const abs = (f) => (f ? path.resolve(ctx.raiz, f) : null);
	const nomeDe = new Map(mapa.nos.map((n) => [n.id, n]));
	const resumo = (arr) =>
		[...arr.reduce((m, e) => m.set(e, (m.get(e) || 0) + 1), new Map())]
			.map(([nid, n]) => ({ id: nid, nome: nomeDe.get(nid)?.n || nid, tipo: nomeDe.get(nid)?.t || '?', vezes: n }))
			.sort((a, b) => b.vezes - a.vezes);

	const entra = mapa.ligacoes.filter((l) => l.t === id);
	const sai = mapa.ligacoes.filter((l) => l.s === id);
	const out = {
		...no,
		ficheiro: abs(no.f),
		usadoPor: entra.map((l) => ({ id: l.s, nome: nomeDe.get(l.s)?.n, tipo: nomeDe.get(l.s)?.t, vezes: l.w, como: l.k })).sort((a, b) => b.vezes - a.vezes),
		usa: sai.map((l) => ({ id: l.t, nome: nomeDe.get(l.t)?.n, tipo: nomeDe.get(l.t)?.t, vezes: l.w, como: l.k })).sort((a, b) => b.vezes - a.vezes),
	};

	if (no.t === 'rota') {
		const seg = no.id.slice('rotas:'.length);
		out.rotas = db
			.prepare("SELECT name, file, sline, meta FROM symbols WHERE kind = 'rota'")
			.all()
			.map((r) => ({ ...r, meta: JSON.parse(r.meta || '{}') }))
			.filter((r) => ('/' + (String(r.meta.caminho || '/').split('/').filter(Boolean)[0] || '')).toLowerCase() === seg)
			.map((r) => ({ nome: r.name.slice(5), verbo: r.meta.verbo, caminho: r.meta.caminho, handler: r.meta.handler, ficheiro: abs(r.file), linha: r.sline }));
	} else if (no.f) {
		out.metodos = db
			.prepare("SELECT name, sline, eline FROM symbols WHERE kind = 'method' AND cls_l = ? ORDER BY sline")
			.all(id)
			.map((m) => ({ nome: m.name.slice(m.name.indexOf('::') + 2), linha: m.sline, linhas: m.eline - m.sline + 1 }));
		const lo = id + '::';
		out.rotas = db
			.prepare("SELECT src, dst, file, line FROM edges WHERE kind = 'rota' AND dst_l >= ? AND dst_l < ?")
			.all(lo, id + ':;')
			.map((r) => ({ nome: r.src.slice(5), handler: r.dst, ficheiro: abs(r.file), linha: r.line }));
	}
	if (no.t === 'view' && ctx.cfg.adaptador?.views) out.ficheiro = path.join(ctx.abs(ctx.cfg.adaptador.views), no.n + '.php');
	return out;
}

/** Impacto de mudar um nó: nós afetados (com o nível) e rotas. */
export function impactoNo(db, ctx, id, profundidade = 3) {
	const mapa = dadosMapa(db, ctx);
	const no = mapa.nos.find((n) => n.id === id);
	if (!no) return null;
	if (no.t === 'rota' || no.t === 'view') return { alvo: no.n, nos: { [id]: 0 }, rotas: [], total: 0 };
	const alvo = no.t === 'tabela' ? 'tabela:' + no.n : no.n;
	const r = impacto(db, alvo, { profundidade });
	const nos = { [id]: 0 };
	const ids = new Set(mapa.nos.map((n) => n.id));
	for (const a of r.afetados) {
		const l = a.nome.toLowerCase();
		const c = l.includes('::') ? l.slice(0, l.indexOf('::')) : l;
		if (ids.has(c) && (nos[c] === undefined || nos[c] > a.nivel)) nos[c] = a.nivel;
	}
	// quem liga diretamente ao nó (ex.: o model que declara a tabela) é sempre nível 1
	for (const l of mapa.ligacoes) if (l.t === id && (nos[l.s] === undefined || nos[l.s] > 1)) nos[l.s] = 1;
	return { alvo: no.n, nos, rotas: r.rotas.map((x) => x.rota), total: Object.keys(nos).length - 1 };
}
