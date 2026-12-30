// Página "Diagramas": UML de classes, tabelas e ligações, vistas/procedimentos/triggers
// e melhorias sugeridas. Só leitura: nada do que aqui aparece altera a base de dados.
import { NOMES, botoesEstado } from './pontos.js';
let ctx = null;
let preparado = false;
let aba = 'tabelas'; // tabelas | objetos | classes | melhorias
let bd = null;
let uml = null;
let raias = null; // lista dos endereços
let perc = null; // percurso aberto
let schema = '';
let areaBd = '';
let areaUml = '';
let foco = ''; // tabela, vista ou classe à volta da qual se desenha
let sel = null;
let zoom = 1;
let ladoAberto = true;
let todas = false; // todas as colunas/membros
let provaveis = true;
let desenho = null; // { caixas, fios } do diagrama atual
let pedido = 0;
let ultima = null; // última passagem ao chat
let estados = {}; // o que se decidiu na página «Por corrigir»: id -> { estado, motivoNao, nota }
let alvo = null; // onde abrir, quando outra página o pede

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const curto = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
const semSchema = (id) => id.slice(id.indexOf('.') + 1);
const nomeDe = (id) => (id.startsWith(bd.schema + '.') ? semSchema(id) : id);
const num = (n) => Number(n || 0).toLocaleString('pt-PT');

const SEM_PK = '!sem-pk'; // «área» especial: só as tabelas sem chave primária
const LINHA = 17;
const LETRA = 6.7; // largura de uma letra da fonte de código a 11 px
const NOME_TIPO = { controller: 'controller', service: 'serviço', model: 'model', classe: 'classe', helper: 'utilitário', interface: 'interface', trait: 'trait', enum: 'enum' };
const GRAVS = [['alta', 'Importantes', 'Resolver primeiro: podem estragar dados.'], ['media', 'Médias', 'Lentidão ou risco escondido.'], ['baixa', 'Pequenas', 'Arrumação: fazer quando se tocar na tabela.']];
const TIPOS_M = { 'sem-pk': 'Tabelas sem chave primária', tipo: 'A mesma informação com tipos diferentes', 'sem-indice': 'Ligações sem índice', 'sem-fk': 'Ligações sem chave estrangeira', motor: 'Tabelas MyISAM', 'indice-repetido': 'Índices repetidos', 'fk-lixo': 'Chaves para tabelas a apagar', 'trigger-unico': 'Triggers no lugar de uma chave única', 'trigger-repetido': 'Triggers repetidos', 'vista-partida': 'Vistas partidas', 'vista-lixo': 'Vistas sobre tabelas a apagar' };

// Um só estilo para o ecrã e para o ficheiro exportado (aí as variáveis passam a valores).
const ESTILO = `
.dg-svg text{font:11px var(--mono);fill:var(--texto)}
.dg-svg .cx{fill:var(--cartao);stroke:var(--texto-3);stroke-width:1.2}
.dg-svg .cab{fill:var(--cartao-2)}
.dg-svg .tit{font-weight:700;font-size:12px}
.dg-svg .est{font-size:10px;fill:var(--texto-2)}
.dg-svg .fraco{fill:var(--texto-2)}
.dg-svg .pk{fill:var(--aviso);font-weight:700}
.dg-svg .lk{fill:var(--primaria)}
.dg-svg .sep{stroke:var(--linha)}
.dg-svg .fora .cx{stroke-dasharray:4 3}
.dg-svg .sempk .cx{stroke:var(--erro);stroke-width:2;stroke-dasharray:none}
.dg-svg .sempk .est{fill:var(--erro);font-weight:700}
.dg-svg .fio{fill:none;stroke:var(--texto-3);stroke-width:1.4}
.dg-svg .fk{stroke:var(--ok);stroke-width:1.8}
.dg-svg .vista{stroke:var(--info);stroke-dasharray:7 4}
.dg-svg .nome{stroke-dasharray:3 4}
.dg-svg .usa,.dg-svg .cria,.dg-svg .implementa{stroke-dasharray:6 4}
.dg-svg .escreve{stroke:var(--aviso)}
.dg-svg .oco{fill:var(--cartao);stroke:var(--texto-3)}
.dg-svg .seta{fill:none;stroke:var(--texto-3);stroke-width:1.4}
.dg-svg .faixa{fill:none;stroke:var(--linha)}
.dg-svg .par{fill:var(--cartao);fill-opacity:.35}
.dg-svg .topo-f{fill:var(--cartao-2)}
.dg-svg .s-alta .cx1{stroke:var(--erro);stroke-width:2.2}
.dg-svg .s-media .cx1{stroke:var(--aviso);stroke-width:2.2}
.dg-svg .s-baixa .cx1{stroke:var(--info);stroke-width:2}
.dg-svg .aviso{font-weight:700;font-size:13px;fill:var(--aviso)}
.dg-svg .rot{font-size:10px;fill:var(--texto-2)}`;

// ------------------------------------------------------------------ disposição (pura)
/**
 * Arruma caixas em colunas: quem é apontado fica à esquerda, quem aponta à direita.
 * Grupos ligados ficam juntos; as caixas soltas vão para uma grelha no fim.
 */
export function dispor(caixas, fios, { larguraMax = 1900, alturaMax = 1500, gx = 96, gy = 20 } = {}) {
	const por = new Map(caixas.map((c) => [c.id, c]));
	const viz = new Map(caixas.map((c) => [c.id, []]));
	const pais = new Map(caixas.map((c) => [c.id, []]));
	for (const f of fios) {
		if (f.s === f.t || !por.has(f.s) || !por.has(f.t)) continue;
		viz.get(f.s).push(f.t);
		viz.get(f.t).push(f.s);
		pais.get(f.s).push(f.t);
	}
	const visto = new Set();
	const grupos = [];
	const soltas = [];
	for (const c of caixas) {
		if (visto.has(c.id)) continue;
		visto.add(c.id);
		const g = [c.id];
		for (let i = 0; i < g.length; i++) for (const v of viz.get(g[i])) if (!visto.has(v)) visto.add(v), g.push(v);
		if (g.length === 1) soltas.push(c);
		else grupos.push(g);
	}
	grupos.sort((a, b) => b.length - a.length);
	const pos = new Map();
	let y0 = 24;
	let x0 = 24;
	let linhaAlt = 0;
	let largura = 0;
	const por_ = (id) => por.get(id);
	for (const g of grupos) {
		const nivel = new Map();
		const calc = (id, pilha) => {
			if (nivel.has(id)) return nivel.get(id);
			if (pilha.has(id)) return 0; // ciclo
			pilha.add(id);
			const n = Math.max(-1, ...pais.get(id).map((p) => (pilha.has(p) ? -1 : calc(p, pilha)))) + 1;
			pilha.delete(id);
			nivel.set(id, n);
			return n;
		};
		for (const id of g) calc(id, new Set());
		const cols = [];
		for (const id of g) (cols[nivel.get(id)] ??= []).push(id);
		const lugar = new Map();
		const marcar = (c) => c.forEach((id, i) => lugar.set(id, i / c.length));
		cols.forEach(marcar);
		for (let v = 0; v < 6; v++)
			for (const c of v % 2 ? [...cols].reverse() : cols) {
				const peso = new Map(c.map((id) => [id, viz.get(id).reduce((a, x) => a + lugar.get(x), 0) / viz.get(id).length]));
				c.sort((a, b) => peso.get(a) - peso.get(b) || (a < b ? -1 : 1));
				marcar(c);
			}
		// uma coluna demasiado alta parte-se em várias
		const finas = [];
		for (const c of cols) {
			const total = c.reduce((a, id) => a + por_(id).h + gy, 0);
			const n = Math.ceil(total / alturaMax);
			let parte = [];
			let h = 0;
			for (const id of c) {
				if (parte.length && h + por_(id).h > total / n) finas.push(parte), (parte = []), (h = 0);
				parte.push(id);
				h += por_(id).h + gy;
			}
			finas.push(parte);
		}
		const alt = (c) => c.reduce((a, id) => a + por_(id).h + gy, -gy);
		const H = Math.max(...finas.map(alt));
		const W = finas.reduce((a, c) => a + Math.max(...c.map((id) => por_(id).w)) + gx, -gx);
		if (x0 > 24 && x0 + W > larguraMax) (x0 = 24), (y0 += linhaAlt + 56), (linhaAlt = 0);
		let x = x0;
		for (const c of finas) {
			let y = y0 + (H - alt(c)) / 2;
			for (const id of c) pos.set(id, { x, y }), (y += por_(id).h + gy);
			x += Math.max(...c.map((id) => por_(id).w)) + gx;
		}
		x0 += W + 72;
		largura = Math.max(largura, x0 - 72);
		linhaAlt = Math.max(linhaAlt, H);
	}
	if (grupos.length) y0 += linhaAlt + 56;
	let x = 24;
	let alto = 0;
	for (const c of soltas) {
		if (x > 24 && x + c.w > Math.max(1200, Math.min(largura, larguraMax))) (x = 24), (y0 += alto + gy), (alto = 0);
		pos.set(c.id, { x, y: y0 });
		x += c.w + 24;
		alto = Math.max(alto, c.h);
		largura = Math.max(largura, x - 24);
	}
	return { pos, w: largura + 24, h: y0 + alto + 24 };
}

