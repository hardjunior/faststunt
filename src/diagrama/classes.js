// Página "Diagramas", parte das classes: o diagrama UML de classes tirado do
// grafo do Mapa (quem herda, cria, chama) e dos ficheiros PHP (atributos e métodos).
import fs from 'node:fs';
import path from 'node:path';
import { buildCodeMask, findMethods } from '../php/lexer.js';

export const TIPOS_CLASSE = new Set(['controller', 'service', 'model', 'classe', 'helper', 'interface', 'trait', 'enum']);
const SINAL = { public: '+', protected: '#', private: '-' };
const RELACAO = { extends: 'herda', implements: 'implementa', new: 'cria', calls: 'usa', static: 'usa' };

/** Atributos, constantes e métodos de uma classe, com visibilidade. */
export function membros(src, nome) {
	src = src.replace(/\r\n?/g, '\n');
	const mask = buildCodeMask(src);
	const dec = [...src.matchAll(new RegExp(`\\b(?:class|interface|trait|enum)\\s+${nome}\\b`, 'g'))].find((m) => mask[m.index]);
	if (!dec) return null;
	let i = src.indexOf('{', dec.index);
	const abre = i;
	for (let n = 0; i < src.length; i++) {
		if (!mask[i]) continue;
		if (src[i] === '{') n++;
		else if (src[i] === '}' && --n === 0) break;
	}
	const mets = findMethods(src, mask).filter((m) => m.sigStart > abre && m.end <= i);
	const dentro = (p) => mets.some((m) => p >= m.start && p <= m.end);
	const atributos = [];
	const re = /\b(public|protected|private|var)\s+((?:static\s+|readonly\s+)*)(?:(\??[\w\\|]+)\s+)?\$(\w+)/g;
	re.lastIndex = abre;
	for (let m; (m = re.exec(src)) && m.index < i; ) if (mask[m.index] && !dentro(m.index)) atributos.push({ vis: m[1] === 'var' ? 'public' : m[1], nome: m[4], tipo: m[3] || '', estatico: /static/.test(m[2]) });
	const metodos = mets.map((m) => {
		const params = m.sig.slice(m.sig.indexOf('(') + 1, m.sig.lastIndexOf(')'));
		if (m.name === '__construct') for (const p of params.matchAll(/\b(public|protected|private)\s+(?:readonly\s+)?(?:(\??[\w\\|]+)\s+)?\$(\w+)/g)) atributos.push({ vis: p[1], nome: p[3], tipo: p[2] || '', estatico: false });
		const antes = m.sig.slice(0, m.sig.indexOf('(')); // os parâmetros do construtor também têm visibilidade
		return {
			vis: /\b(private|protected)\b/.exec(antes)?.[1] || 'public',
			nome: m.name,
			params: [...params.matchAll(/\$(\w+)/g)].map((p) => p[1]).filter((p, n, a) => a.indexOf(p) === n),
			estatico: /\bstatic\b/.test(antes),
			abstrato: /\babstract\b/.test(antes),
		};
	});
	return { atributos: atributos.map((a) => ({ ...a, sinal: SINAL[a.vis] })), metodos: metodos.map((m) => ({ ...m, sinal: SINAL[m.vis] })) };
}

/** Áreas do negócio e índice das classes, para os seletores da página. */
export function indiceClasses(est) {
	const nos = est.nos.filter((n) => TIPOS_CLASSE.has(n.tipo) && n.ficheiro);
	const areas = est.dominios.map((d) => ({ nome: d.nome, total: nos.filter((n) => n.dominio === d.nome).length })).filter((a) => a.total);
	return { areas, classes: nos.map((n) => ({ id: n.id, nome: n.nome, tipo: n.tipo })) };
}

/**
 * O diagrama de uma área ou à volta de uma classe.
 * pais: Map id -> { pai, interfaces } (da declaração da classe)
 */
export function diagramaClasses(est, mapa, pais, { area = '', classe = '', max = 40, ler = () => null } = {}) {
	const porId = new Map(est.nos.filter((n) => TIPOS_CLASSE.has(n.tipo)).map((n) => [n.id, n]));
	const ligs = mapa.ligacoes.filter((l) => RELACAO[l.k] && porId.has(l.s) && porId.has(l.t));
	let ids;
	if (classe) {
		if (!porId.has(classe)) throw new Error(`classe desconhecida: ${classe}`);
		const viz = ligs.filter((l) => l.s === classe || l.t === classe).sort((a, b) => b.w - a.w).map((l) => (l.s === classe ? l.t : l.s));
		ids = [classe, ...new Set(viz)];
	} else ids = [...porId.values()].filter((n) => n.dominio === area).sort((a, b) => b.ligacoes - a.ligacoes || (a.nome < b.nome ? -1 : 1)).map((n) => n.id);
	const total = ids.length;
	ids = ids.slice(0, max);
	const dentro = new Set(ids);

	const rel = new Map();
	const add = (s, t, tipo, w = 1) => s !== t && !rel.has(`${s}>${t}`) && rel.set(`${s}>${t}`, { s, t, tipo, w });
	const fora = new Map();
	const base = (s, nome, tipo) => {
		const t = nome.toLowerCase().split('\\').pop();
		// a classe-mãe comum a quase tudo (Controller, DataLayer) escreve-se na caixa em vez de se ligar a todas
		if (dentro.has(t)) add(s, t, tipo);
		else fora.set(s, [...(fora.get(s) || []), nome.split('\\').pop()]);
	};
	for (const id of ids) {
		const p = pais.get(id);
		if (p?.pai) base(id, p.pai, 'herda');
		for (const i of p?.interfaces || []) base(id, i, 'implementa');
	}
	for (const l of ligs) if (dentro.has(l.s) && dentro.has(l.t) && l.k !== 'extends' && l.k !== 'implements') add(l.s, l.t, RELACAO[l.k], l.w);
	const tabelas = new Map();
	for (const l of mapa.ligacoes) if (l.k === 'tabela' && dentro.has(l.s)) tabelas.set(l.s, [...(tabelas.get(l.s) || []), l.t.replace(/^tabela:/, '')]);

	return {
		total,
		classes: ids.map((id) => {
			const n = porId.get(id);
			return { id, nome: n.nome, tipo: n.tipo, area: n.dominio, ficheiro: n.ficheiro, linha: n.linha, base: fora.get(id) || [], tabelas: tabelas.get(id) || [], ...(ler(n) || { atributos: [], metodos: [] }) };
		}),
		ligacoes: [...rel.values()],
	};
}

/** Classe-mãe e interfaces de cada classe, a partir do grafo. */
export function paisDoGrafo(db) {
	const m = new Map();
	for (const s of db.prepare("SELECT name_l, meta FROM symbols WHERE kind IN ('class','interface','trait','enum')").all()) {
		if (m.has(s.name_l)) continue;
		try {
			const j = JSON.parse(s.meta || '{}');
			m.set(s.name_l, { pai: j.parent || null, interfaces: j.implements || [] });
		} catch {
			/* sem meta */
		}
	}
	return m;
}

/** Leitor de membros para um projeto (ficheiros relativos à raiz). */
export const leitor = (raiz) => (n) => {
	try {
		return membros(fs.readFileSync(path.resolve(raiz, n.ficheiro), 'utf-8'), n.nome);
	} catch {
		return null;
	}
};