/** Caixa: cabeçalho e secções de linhas { t: texto, c: classe }. */
function caixa(id, titulo, est, seccoes, extra = {}) {
	const secs = seccoes.filter((s) => s.length).map((s) => s.map((l) => ({ ...l, t: curto(l.t, 46) })));
	const letras = Math.max(titulo.length * 1.12, est.length + 4, ...secs.flat().map((l) => l.t.length));
	return { id, titulo, est, secs, w: Math.min(360, Math.max(130, Math.round(letras * LETRA) + 22)), h: 38 + secs.reduce((a, s) => a + s.length * LINHA + 9, 0), ...extra };
}

// ------------------------------------------------------------------ Mermaid (puro)
const idM = (t) => t.replace(/[^A-Za-z0-9_]/g, '_');
export function mermaidTabelas(tabelas, ligacoes) {
	const l = ['erDiagram'];
	for (const t of tabelas) {
		l.push(`  ${idM(t.nome)} {`);
		for (const c of t.colunas) l.push(`    ${idM(c.tipo.replace(/\(.*/, ''))} ${idM(c.nome)}${c.pk ? ' PK' : c.fk ? ' FK' : ''}`);
		l.push('  }');
	}
	const nome = new Map(tabelas.map((t) => [t.id, idM(t.nome)]));
	for (const r of ligacoes) if (nome.has(r.s) && nome.has(r.t)) l.push(`  ${nome.get(r.t)} ||${r.origem === 'fk' ? '--' : '..'}${r.card === '1:1' ? 'o|' : 'o{'} ${nome.get(r.s)} : "${r.cols.join(', ')}"`);
	return l.join('\n') + '\n';
}
export function mermaidClasses(classes, ligacoes) {
	const l = ['classDiagram'];
	for (const c of classes) {
		l.push(`  class ${idM(c.nome)} {`, `    <<${c.tipo}>>`);
		for (const a of c.atributos) l.push(`    ${a.sinal}${a.tipo ? a.tipo.replace(/[^\w|?\\]/g, '') + ' ' : ''}${a.nome}${a.estatico ? '$' : ''}`);
		for (const m of c.metodos) l.push(`    ${m.sinal}${m.nome}(${m.params.join(', ')})${m.estatico ? '$' : m.abstrato ? '*' : ''}`);
		l.push('  }');
	}
	const nome = new Map(classes.map((c) => [c.id, idM(c.nome)]));
	const seta = { herda: '--|>', implementa: '..|>', cria: '..>', usa: '..>' };
	for (const r of ligacoes) if (nome.has(r.s) && nome.has(r.t)) l.push(`  ${nome.get(r.s)} ${seta[r.tipo]} ${nome.get(r.t)} : ${r.tipo}`);
	return l.join('\n') + '\n';
}

// ------------------------------------------------------------------ o que desenhar
function cenaTabelas() {
	const ligs = bd.ligacoes.filter((l) => (provaveis || l.origem === 'fk'));
	const por = new Map(bd.tabelas.map((t) => [t.id, t]));
	const base = new Set(foco ? [foco] : bd.tabelas.filter((t) => !t.fora && (areaBd === SEM_PK ? t.semPk : !areaBd || t.area === areaBd)).map((t) => t.id));
	const usadas = ligs.filter((l) => base.has(l.s) || (foco && base.has(l.t)));
	const ids = new Set([...base, ...usadas.flatMap((l) => [l.s, l.t])]);
	const caixas = [...ids].map((id) => {
		const t = por.get(id);
		const vizinha = !base.has(id);
		const refs = new Set(usadas.flatMap((l) => (l.t === id ? l.refs : l.s === id ? l.cols : [])));
		const imp = t.colunas.filter((c) => c.pk || refs.has(c.nome) || (!vizinha && c.liga));
		const ver = vizinha ? imp : todas || t.colunas.length <= 10 ? t.colunas : t.colunas.filter((c, i) => imp.includes(c) || i < 6);
		const linhas = ver.map((c) => ({ t: `${c.pk ? 'PK ' : c.fk ? 'FK ' : c.liga ? ' → ' : '   '}${c.nome} : ${c.tipo}`, c: c.pk ? 'pk' : c.liga ? 'lk' : '' }));
		const resto = t.colunas.length - ver.length;
		if (resto > 0) linhas.push({ t: `   … mais ${resto} colunas`, c: 'fraco' });
		return caixa(id, t.nome, t.semPk ? `SEM CHAVE PRIMÁRIA${t.fora ? ' · ' + t.schema : ''}` : t.fora ? t.schema : `tabela · ~${num(t.linhas)} linhas`, [linhas], { fora: t.fora || vizinha, semPk: t.semPk });
	});
	const fios = usadas.map((l) => ({ s: l.s, t: l.t, tipo: l.origem, ini: l.card === '1:1' ? 'um' : 'muitos', fim: 'um', dica: `${nomeDe(l.s)}.${l.cols.join(', ')} → ${nomeDe(l.t)}.${l.refs.join(', ')}` }));
	return { caixas, fios, mermaid: () => mermaidTabelas([...ids].map((id) => por.get(id)), usadas) };
}

function cenaObjetos() {
	const caixas = new Map();
	const fios = [];
	const objs = [
		...bd.vistas.map((v) => ({ o: v, liga: v.le.map((t) => [t, 'le']), cx: () => caixa(v.id, v.nome, 'vista', [[{ t: v.uniao ? `${v.uniao} de ${v.partes.length} partes` : 'um só SELECT', c: v.uniao ? 'lk' : 'fraco' }, { t: `${v.juncoes} JOIN · lê ${v.le.length}`, c: 'fraco' }]]) })),
		...bd.rotinas.map((r) => ({ o: r, liga: [...r.le.map((t) => [t, 'le']), ...r.escreve.map((t) => [t, 'escreve'])], cx: () => caixa(r.id, r.nome + '()', r.tipo === 'FUNCTION' ? 'função' : 'procedimento', [r.parametros.map((p) => ({ t: p }))]) })),
		...bd.triggers.map((g) => ({ o: g, liga: [[g.tabela, 'escreve'], ...[...g.le, ...g.escreve].filter((t) => t !== g.tabela).map((t) => [t, 'le'])], cx: () => caixa(g.id, g.nome, `trigger · ${g.quando} ${g.evento}`, [[{ t: g.define.length ? 'define ' + g.define.join(', ') : 'valida', c: 'fraco' }]]) })),
	];
	const nomes = new Set(objs.map((x) => x.o.id));
	const ver = foco ? objs.filter((x) => x.o.id === foco || x.liga.some(([t]) => t === foco)) : objs;
	for (const x of ver) caixas.set(x.o.id, x.cx());
	for (const x of ver)
		for (const [t, tipo] of x.liga) {
			if (!caixas.has(t)) caixas.set(t, nomes.has(t) ? objs.find((o) => o.o.id === t).cx() : caixa(t, semSchema(t), t.startsWith(bd.schema + '.') ? 'tabela' : t.split('.')[0], [], { fora: !t.startsWith(bd.schema + '.') }));
			fios.push({ s: x.o.id, t, tipo, fim: 'seta', dica: `${x.o.nome} ${tipo === 'le' ? 'lê' : 'grava em'} ${nomeDe(t)}` });
		}
	return { caixas: [...caixas.values()], fios, mermaid: () => ['flowchart RL', ...[...caixas.values()].map((c) => `  ${idM(c.id)}["${c.titulo}"]`), ...fios.map((f) => `  ${idM(f.s)} ${f.tipo === 'le' ? '-.->|lê|' : '-->|grava|'} ${idM(f.t)}`)].join('\n') + '\n' };
}

function cenaClasses() {
	const max = todas ? 60 : 8;
	const cortar = (xs, f) => [...xs.slice(0, max).map(f), ...(xs.length > max ? [{ t: `… mais ${xs.length - max}`, c: 'fraco' }] : [])];
	const caixas = uml.classes.map((c) =>
		caixa(c.id, c.nome, `«${NOME_TIPO[c.tipo] || c.tipo}»${c.base.length ? ' : ' + c.base.join(', ') : ''}`, [
			c.tabelas.map((t) => ({ t: `tabela ${t}`, c: 'lk' })),
			cortar(c.atributos, (a) => ({ t: `${a.sinal} ${a.nome}${a.tipo ? ' : ' + a.tipo : ''}` })),
			cortar(todas ? c.metodos : c.metodos.filter((m) => m.vis === 'public'), (m) => ({ t: `${m.sinal} ${m.nome}(${m.params.join(', ')})` })),
		]),
	);
	return { caixas, fios: uml.ligacoes.map((l) => ({ ...l, fim: l.tipo === 'herda' || l.tipo === 'implementa' ? 'triangulo' : 'seta', dica: `${l.s} ${l.tipo} ${l.t}` })), mermaid: () => mermaidClasses(uml.classes, uml.ligacoes) };
}

// ------------------------------------------------------------------ raias
const COL = 206;
const CX = 186;
const LIN = 60;
const visiveis = () => perc.passos.filter((p) => todas || p.prof === 0 || (p.prof === 1 && (p.sinais.length || p.raia === 'model' || p.raia === 'protecao')));
/** Passos escondidos por baixo de um passo visível. */
function dentro(p, vis) {
	let n = 0;
	for (let i = p.i + 1; i < perc.passos.length && perc.passos[i].prof > p.prof && !p.inicio; i++) if (!vis.has(i)) n++;
	return n;
}
const pior = (p) => ['alta', 'media', 'baixa'].find((g) => perc.sinais.some((s) => s.grav === g && s.passos.includes(p.i))) || '';
function nomesPasso(p) {
	const [cl, me] = p.titulo.split('::');
	return me ? { tit: me + '()', est: p.detalhe ? `${cl} · ${p.detalhe}` : cl } : { tit: p.titulo, est: p.detalhe || '' };
}
function svgRaias() {
	const vis = visiveis();
	const ids = new Set(vis.map((p) => p.i));
	const col = new Map(perc.raias.map(([id], i) => [id, 16 + i * COL]));
	const w = 16 + perc.raias.length * COL;
	const h = 56 + vis.length * LIN;
	const faixas = perc.raias.map(([, nome], i) => `<rect class="faixa${i % 2 ? ' par' : ''}" x="${6 + i * COL}" y="0" width="${COL}" height="${h}"/>`).join('');
	const topo = `<g class="topo"><rect class="topo-f" x="0" y="0" width="${w}" height="38"/>${perc.raias.map(([, nome], i) => `<text class="tit" x="${16 + i * COL}" y="24">${esc(nome)}</text>`).join('')}</g>`;
	const y = (n) => 48 + n * LIN;
	const linhaDe = new Map(vis.map((p, n) => [p.i, n]));
	const fios = fiosRaias(vis).map(({ a, b, saida }) => {
		const [ax, bx] = [col.get(a.raia), col.get(b.raia)];
		const [ya, yb] = [y(linhaDe.get(a.i)), y(linhaDe.get(b.i))];
		const meio = bx + CX / 2;
		// uma saída desce e vai para a direita; o fluxo principal vai para o lado e desce
		const d = saida ? `M${ax + CX - 24},${ya + 42} V${yb + 21} H${bx}` : ax === bx ? `M${meio},${ya + 42} V${yb}` : `M${bx > ax ? ax + CX : ax},${ya + 21} H${meio} V${yb}`;
		const seta = saida ? `M${bx - 8},${yb + 16} L${bx},${yb + 21} l-8,5` : `M${meio - 5},${yb - 8} L${meio},${yb} l5,-8`;
		return `<g class="dg-fio" data-s="p${a.i}" data-t="p${b.i}"><path class="fio ${saida ? 'usa' : ''}" d="${d}"/><path class="seta" d="${seta}"/></g>`;
	});
	const cxs = vis.map((p, n) => {
		const x = col.get(p.raia);
		const t = nomesPasso(p);
		const mais = dentro(p, ids);
		const g = pior(p);
		const est = `${p.ciclo ? '↻ ' : ''}${t.est}${mais ? ` · +${mais} passos` : ''}`;
		const tx = col.get('tabela') - x;
		const tab = p.tabelas?.length && p.raia === 'model' ? `<path class="fio ${p.grava ? 'escreve' : 'nome'}" d="M${CX},21 H${tx}"/><rect class="cx" x="${tx}" y="4" width="${CX}" height="34" rx="5"/><text x="${tx + 10}" y="25">${esc(curto(p.tabelas[0], 21))}${p.tabelas.length > 1 ? ` +${p.tabelas.length - 1}` : ''}</text>` : '';
		return `<g class="dg-cx passo ${g ? 's-' + g : ''}" data-id="p${p.i}" tabindex="0" role="button" aria-label="${esc(p.titulo)}" transform="translate(${x},${y(n)})"><title>${esc(p.titulo)}</title>${tab}<rect class="cx cx1" width="${CX}" height="42" rx="5"/><text class="est" x="10" y="16">${esc(curto(est, 27))}</text><text class="tit" x="10" y="32">${esc(curto(t.tit, 22))}${p.vezes > 1 ? ` ×${p.vezes}` : ''}</text>${g ? `<text class="aviso" x="${CX - 14}" y="17">!</text>` : ''}</g>`;
	});
	return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" class="dg-svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><style>${ESTILO}</style>${faixas}${fios.join('')}${cxs.join('')}${topo}</svg>`, mermaid: () => mermaidRaias(perc.raias, vis) };
}
/** Quem segue quem: as respostas são saídas laterais do passo anterior; o fluxo principal passa por cima delas. */
export function fiosRaias(passos) {
	const out = [];
	let a = passos[0];
	for (const b of passos.slice(1)) {
		const saida = b.raia === 'resposta';
		out.push({ a, b, saida });
		if (!saida) a = b;
	}
	return out;
}
export function mermaidRaias(raias, passos) {
	const l = ['flowchart TB'];
	for (const [id, nome] of raias) {
		const ps = passos.filter((p) => p.raia === id);
		if (!ps.length) continue;
		l.push(`  subgraph ${id}["${nome}"]`, ...ps.map((p) => `    p${p.i}["${p.titulo.replace(/"/g, "'")}${p.sinais.length ? ' ⚠' : ''}"]`), '  end');
	}
	for (const { a, b, saida } of fiosRaias(passos)) l.push(`  p${a.i} ${saida ? '-.->' : '-->'} p${b.i}`);
	return l.join('\n') + '\n';
}
const TIPOS_R = { 'sem-sessao': 'Gravam sem confirmar quem é', 'so-sessao': 'Gravam só com a sessão', 'get-grava': 'Endereços GET que gravam', ciclo: 'Base de dados dentro de um ciclo', 'sem-transacao': 'Gravam em vários sítios sem transação', sql: 'SQL escrito no controller', controller: 'Controllers que chamam outros' };
/** O estado de um ponto e os botões para o mudar (o mesmo da página «Por corrigir»). */
function decisao(id) {
	const e = estados[id] || { estado: 'ver' };
	const caixa = ctx.el('div', { class: 'es-lado-acoes' });
	const encher = (atual) => caixa.replaceChildren(ctx.el('span', { class: `etq ${{ corrigir: 'aviso', nao: 'info' }[atual] || ''}`, title: atual === 'nao' ? e.motivoNao || '' : '' }, NOMES[atual]), ...botoesEstado(ctx, id, atual, (novo) => ((estados[id] = { ...e, estado: novo }), encher(novo), lerEstados())));
	encher(e.estado);
	return caixa;
}
const lerEstados = () => ctx.api('GET', 'pontosEstados').then((r) => void (estados = r.estados), () => {});
const semProblema = (id) => estados[id]?.estado === 'nao';
function listaRaias() {
	desenho = null;
	const el = ctx.el;
	const corpo = GRAVS.map(([g, nome]) => {
		const tipos = Object.keys(TIPOS_R).map((t) => [t, raias.rotas.filter((r) => r.sinais.some((s) => s.tipo === t && s.grav === g) && !semProblema(`raias:${t}:${r.id}`))]).filter(([, xs]) => xs.length);
		if (!tipos.length) return null;
		return el('section', { class: 'dg-grav' }, el('h2', {}, g === 'alta' ? 'Ver primeiro' : nome), tipos.map(([t, xs]) =>
			el('details', { class: `dg-tipo dg-${g}`, open: xs.length <= 4 }, el('summary', {}, TIPOS_R[t] + ' ', el('small', {}, String(xs.length))), el('div', { class: 'es-lado-acoes' }, bt(xs.length > 40 ? 'Passar as primeiras 40 ao chat' : 'Passar este grupo ao chat', () => passarRaias(xs.map((r) => r.id)), 'copiar')), el('ul', { class: 'en-lista' }, xs.map((r) => el('li', {}, ir(r.id, r.id), el('small', {}, ' ' + r.handler))))),
		));
	});
	$('#dg-palco').replaceChildren(el('div', { class: 'dg-lista' }, el('p', { class: 'dica' }, `Escolhe um endereço em «Ir para…» ou na lista para ver o que acontece, passo a passo, desde o pedido até aos dados. São ${raias.rotas.length} endereços; ${raias.rotas.filter((r) => r.sinais.some((s) => !semProblema(`raias:${s.tipo}:${r.id}`))).length} têm pontos a rever. O que marcares como «Não é problema» sai desta lista. São pistas tiradas do código, a confirmar: não são falhas provadas.`), corpo));
}
function ladoRaias() {
	const el = ctx.el;
	const abrirEm = (f, l, t) => el('a', { class: 'bt pequeno', href: ctx.editor().replace('{ficheiro}', encodeURI(`${perc.raiz.replace(/[\\/]+$/, '')}/${f}`.replace(/\\/g, '/'))).replace('{linha}', String(l || 1)) }, t);
	const cartao = (s) => el('details', { class: `dg-ponto dg-${s.grav}`, open: true }, el('summary', {}, s.titulo), el('p', {}, s.motivo), el('p', {}, el('b', {}, 'O que fazer: '), s.sugestao), decisao(`raias:${s.tipo}:${perc.rota.id}`));
	const p = sel && perc.passos[Number(sel.slice(1))];
	if (p) {
		const s = perc.sinais.filter((x) => x.passos.includes(p.i));
		return [
			el('h3', { class: 'es-titulo' }, p.titulo),
			el('p', { class: 'dica' }, [perc.raias.find(([id]) => id === p.raia)[1], p.detalhe, p.vezes > 1 ? `${p.vezes} vezes seguidas` : '', p.ciclo ? 'dentro de um ciclo' : '', p.repetido ? 'já desenhado acima' : ''].filter(Boolean).join(' · ')),
			el('div', { class: 'es-lado-acoes' }, p.ficheiro ? abrirEm(p.ficheiro, p.linha, p.inicio ? 'Abrir código' : 'Onde é chamado') : null, p.ficheiroAlvo ? abrirEm(p.ficheiroAlvo, p.linhaAlvo, 'Abrir o método') : null),
			p.ficheiro ? el('p', { class: 'dica' }, `${p.ficheiro}:${p.linha}`) : null,
			p.tabelas?.length ? [h4('Tabelas'), el('ul', { class: 'en-lista' }, p.tabelas.map((t) => el('li', {}, el('button', { type: 'button', class: 'en-ir', onclick: () => verTabela(t) }, t))))] : null,
			s.length ? [h4('A rever'), s.map(cartao)] : null,
		].flat(2).filter(Boolean);
	}
	const pr = perc.protecao;
	const linha = (t, xs) => el('li', {}, `${t}: `, xs.length ? [...new Set(xs)].join(', ') : el('b', {}, 'não se vê'));
	return [
		el('h3', { class: 'es-titulo' }, perc.rota.id),
		el('p', { class: 'dica' }, `${perc.rota.nome} · ${perc.rota.handler}`),
		h4('Proteção encontrada'),
		el('ul', { class: 'en-lista' }, linha('Quem é', pr.sessao), linha('Se pode', pr.nivel), linha('Origem do pedido (CSRF)', pr.csrf)),
		h4(`A rever (${perc.sinais.length})`),
		perc.sinais.length ? [perc.sinais.map(cartao), bt('Passar ao chat', () => passarRaias([perc.rota.id]), 'copiar')] : el('p', {}, 'Nada a assinalar neste percurso.'),
		el('p', { class: 'dica' }, `${perc.passos.length} passos, ${visiveis().length} desenhados.${perc.semClasse ? ` ${perc.semClasse} chamadas ficaram de fora por não se saber a que classe pertencem.` : ''} Os passos estão pela ordem em que aparecem no código; os «se» não são separados.`),
	].flat(2).filter(Boolean);
}
async function carregarRaias(rota = '') {
	const n = ++pedido;
	if (!rota) aviso('A seguir os endereços pelo código…');
	try {
		const r = await ctx.api('GET', 'diagramaRaias', undefined, rota ? { rota } : {});
		if (n !== pedido) return;
		if (rota) perc = r;
		else raias = r;
		seletores();
		desenhar();
	} catch (e) {
		if (n === pedido) aviso('Não foi possível ler os percursos.', e.message);
	}
}

// ------------------------------------------------------------------ desenhar
function ponta(tipo, x, y, dir) {
	const d = dir * 11;
	if (tipo === 'triangulo') return `<path class="oco" d="M${x},${y} l${d},-6 v12 z"/>`;
	if (tipo === 'seta') return `<path class="seta" d="M${x + d * 0.8},${y - 5} L${x},${y} l${d * 0.8},5"/>`;
	if (tipo === 'muitos') return `<path class="seta" d="M${x},${y - 6} l${d},6 l${-d},6"/>`;
	if (tipo === 'um') return `<path class="seta" d="M${x + d * 0.7},${y - 5} v10"/>`;
	return '';
}

function svgDe(cena) {
	const { pos, w, h } = dispor(cena.caixas, cena.fios);
	const por = new Map(cena.caixas.map((c) => [c.id, { ...c, ...pos.get(c.id) }]));
	const fios = cena.fios.filter((f) => por.has(f.s) && por.has(f.t)).map((f) => {
		const a = por.get(f.s);
		const b = por.get(f.t);
		const ya = a.y + 19;
		const yb = b.y + 19;
		let d;
		let x1;
		let x2;
		let dir1;
		let dir2;
		if (f.s === f.t || Math.abs(a.x - b.x) < 40) {
			// na mesma coluna (ou para si própria): contorna pela direita
			[x1, x2, dir1, dir2] = [a.x + a.w, b.x + b.w, 1, 1];
			const fora = Math.max(x1, x2) + 44;
			d = `M${x1},${ya} C${fora},${ya} ${fora},${yb + (f.s === f.t ? 14 : 0)} ${x2},${yb + (f.s === f.t ? 14 : 0)}`;
		} else {
			const esq = b.x < a.x;
			[x1, x2, dir1, dir2] = esq ? [a.x, b.x + b.w, -1, 1] : [a.x + a.w, b.x, 1, -1];
			const m = Math.max(40, Math.abs(x1 - x2) / 2);
			d = `M${x1},${ya} C${x1 + dir1 * m},${ya} ${x2 + dir2 * m},${yb} ${x2},${yb}`;
		}
		return `<g class="dg-fio" data-s="${esc(f.s)}" data-t="${esc(f.t)}"><title>${esc(f.dica)}</title><path class="fio ${f.tipo}" d="${d}"/>${ponta(f.ini, x1, ya, dir1)}${ponta(f.fim, x2, yb + (f.s === f.t ? 14 : 0), dir2)}</g>`;
	});
	const cxs = [...por.values()].map((c) => {
		let y = 38;
		const corpo = c.secs.map((s) => {
			const o = `<path class="sep" d="M0,${y} h${c.w}"/>` + s.map((l, i) => `<text class="${l.c || ''}" xml:space="preserve" x="10" y="${y + 17 + i * LINHA}">${esc(l.t)}</text>`).join('');
			y += s.length * LINHA + 9;
			return o;
		});
		return `<g class="dg-cx ${c.fora ? 'fora' : ''} ${c.semPk ? 'sempk' : ''}" data-id="${esc(c.id)}" tabindex="0" role="button" aria-label="${esc(c.titulo)}" transform="translate(${c.x},${c.y})"><rect class="cx" width="${c.w}" height="${c.h}" rx="5"/><rect class="cab" x="1" y="1" width="${c.w - 2}" height="36" rx="4"/><text class="est" x="10" y="14">${esc(curto(c.est, 50))}</text><text class="tit" x="10" y="30">${esc(c.titulo)}</text>${corpo.join('')}</g>`;
	});
	return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" class="dg-svg" viewBox="0 0 ${Math.ceil(w)} ${Math.ceil(h)}" width="${Math.ceil(w)}" height="${Math.ceil(h)}"><style>${ESTILO}</style>${fios.join('')}${cxs.join('')}</svg>` };
}

function escala(z) {
	zoom = Math.min(2, Math.max(0.15, z));
	const svg = $('#dg-palco svg');
	if (!svg || !desenho) return;
	svg.setAttribute('width', desenho.w * zoom);
	svg.setAttribute('height', desenho.h * zoom);
	$('#dg-zoom').textContent = `${Math.round(zoom * 100)}%`;
}
function ajustar() {
	const p = $('#dg-palco');
	if (desenho) escala(Math.min(1, (p.clientWidth - 16) / desenho.w));
}

function desenhar({ manter = false } = {}) {
	for (const b of document.querySelectorAll('#dg-abas button')) b.classList.toggle('ativo', b.dataset.v === aba);
	const semRota = aba === 'raias' && !foco;
	const lista = aba === 'melhorias' || semRota;
	$('#dg-grelha').classList.toggle('so-lista', lista);
	$('#dg-ferr').hidden = aba === 'melhorias';
	for (const b of document.querySelectorAll('#dg-ferr .dg-zoom, #dg-svg, #dg-mermaid, #dg-ver-lado, #dg-cheio')) b.hidden = semRota;
	$('#dg-rot-prov').hidden = aba !== 'tabelas';
	$('#dg-rot-todas').hidden = aba === 'objetos' || semRota;
	$('#dg-rot-todas span').textContent = aba === 'raias' ? 'Mostrar todos os passos' : 'Mostrar tudo dentro das caixas';
	$('#dg-area').parentElement.hidden = aba === 'objetos' || aba === 'raias' || lista;
	$('#dg-schema').parentElement.hidden = aba === 'classes' || aba === 'raias';
	$('#dg-foco').hidden = !foco || lista;
	if (foco) $('#dg-foco').lastChild.textContent = aba === 'raias' ? foco : aba === 'classes' ? uml?.classes.find((c) => c.id === foco)?.nome || foco : semSchema(foco).replace(/[()#]+$/, '');
	legenda();
	if (lista) return ecraInteiro(false), semRota ? raias && listaRaias() : melhorias();
	const cena = aba === 'raias' ? perc && { caixas: [1] } : aba === 'classes' ? uml && cenaClasses() : bd && (aba === 'tabelas' ? cenaTabelas() : cenaObjetos());
	if (!cena) return;
	const palco = $('#dg-palco');
	if (!cena.caixas.length) {
		desenho = null;
		palco.replaceChildren(ctx.el('p', { class: 'dica dg-vazio' }, 'Nada para mostrar com estes filtros.'));
		return lado();
	}
	desenho = aba === 'raias' ? svgRaias() : { ...svgDe(cena), mermaid: cena.mermaid };
	palco.innerHTML = desenho.svg; // só texto escapado por esc()
	if (sel && !palco.querySelector(`[data-id="${CSS.escape(sel)}"]`)) sel = null;
	if (manter) escala(zoom);
	else {
		ajustar();
		if (zoom < 0.55) escala(0.55); // legível à partida; «Ajustar» mostra tudo
		palco.scrollTo(0, 0);
	}
	marcar();
	lado();
}

function marcar() {
	const viz = new Set([sel]);
	for (const f of document.querySelectorAll('#dg-palco .dg-fio')) {
		const e = sel && (f.dataset.s === sel || f.dataset.t === sel);
		f.classList.toggle('longe', !!sel && !e);
		f.classList.toggle('quente', !!e);
		if (e) viz.add(f.dataset.s), viz.add(f.dataset.t);
	}
	for (const c of document.querySelectorAll('#dg-palco .dg-cx')) {
		c.classList.toggle('sel', c.dataset.id === sel);
		c.classList.toggle('longe', !!sel && !viz.has(c.dataset.id));
	}
}

function legenda() {
	const t = (c, x) => `<span><svg width="34" height="12" class="dg-svg"><path class="fio ${c}" d="M1,6 h32"/></svg>${x}</span>`;
	$('#dg-legenda').innerHTML = {
		tabelas: t('fk', 'chave estrangeira') + t('vista', 'ligação provável: uma vista junta-as') + t('nome', 'ligação provável: pelo nome da coluna') + '<span>PK chave primária · FK chave estrangeira · → ligação provável · pé de galinha = muitos</span><span class="dg-sempk">caixa vermelha = sem chave primária</span>',
		objetos: t('le', 'lê') + t('escreve', 'grava ou valida'),
		classes: t('herda', 'herda (triângulo)') + t('usa', 'usa ou cria (seta)') + '<span>+ público · # protegido · − privado</span>',
		raias: t('escreve', 'grava na tabela') + t('nome', 'lê') + t('usa', 'saída: responde e pode terminar aqui') + '<span>↻ dentro de um ciclo · ! ponto a rever · +N passos recolhidos</span>',
		melhorias: '',
	}[aba === 'raias' && !foco ? 'melhorias' : aba];
}

// ------------------------------------------------------------------ painel lateral e ecrã inteiro
function verLado(v) {
	ladoAberto = v;
	localStorage.setItem('faststunt-dg-lado', v ? '1' : '0');
	$('#dg-grelha').classList.toggle('sem-lado', !v);
	$('#dg-ver-lado').textContent = v ? 'Ocultar detalhes' : 'Mostrar detalhes';
	$('#dg-ver-lado').setAttribute('aria-expanded', String(v));
}
const cheio = () => $('#dg-tela').classList.contains('cheio');
function marcarCheio(v) {
	if (cheio() === v) return;
	$('#dg-tela').classList.toggle('cheio', v);
	$('#dg-cheio').textContent = v ? 'Sair do ecrã inteiro' : 'Ecrã inteiro';
	// em ecrã inteiro só se vê o que está dentro do elemento: os avisos vão com ele
	(v ? $('#dg-tela') : document.body).append($('#toasts'));
}
/** Ecrã inteiro do browser; se este o recusar, ocupa a janela toda. */
function ecraInteiro(v) {
	marcarCheio(v);
	if (v) $('#dg-tela').requestFullscreen?.().catch(() => {});
	else if (document.fullscreenElement) document.exitFullscreen();
}

const h4 = (t) => ctx.el('h4', {}, t);
const bt = (texto, fn, ic, extra = '') => ctx.el('button', { type: 'button', class: `bt pequeno ${extra}`, onclick: fn }, ic ? ctx.icone(ic) : null, texto);
const ir = (id, texto) => ctx.el('button', { type: 'button', class: 'en-ir', onclick: () => focar(id) }, texto);

function focar(id) {
	foco = id;
	sel = id;
	if (aba === 'raias') return (sel = null), carregarRaias(id);
	if (aba === 'classes') return carregarUml();
	desenhar();
}

function lado() {
	const l = $('#dg-lado');
	if (aba === 'raias') return perc && l.replaceChildren(...ladoRaias());
	if (!sel) return l.replaceChildren(...resumo());
	if (aba === 'classes') return l.replaceChildren(...ladoClasse(uml.classes.find((c) => c.id === sel)));
	const t = bd.tabelas.find((x) => x.id === sel);
	if (t) return l.replaceChildren(...ladoTabela(t));
	const o = [...bd.vistas, ...bd.rotinas, ...bd.triggers].find((x) => x.id === sel);
	l.replaceChildren(...(o ? ladoObjeto(o) : [ctx.el('h3', {}, semSchema(sel)), ctx.el('p', { class: 'dica' }, `Vive no schema ${sel.split('.')[0]}.`)]));
}

function resumo() {
	if (aba === 'classes')
		return [ctx.el('h3', {}, foco ? 'À volta da classe' : areaUml), ctx.el('p', {}, `${uml.classes.length} classes${uml.total > uml.classes.length ? ` (as mais ligadas de ${uml.total})` : ''} e ${uml.ligacoes.length} ligações.`), ctx.el('p', { class: 'dica' }, 'Clica numa classe para a ver em detalhe; duplo clique desenha só o que está à volta dela.')];
	const c = bd.conta;
	return [
		ctx.el('h3', {}, bd.schema),
		ctx.el('ul', { class: 'en-lista' }, [`${c.tabelas} tabelas em uso${c.lixo ? ` (${c.lixo} marcadas para apagar foram ignoradas)` : ''}`, `${c.fk} chaves estrangeiras`, `${c.provaveis} ligações prováveis sem chave`, `${c.vistas} vistas, ${c.unioes} com UNION`, `${c.rotinas} procedimentos e ${c.triggers} triggers`].map((x) => ctx.el('li', {}, x))),
		ctx.el('p', { class: 'dica' }, 'Clica numa caixa para a ver em detalhe; duplo clique desenha só o que está à volta dela. Ctrl + roda do rato aproxima.'),
		c.semPk ? [h4(`Sem chave primária (${c.semPk})`), areaBd === SEM_PK && aba === 'tabelas' ? null : bt('Desenhar só estas', () => ((aba = 'tabelas'), (foco = ''), (areaBd = SEM_PK), seletores(), desenhar())), ctx.el('ul', { class: 'en-lista' }, bd.tabelas.filter((t) => t.semPk && !t.fora).map((t) => ctx.el('li', {}, ctx.el('button', { type: 'button', class: 'en-ir', onclick: () => ((aba = 'tabelas'), seletores(), focar(t.id)) }, t.nome))))] : ctx.el('p', {}, 'Todas as tabelas em uso têm chave primária.'),
		bd.melhorias.length ? bt(`Ver ${bd.melhorias.length} melhorias`, () => mudar('melhorias'), 'alerta') : null,
	].flat().filter(Boolean);
}

function ladoTabela(t) {
	const de = bd.ligacoes.filter((l) => l.s === t.id);
	const para = bd.ligacoes.filter((l) => l.t === t.id);
	const origem = (l) => (l.origem === 'fk' ? `chave ${l.fk.nome} · ao apagar: ${l.fk.aoApagar}` : l.origem === 'vista' ? `sem chave · junta-as a vista ${l.vistas[0]}` : 'sem chave · pelo nome');
	const objs = [...bd.vistas.filter((v) => v.le.includes(t.id)), ...bd.rotinas.filter((r) => [...r.le, ...r.escreve].includes(t.id)), ...bd.triggers.filter((g) => g.tabela === t.id)];
	const ms = bd.melhorias.filter((m) => m.alvo === t.id);
	return [
		ctx.el('h3', { class: 'es-titulo' }, t.nome),
		ctx.el('p', { class: 'dica' }, `${t.schema} · ~${num(t.linhas)} linhas · ${t.motor} · ${t.collation}${t.area ? ` · ${t.area}` : ''}`),
		t.semPk ? ctx.el('p', { class: 'dg-sempk' }, 'Esta tabela não tem chave primária.') : null,
		foco === t.id ? null : bt('Só à volta desta', () => focar(t.id), 'seta'),
		de.length ? [h4(`Aponta para (${de.length})`), ctx.el('ul', { class: 'en-lista' }, de.map((l) => ctx.el('li', {}, `${l.cols.join(', ')} → `, ir(l.t, nomeDe(l.t)), ctx.el('small', {}, ` ${origem(l)}`))))] : null,
		para.length ? [h4(`É apontada por (${para.length})`), ctx.el('ul', { class: 'en-lista' }, para.slice(0, 40).map((l) => ctx.el('li', {}, ir(l.s, nomeDe(l.s)), ctx.el('small', {}, ` ${l.cols.join(', ')} · ${l.origem === 'fk' ? 'chave' : 'sem chave'}`))))] : null,
		objs.length ? [h4('Vistas, procedimentos e triggers'), ctx.el('ul', { class: 'en-lista' }, objs.map((o) => ctx.el('li', {}, ctx.el('button', { type: 'button', class: 'en-ir', onclick: () => ((aba = 'objetos'), focar(o.id)) }, o.nome))))] : null,
		ms.length ? [h4('Melhorias'), ms.map((m) => ponto(m))] : null,
		h4(`Colunas (${t.colunas.length})`),
		ctx.el('ul', { class: 'en-lista dg-cols' }, t.colunas.map((c) => ctx.el('li', {}, ctx.el('code', {}, c.nome), ctx.el('small', {}, ` ${c.tipo}${c.nulo ? '' : ' · obrigatória'}${c.pk ? ' · chave primária' : c.unica ? ' · única' : c.indice ? ' · índice' : ''}${c.auto ? ' · automática' : ''}`)))),
	].flat().filter(Boolean);
}

function ladoObjeto(o) {
	const lista = (t, xs) => (xs?.length ? [h4(t), ctx.el('ul', { class: 'en-lista' }, xs.map((x) => ctx.el('li', {}, ir(x, nomeDe(x)))))] : null);
	return [
		ctx.el('h3', { class: 'es-titulo' }, o.nome),
		o.partes ? ctx.el('p', {}, o.uniao ? `Vista que junta ${o.partes.length} consultas com ${o.uniao}: as linhas de cada uma ficam umas por baixo das outras.` : 'Vista com uma só consulta.') : null,
		o.quando ? ctx.el('p', {}, `Trigger que corre ${o.quando === 'BEFORE' ? 'antes' : 'depois'} de cada ${o.evento} em ${nomeDe(o.tabela)}${o.define.length ? ` e define ${o.define.join(', ')}` : ''}.`) : null,
		o.parametros ? ctx.el('p', {}, `Procedimento guardado na base de dados. Recebe: ${o.parametros.join('; ') || 'nada'}.`) : null,
		foco === o.id ? null : bt('Só à volta deste', () => focar(o.id), 'seta'),
		o.uniao ? o.partes.map((p, i) => lista(`Parte ${i + 1} lê`, p)) : lista('Lê', o.le),
		lista('Grava em', o.escreve),
		o.sql ? [h4('Código'), ctx.el('pre', { class: 'dg-sql' }, o.sql.replace(/\n\s*\n/g, '\n'))] : null,
		bd.melhorias.filter((m) => m.alvo === o.id || (o.tabela && m.titulo.includes(o.nome))).map((m) => ponto(m)),
	].flat(2).filter(Boolean);
}

function ladoClasse(c) {
	if (!c) return resumo();
	const nome = new Map(uml.classes.map((x) => [x.id, x.nome]));
	const ls = (t, xs, k) => (xs.length ? [h4(t), ctx.el('ul', { class: 'en-lista' }, xs.map((l) => ctx.el('li', {}, ctx.el('small', {}, l.tipo + ' '), ir(l[k], nome.get(l[k])))))] : null);
	const url = ctx.editor().replace('{ficheiro}', encodeURI(`${uml.raiz.replace(/[\\/]+$/, '')}/${c.ficheiro}`.replace(/\\/g, '/'))).replace('{linha}', String(c.linha || 1));
	return [
		ctx.el('h3', { class: 'es-titulo' }, c.nome),
		ctx.el('p', { class: 'dica' }, `${NOME_TIPO[c.tipo] || c.tipo}${c.area ? ` · ${c.area}` : ''}${c.base.length ? ` · herda de ${c.base.join(', ')}` : ''}`),
		ctx.el('div', { class: 'es-lado-acoes' }, ctx.el('a', { class: 'bt pequeno', href: url }, 'Abrir código'), foco === c.id ? null : bt('Só à volta desta', () => focar(c.id), 'seta')),
		c.tabelas.length ? [h4('Tabelas'), ctx.el('ul', { class: 'en-lista' }, c.tabelas.map((t) => ctx.el('li', {}, ctx.el('button', { type: 'button', class: 'en-ir', onclick: () => verTabela(t) }, t))))] : null,
		ls('Para', uml.ligacoes.filter((l) => l.s === c.id), 't'),
		ls('De', uml.ligacoes.filter((l) => l.t === c.id), 's'),
		c.atributos.length ? [h4(`Atributos (${c.atributos.length})`), ctx.el('ul', { class: 'en-lista dg-cols' }, c.atributos.map((a) => ctx.el('li', {}, ctx.el('code', {}, `${a.sinal} ${a.nome}`), ctx.el('small', {}, ` ${a.tipo}`))))] : null,
		h4(`Métodos (${c.metodos.length})`),
		ctx.el('ul', { class: 'en-lista dg-cols' }, c.metodos.map((m) => ctx.el('li', {}, ctx.el('code', {}, `${m.sinal} ${m.nome}(${m.params.join(', ')})`)))),
	].flat().filter(Boolean);
}

async function verTabela(nome) {
	if (!bd) await carregarBd();
	const t = bd?.tabelas.find((x) => x.nome === nome);
	if (!t) return ctx.toast(`«${nome}» não está no schema ${bd?.schema || ''}. Escolhe outro schema no separador Tabelas.`, 'info');
	aba = 'tabelas';
	focar(t.id);
}

// ------------------------------------------------------------------ melhorias
function copiar(txt, msg) {
	navigator.clipboard?.writeText(txt).then(() => ctx.toast(msg, 'info'), () => ctx.toast('Não deu para copiar: seleciona o texto à mão.', 'erro'));
}
function ponto(m, ver = false) {
	return ctx.el(
		'details',
		{ class: `dg-ponto dg-${m.grav}` },
		ctx.el('summary', {}, m.titulo),
		ctx.el('p', {}, m.motivo),
		ctx.el('p', {}, ctx.el('b', {}, 'O que fazer: '), m.sugestao),
		m.sql ? ctx.el('pre', { class: 'dg-sql' }, m.sql) : null,
		decisao(`bd:${m.tipo}:${m.titulo}`),
		ctx.el('div', { class: 'es-lado-acoes' }, m.sql ? bt('Copiar SQL', () => copiar(m.sql, 'SQL copiado. O painel nunca o corre.'), 'copiar') : null, ver ? bt('Ver no diagrama', () => ((aba = bd.tabelas.some((t) => t.id === m.alvo) ? 'tabelas' : 'objetos'), focar(m.alvo)), 'mapa') : null, bt('Passar ao chat', () => passar([m.id]), 'copiar')),
	);
}
function melhorias() {
	if (!bd) return;
	desenho = null;
	const corpo = GRAVS.map(([g, nome, dica]) => {
		const xs = bd.melhorias.filter((m) => m.grav === g && !semProblema(`bd:${m.tipo}:${m.titulo}`));
		if (!xs.length) return null;
		const tipos = [...new Set(xs.map((m) => m.tipo))];
		return ctx.el('section', { class: 'dg-grav' }, ctx.el('h2', {}, `${nome} (${xs.length})`), ctx.el('p', { class: 'dica' }, dica), tipos.map((t) => {
			const ys = xs.filter((m) => m.tipo === t);
			return ctx.el('details', { class: `dg-tipo dg-${g}`, open: ys.length <= 4 }, ctx.el('summary', {}, `${TIPOS_M[t] || t} `, ctx.el('small', {}, String(ys.length))), ctx.el('div', { class: 'es-lado-acoes' }, bt('Passar este grupo ao chat', () => passar(ys.map((m) => m.id)), 'copiar')), ys.map((m) => ponto(m, true)));
		}));
	});
	$('#dg-palco').replaceChildren(ctx.el('div', { class: 'dg-lista' }, ctx.el('p', { class: 'dica' }, 'Sugestões tiradas só da estrutura da base de dados. O número de linhas é uma estimativa. O painel nunca corre este SQL: serve para uma migration, depois de confirmado. O que marcares como «Não é problema» sai desta lista.'), bd.melhorias.length ? corpo : ctx.el('p', {}, 'Nada a melhorar neste schema.')));
}
const passar = (ids) => pedirPassagem('diagramaPassagem', { schema: bd.schema, ids: ids || [] });
const passarRaias = (ids) => pedirPassagem('diagramaRaiasPassagem', { ids });
async function pedirPassagem(rota, corpo) {
	ecraInteiro(false); // o texto aparece por cima do diagrama
	try {
		ultima = await ctx.api('POST', rota, corpo);
		$('#dg-passagem').hidden = false;
		$('#dg-passagem-texto').textContent = ultima.texto;
		$('#dg-passagem-dica').textContent = `Guardada em ${ultima.caminho}.`;
		$('#dg-passagem').scrollIntoView({ behavior: 'smooth', block: 'start' });
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}

// ------------------------------------------------------------------ exportar
function descarregar(nome, texto, tipo) {
	const a = ctx.el('a', { href: URL.createObjectURL(new Blob([texto], { type: tipo })), download: nome });
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** SVG autónomo: as variáveis do tema passam a valores e leva um fundo. */
export function svgAutonomo(svg, valor) {
	return svg.replace(/var\((--[\w-]+)\)/g, (_, v) => valor(v)).replace(/(<\/style>)/, `$1<rect width="100%" height="100%" fill="${valor('--mapa-fundo')}"/>`);
}
const nomeFicheiro = () => `diagrama-${aba}-${(foco || (aba === 'classes' ? areaUml : `${bd.schema}-${areaBd || 'tudo'}`)).normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w-]+/g, '-').toLowerCase()}`;
function exportar(como) {
	if (!desenho) return ctx.toast('Não há diagrama para exportar.', 'info');
	if (como === 'mermaid') return copiar(desenho.mermaid(), 'Mermaid copiado: cola num .md ou em mermaid.live.');
	const css = getComputedStyle(document.documentElement);
	descarregar(nomeFicheiro() + '.svg', svgAutonomo(desenho.svg, (v) => css.getPropertyValue(v).trim().replace(/"/g, "'")), 'image/svg+xml');
}

// ------------------------------------------------------------------ carregar
const opcoes = (sel_, xs, v) => sel_.replaceChildren(...xs.map(([val, t]) => ctx.el('option', { value: val, selected: val === v }, t)));
function aviso(titulo, texto) {
	desenho = null;
	$('#dg-lado').replaceChildren();
	$('#dg-palco').replaceChildren(ctx.el('div', { class: 'dg-vazio' }, ctx.el('p', {}, titulo), texto ? ctx.el('p', { class: 'dica' }, texto) : null));
}
function seletores() {
	if (bd) opcoes($('#dg-schema'), bd.schemas.map((s) => [s, s]), bd.schema);
	if (aba === 'classes' && uml) opcoes($('#dg-area'), uml.areas.map((a) => [a.nome, `${a.nome} (${a.total})`]), areaUml);
	else if (bd) opcoes($('#dg-area'), [['', 'Todas as áreas'], ...(bd.conta.semPk ? [[SEM_PK, `Sem chave primária (${bd.conta.semPk})`]] : []), ...bd.areas.map((a) => [a.nome, `${a.nome} (${a.total})`])], areaBd);
	const nomes = aba === 'raias' ? raias?.rotas.map((r) => r.id) : aba === 'classes' ? uml?.indice.map((c) => c.nome) : aba === 'objetos' ? bd && [...bd.vistas, ...bd.rotinas, ...bd.triggers].map((o) => o.nome) : bd?.tabelas.map((t) => t.nome);
	$('#dg-nomes').replaceChildren(...(nomes || []).map((n) => ctx.el('option', { value: n })));
}
async function carregarBd(atualizar = false) {
	const n = ++pedido;
	aviso('A ler a estrutura da base de dados…', 'Na primeira vez pode levar uns 10 segundos.');
	try {
		const r = await ctx.api('GET', 'diagramaBd', undefined, { ...(schema ? { schema } : {}), ...(atualizar ? { atualizar: 1 } : {}) });
		if (n !== pedido) return;
		if (r.semComando) return aviso('Falta dizer como ler a base de dados.', `Junta "diagrama.comando" em ${r.ficheiro} (ver docs/diagramas.md).`);
		if (r.erro) return aviso('Não foi possível ler a base de dados.', `${r.erro}. Confirma que está ligada (página Docker).`);
		const primeira = !bd;
		bd = r;
		schema = r.schema;
		if (primeira || !(areaBd === SEM_PK ? r.conta.semPk : r.areas.some((a) => a.nome === areaBd))) areaBd = r.areas[0]?.nome || '';
		if (foco && !r.tabelas.some((t) => t.id === foco)) foco = '';
		seletores();
		desenhar();
	} catch (e) {
		if (n === pedido) aviso('Não foi possível ler a base de dados.', e.message);
	}
}
async function carregarUml() {
	const n = ++pedido;
	try {
		const r = await ctx.api('GET', 'diagramaClasses', undefined, foco ? { classe: foco } : areaUml ? { area: areaUml } : {});
		if (n !== pedido) return;
		uml = r;
		areaUml = areaUml || r.area;
		seletores();
		desenhar();
	} catch (e) {
		if (n === pedido) aviso('Não foi possível ler as classes.', e.message);
	}
}
function mudar(v) {
	aba = v;
	foco = '';
	sel = null;
	$('#dg-busca').value = '';
	seletores();
	if (v === 'raias') return raias ? (pedido++, desenhar()) : carregarRaias();
	if (v === 'classes') return carregarUml();
	if (!bd) return carregarBd();
	pedido++;
	desenhar();
}
function procurar() {
	const q = $('#dg-busca').value.trim().toLowerCase();
	if (!q) return;
	if (aba === 'raias') {
		const r = raias?.rotas.find((x) => x.id.toLowerCase() === q) || raias?.rotas.find((x) => `${x.id} ${x.nome} ${x.handler}`.toLowerCase().includes(q));
		return r ? focar(r.id) : ctx.toast('Nenhum endereço com esse nome.', 'info');
	}
	const xs = aba === 'classes' ? uml?.indice : aba === 'objetos' ? [...bd.vistas, ...bd.rotinas, ...bd.triggers, ...bd.tabelas] : bd?.tabelas;
	const a = xs?.find((x) => x.nome.toLowerCase() === q) || xs?.find((x) => x.nome.toLowerCase().includes(q));
	if (!a) return ctx.toast('Nada encontrado com esse nome.', 'info');
	focar(a.id);
}

/** Outra página pede para abrir já num sítio: { aba: 'raias' | 'bd', schema, foco }. */
export function destino(a) {
	alvo = a;
}
async function irAoDestino() {
	const a = alvo;
	alvo = null;
	sel = null;
	foco = '';
	if (a.aba === 'raias') {
		aba = 'raias';
		raias ||= await ctx.api('GET', 'diagramaRaias', undefined, {}).catch(() => null);
		return focar(a.foco);
	}
	aba = 'tabelas';
	if (!bd || bd.schema !== a.schema) (schema = a.schema), await carregarBd();
	if (!bd) return;
	if (!bd.tabelas.some((t) => t.id === a.foco)) aba = 'objetos';
	seletores();
	focar(a.foco);
}

export function abrir(c) {
	ctx = c;
	if (!preparado) {
		preparado = true;
		for (const b of document.querySelectorAll('#dg-abas button')) b.addEventListener('click', () => mudar(b.dataset.v));
		$('#dg-schema').addEventListener('change', (e) => ((schema = e.target.value), (foco = ''), (sel = null), carregarBd()));
		$('#dg-area').addEventListener('change', (e) => {
			foco = '';
			sel = null;
			if (aba === 'classes') return (areaUml = e.target.value), carregarUml();
			areaBd = e.target.value;
			desenhar();
		});
		$('#dg-busca').addEventListener('change', procurar);
		$('#dg-busca').addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), procurar()));
		$('#dg-todas').addEventListener('change', (e) => ((todas = e.target.checked), desenhar({ manter: true })));
		$('#dg-provaveis').addEventListener('change', (e) => ((provaveis = e.target.checked), desenhar({ manter: true })));
		$('#dg-foco').addEventListener('click', () => ((foco = ''), (sel = null), ($('#dg-busca').value = ''), aba === 'classes' ? carregarUml() : desenhar()));
		$('#dg-ver-lado').addEventListener('click', () => verLado(!ladoAberto));
		$('#dg-cheio').addEventListener('click', () => ecraInteiro(!cheio()));
		document.addEventListener('fullscreenchange', () => marcarCheio(document.fullscreenElement === $('#dg-tela')));
		document.addEventListener('keydown', (e) => e.key === 'Escape' && cheio() && !document.fullscreenElement && ecraInteiro(false));
		window.addEventListener('hashchange', () => cheio() && ecraInteiro(false));
		verLado(localStorage.getItem('faststunt-dg-lado') !== '0');
		$('#dg-mais').addEventListener('click', () => escala(zoom * 1.2));
		$('#dg-menos').addEventListener('click', () => escala(zoom / 1.2));
		$('#dg-ajustar').addEventListener('click', ajustar);
		$('#dg-svg').addEventListener('click', () => exportar('svg'));
		$('#dg-mermaid').addEventListener('click', () => exportar('mermaid'));
		$('#dg-atualizar').addEventListener('click', () => (aba === 'raias' ? carregarRaias(foco) : aba === 'classes' ? carregarUml() : carregarBd(true)));
		$('#dg-passar').addEventListener('click', () => (aba === 'raias' ? (foco ? passarRaias([foco]) : ctx.toast('Escolhe um endereço ou usa o botão de um grupo.', 'info')) : bd ? passar(null) : ctx.toast('Abre primeiro o separador Tabelas.', 'info')));
		$('#dg-passagem-fechar').addEventListener('click', () => ($('#dg-passagem').hidden = true));
		$('#dg-passagem-copiar').addEventListener('click', () => ultima && copiar(ultima.texto, 'Texto copiado.'));
		$('#dg-passagem-pedido').addEventListener('click', () => ultima && copiar(`Lê ${ultima.caminho} e trata dos pontos pela ordem indicada, seguindo as regras do projeto.`, 'Pedido copiado: cola-o na conversa do projeto.'));
		const palco = $('#dg-palco');
		const id = (e) => e.target.closest?.('.dg-cx')?.dataset.id;
		let arrasto = null;
		palco.addEventListener('click', (e) => {
			if (aba === 'melhorias' || !desenho || arrasto?.moveu) return;
			const x = id(e) || null;
			sel = x === sel ? null : x;
			marcar();
			lado();
		});
		// os nomes das raias acompanham o deslocamento
		palco.addEventListener('scroll', () => palco.querySelector('.topo')?.setAttribute('transform', `translate(0,${palco.scrollTop / zoom})`));
		palco.addEventListener('dblclick', (e) => id(e) && aba !== 'raias' && focar(id(e)));
		palco.addEventListener('keydown', (e) => {
			if (!id(e)) return;
			if (e.key === 'Enter' && aba !== 'raias') focar(id(e));
			if (e.key === ' ' || (e.key === 'Enter' && aba === 'raias')) e.preventDefault(), (sel = id(e)), marcar(), lado();
		});
		palco.addEventListener('wheel', (e) => e.ctrlKey && desenho && (e.preventDefault(), escala(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12))), { passive: false });
		palco.addEventListener('pointerdown', (e) => {
			arrasto = desenho && e.button === 0 ? { x: e.clientX, y: e.clientY, l: palco.scrollLeft, t: palco.scrollTop, moveu: false, ativo: true } : null;
		});
		palco.addEventListener('pointermove', (e) => {
			if (!arrasto?.ativo) return;
			if (!e.buttons) return void (arrasto.ativo = false);
			if (Math.abs(e.clientX - arrasto.x) + Math.abs(e.clientY - arrasto.y) > 5) arrasto.moveu = true;
			palco.scrollTo(arrasto.l - e.clientX + arrasto.x, arrasto.t - e.clientY + arrasto.y);
		});
		palco.addEventListener('pointerup', () => arrasto && (arrasto.ativo = false));
	}
	// as decisões primeiro: a lista tira o que não é problema
	lerEstados().then(() => (alvo ? irAoDestino() : (aba === 'raias' ? !raias : aba === 'classes' ? !uml : !bd) ? mudar(aba) : desenhar({ manter: true })));
}
