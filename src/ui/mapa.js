// Mapa do projeto em 3D/2D (3d-force-graph, servido localmente — sem CDN).
// Nós = classes, tabelas, views e grupos de rotas; ligações agregadas.
// Tudo o que é texto do código entra por textContent (o tooltip escapa HTML).

let ctx = null; // { api, el, toast, pedirTexto, config(), editor(), guardarMapa() }
let G = null;
let dados = null;
let porId = new Map();
let viz = new Map(); // id -> Set(vizinhos)
let iniciado = false;
let raf = 0;
let visiveis = { nodes: [], links: [] };

const m = {
	dim: 3,
	agrupar: 'comunidade',
	colorir: 'tipo',
	ocultar: new Set(['migracao', 'teste']),
	tamanho: 1,
	etiquetas: true,
	setas: false,
	avisos: false,
	cores: {},
	foco: null, // texto: só nós que o contêm (+ vizinhos)
	sel: null, // id selecionado
	hover: null,
	destaque: null, // Set de ids realçados (seleção + vizinhos)
	modo: null, // null | 'impacto' | 'escolher-destino' | 'caminho'
	impacto: null, // { id: nível }
	caminho: null, // Set de ids
	caminhoLig: null, // Set "a|b"
};

const TIPOS = {
	controller: ['Controllers', '#4f8cff'],
	model: ['Models', '#22c55e'],
	service: ['Services', '#a855f7'],
	helper: ['Helpers', '#f59e0b'],
	classe: ['Classes', '#94a3b8'],
	interface: ['Interfaces', '#06b6d4'],
	trait: ['Traits', '#ec4899'],
	enum: ['Enums', '#84cc16'],
	tabela: ['Tabelas', '#fb923c'],
	view: ['Views', '#facc15'],
	rota: ['Rotas', '#14b8a6'],
	migracao: ['Migrações', '#64748b'],
	teste: ['Testes', '#78716c'],
};
const NIVEL = ['#ef4444', '#f97316', '#f59e0b', '#eab308', '#a3e635', '#22d3ee'];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function hashCor(s) {
	let h = 0;
	for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return `hsl(${h % 360} 70% 60%)`;
}
function corTipo(t) {
	return m.cores[t] || TIPOS[t]?.[1] || hashCor(t);
}
function rgba(cor, a) {
	if (cor.startsWith('#')) {
		const n = parseInt(cor.slice(1), 16);
		return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
	}
	if (cor.startsWith('hsl(')) return cor.replace(')', ` / ${a})`);
	return cor;
}
const escuro = () => document.documentElement.dataset.tema !== 'claro';
const fundo = () => getComputedStyle(document.documentElement).getPropertyValue('--mapa-fundo').trim() || '#070b17';
const grupoDe = (n) => (m.agrupar === 'tipo' ? n.t : m.agrupar === 'pasta' ? n.p : n.c);

// ------------------------------------------------------------------ arranque
function carregarLib() {
	if (window.ForceGraph3D) return Promise.resolve();
	return new Promise((ok, ko) => {
		const s = document.createElement('script');
		s.src = '/vendor/3d-force-graph.js';
		s.onload = ok;
		s.onerror = () => ko(new Error('não consegui carregar o motor do mapa (reinstala o faststunt)'));
		document.head.append(s);
	});
}

export async function abrir(c) {
	ctx = c;
	if (iniciado) {
		if (G) {
			acordar();
			ciclo();
		}
		return;
	}
	iniciado = true;
	try {
		aplicarConfig(ctx.config());
		await carregarLib();
		dados = await ctx.api('GET', 'mapa');
		indexar();
		montar();
		montarControlos();
		filtrar(true);
		$('#mapa-carregar').hidden = true;
	} catch (e) {
		iniciado = false;
		$('#mapa-carregar').textContent = `Não foi possível abrir o mapa: ${e.message}`;
	}
}

export function pausar() {
	if (!G) return;
	G.pauseAnimation();
	m.aDormir = true;
	clearTimeout(dormir);
	cancelAnimationFrame(raf);
	raf = 0;
}

function aplicarConfig(c) {
	m.dim = c.dimensoes === 2 ? 2 : 3;
	m.agrupar = c.agrupar || 'comunidade';
	m.colorir = c.colorir || 'tipo';
	m.ocultar = new Set(c.ocultar || []);
	m.tamanho = Number(c.tamanho) || 1;
	m.etiquetas = c.etiquetas !== false;
	m.cores = { ...(c.cores || {}) };
}

function indexar() {
	porId = new Map(dados.nos.map((n) => [n.id, n]));
	viz = new Map();
	for (const l of dados.ligacoes) {
		for (const [a, b] of [[l.s, l.t], [l.t, l.s]]) {
			if (!viz.has(a)) viz.set(a, new Set());
			viz.get(a).add(b);
		}
	}
}

// ------------------------------------------------------------------ grafo
function montar() {
	const palco = $('#mapa-palco');
	// Desempenho: só linhas finas (nada de cilindros nem partículas), esferas com
	// poucos polígonos, pixel ratio limitado e nada de repintar ao passar o rato.
	G = window
		.ForceGraph3D({ controlType: 'orbit', rendererConfig: { antialias: true, powerPreference: 'high-performance' } })(palco)
		.backgroundColor(fundo())
		.showNavInfo(false)
		.numDimensions(m.dim)
		.nodeRelSize(4)
		.nodeId('id')
		.nodeVal((n) => (1 + Math.sqrt(n.d || 0) * 1.5 + (n.t === 'rota' ? Math.sqrt(n.q || 1) : 0)) * m.tamanho)
		.nodeColor(corNo)
		.nodeOpacity(0.95)
		.nodeResolution(dados.nos.length > 600 ? 6 : 10)
		.nodeLabel((n) => `<div style="padding:4px 6px"><b>${esc(n.n)}</b><br><span style="opacity:.75">${esc(TIPOS[n.t]?.[0] || n.t)} · ${n.d || 0} ligações${n.c && !['isolados', 'pontes', n.n].includes(n.c) ? ' · ' + esc(n.c) : ''}</span></div>`)
		.linkLabel(() => '')
		.linkColor(corLig)
		.linkWidth(0)
		.linkOpacity(escuro() ? 0.35 : 0.5)
		.linkDirectionalArrowLength(m.setas ? 3 : 0)
		.linkDirectionalArrowRelPos(1)
		.enableNodeDrag(false)
		.warmupTicks(80)
		.cooldownTicks(200)
		.onNodeClick((n) => clicarNo(n))
		.onNodeHover((n) => (palco.style.cursor = n ? 'pointer' : ''))
		.onBackgroundClick(() => {
			if (m.modo === 'escolher-destino') return;
			limparSelecao();
		});
	G.renderer().setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
	repousar(palco);
	G.d3Force('charge').strength(-38);
	G.d3Force('link').distance((l) => (l.k === 'tabela' || l.k === 'view' ? 22 : 34));
	G.d3Force('grupo', forcaGrupo());
	G.d3Force('gravidade', forcaGravidade()); // os nós sem ligações não fogem para longe

	new ResizeObserver(() => {
		G.width(palco.clientWidth);
		G.height(palco.clientHeight);
	}).observe(palco);
	window.addEventListener('faststunt-tema', () => {
		G.backgroundColor(fundo());
		G.linkOpacity(escuro() ? 0.35 : 0.5);
		repintar();
	});
	document.addEventListener('keydown', (e) => {
		if (e.key === 'Escape' && !$('[data-vista="mapa"]').hidden) {
			if (m.modo) sairModo();
			else limparSelecao();
		}
	});
	ciclo();
}

/**
 * Parado e sem mexer no rato, o mapa deixa de desenhar (0 % de CPU/GPU).
 * Qualquer gesto no palco, ou uma mudança feita pelo painel, acorda-o.
 */
let dormir = 0;
let simulando = true;
function acordar() {
	if (!G) return;
	if (m.aDormir) {
		m.aDormir = false;
		G.resumeAnimation();
	}
	clearTimeout(dormir);
	dormir = setTimeout(() => {
		if (simulando || $('[data-vista="mapa"]').hidden) return;
		m.aDormir = true;
		G.pauseAnimation();
	}, 2500);
	m.etiquetasSujas = true;
}
function repousar(palco) {
	for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart']) palco.addEventListener(ev, acordar, { passive: true });
	G.onEngineTick(() => ((simulando = true), (m.etiquetasSujas = true)));
	G.onEngineStop(() => {
		simulando = false;
		if (m.enquadrar) {
			m.enquadrar = false;
			G.zoomToFit(700, 30);
		}
		acordar();
	});
}

function forcaGravidade() {
	let nodes = [];
	const f = (alpha) => {
		const k = 0.03 * alpha;
		for (const n of nodes) {
			const s = (n.d || 0) > 2 ? k : k * 5; // os soltos e as pontas puxam mais para o centro
			n.vx -= (n.x || 0) * s;
			n.vy -= (n.y || 0) * s;
			if (m.dim === 3) n.vz -= (n.z || 0) * s;
		}
	};
	f.initialize = (ns) => (nodes = ns);
	return f;
}

/** Força que junta os nós do mesmo grupo (subsistema, tipo ou pasta). */
function forcaGrupo() {
	let nodes = [];
	const f = (alpha) => {
		const c = new Map();
		for (const n of nodes) {
			const g = grupoDe(n);
			const a = c.get(g) || { x: 0, y: 0, z: 0, k: 0 };
			a.x += n.x || 0;
			a.y += n.y || 0;
			a.z += n.z || 0;
			a.k++;
			c.set(g, a);
		}
		const s = 0.22 * alpha;
		for (const n of nodes) {
			const a = c.get(grupoDe(n));
			if (!a || a.k < 2) continue;
			n.vx += (a.x / a.k - n.x) * s;
			n.vy += (a.y / a.k - n.y) * s;
			if (m.dim === 3) n.vz += (a.z / a.k - n.z) * s;
		}
	};
	f.initialize = (ns) => (nodes = ns);
	return f;
}

function corNo(n) {
	let base = m.colorir === 'grupo' ? hashCor(grupoDe(n)) : corTipo(n.t);
	if (m.modo === 'impacto' && m.impacto) {
		const lv = m.impacto[n.id];
		return lv === undefined ? rgba('#8090b0', 0.07) : NIVEL[Math.min(lv, NIVEL.length - 1)];
	}
	if ((m.modo === 'caminho' || m.modo === 'escolher-destino') && m.caminho) return m.caminho.has(n.id) ? base : rgba(base, 0.08);
	if (m.avisos) return n.a ? '#ef4444' : rgba(base, 0.18);
	if (m.destaque) return m.destaque.has(n.id) ? base : rgba(base, 0.12);
	return base;
}

const idDe = (x) => (typeof x === 'object' ? x.id : x);

function ligRealcada(l) {
	const a = idDe(l.source);
	const b = idDe(l.target);
	if (m.modo === 'caminho' && m.caminhoLig) return m.caminhoLig.has(a + '|' + b) || m.caminhoLig.has(b + '|' + a);
	if (m.modo === 'impacto' && m.impacto) return m.impacto[a] !== undefined && m.impacto[b] !== undefined;
	return !!m.sel && (a === m.sel || b === m.sel);
}

function corLig(l) {
	if (ligRealcada(l)) return m.modo === 'impacto' ? '#f97316' : escuro() ? '#c7d2fe' : '#4f46e5';
	if (m.destaque || m.modo) return escuro() ? 'rgba(120,135,170,0.06)' : 'rgba(80,90,120,0.06)';
	return escuro() ? 'rgba(140,155,195,0.35)' : 'rgba(80,90,130,0.35)';
}

let pendente = 0;
function repintar() {
	if (pendente) return;
	pendente = requestAnimationFrame(() => {
		pendente = 0;
		G.nodeColor(corNo).linkColor(corLig);
		acordar();
	});
}

// ------------------------------------------------------------------ filtros
function filtrar(primeira = false) {
	const termo = m.foco?.toLowerCase();
	let nos = dados.nos.filter((n) => !m.ocultar.has(n.t));
	if (termo) {
		const base = new Set(nos.filter((n) => n.n.toLowerCase().includes(termo) || n.c?.toLowerCase().includes(termo)).map((n) => n.id));
		const com = new Set(base);
		for (const id of base) for (const v of viz.get(id) || []) com.add(v);
		nos = nos.filter((n) => com.has(n.id));
	}
	const ids = new Set(nos.map((n) => n.id));
	const links = dados.ligacoes.filter((l) => ids.has(l.s) && ids.has(l.t)).map((l) => ({ source: l.s, target: l.t, k: l.k, w: l.w }));
	visiveis = { nodes: nos, links };
	// os nomes sempre visíveis: os mais ligados, calculados uma vez por filtro (não a cada frame)
	m.hubs = [...nos].sort((a, b) => (b.d || 0) - (a.d || 0)).slice(0, 40);
	G.graphData(visiveis);
	m.enquadrar = true; // enquadra quando a simulação assentar
	void primeira;
	acordar();
	estatisticas();
	desenharChips();
}

function estatisticas() {
	const a = dados.nos.filter((n) => n.a).length;
	$('#m-estat').textContent = `${visiveis.nodes.length.toLocaleString('pt-PT')} nós · ${visiveis.links.length.toLocaleString('pt-PT')} ligações visíveis${a ? ` · ${a} aviso(s)` : ''}${m.foco ? ` · filtro «${m.foco}»` : ''}`;
}

function desenharChips() {
	const { el } = ctx;
	const conta = {};
	for (const n of dados.nos) conta[n.t] = (conta[n.t] || 0) + 1;
	const tipos = Object.keys(conta).sort((a, b) => (Object.keys(TIPOS).indexOf(a) + 99) % 99 - (Object.keys(TIPOS).indexOf(b) + 99) % 99);
	$('#m-tipos').replaceChildren(
		...tipos.map((t) =>
			el(
				'button',
				{
					type: 'button',
					'data-t': t,
					class: `chip ${m.ocultar.has(t) ? 'off' : ''}`,
					title: 'Clica para mostrar/esconder · Shift+clique para ver só este tipo',
					onclick: (e) => {
						if (e.shiftKey) m.ocultar = new Set(tipos.filter((x) => x !== t));
						else m.ocultar.has(t) ? m.ocultar.delete(t) : m.ocultar.add(t);
						filtrar();
					},
				},
				el('i', { style: { background: corTipo(t) } }),
				TIPOS[t]?.[0] || t,
				el('small', {}, conta[t]),
			),
		),
	);
	$('#m-cores').replaceChildren(
		...tipos.map((t) => {
			const hex = /^#/.test(corTipo(t)) ? corTipo(t) : '#94a3b8';
			return el('label', {}, el('input', { type: 'color', value: hex, oninput: (e) => { m.cores[t] = e.target.value; repintar(); desenharChipsCor(); } }), TIPOS[t]?.[0] || t);
		}),
	);
}
function desenharChipsCor() {
	document.querySelectorAll('#m-tipos .chip').forEach((b) => (b.querySelector('i').style.background = corTipo(b.dataset.t)));
}

// ------------------------------------------------------------------ seleção e detalhe
function focar(n, dist = 220) {
	if (!n || n.x == null) return;
	const h = Math.hypot(n.x, n.y, n.z || 0) || 1;
	const r = 1 + dist / h;
	acordar();
	G.cameraPosition(m.dim === 2 ? { x: n.x, y: n.y, z: dist * 2.2 } : { x: n.x * r, y: n.y * r, z: (n.z || 0) * r }, n, 900);
}

function clicarNo(n) {
	if (m.modo === 'escolher-destino') return tracarCaminho(m.origem, n.id);
	selecionar(n.id, true);
}

function selecionar(id, focarCam = true) {
	const n = porId.get(id);
	if (!n) return;
	if (m.ocultar.has(n.t)) {
		m.ocultar.delete(n.t);
		filtrar();
	}
	if (m.foco && !visiveis.nodes.some((x) => x.id === id)) {
		m.foco = null;
		filtrar();
	}
	m.sel = id;
	m.destaque = new Set([id, ...(viz.get(id) || [])]);
	repintar();
	if (focarCam) setTimeout(() => focar(visiveis.nodes.find((x) => x.id === id)), 50);
	detalhe(id);
}

function limparSelecao() {
	m.sel = null;
	m.hover = null;
	m.destaque = null;
	$('#m-detalhe').hidden = true;
	repintar();
}

function linkEditor(ficheiro, linha) {
	if (!ficheiro) return null;
	const tpl = ctx.editor();
	return tpl.replace('{ficheiro}', encodeURI(ficheiro.replace(/\\/g, '/'))).replace('{linha}', String(linha || 1));
}

async function detalhe(id) {
	const { el } = ctx;
	const painel = $('#m-detalhe');
	const corpo = $('#m-detalhe-corpo');
	painel.hidden = false;
	corpo.replaceChildren(el('div', { class: 'sub' }, el('span', { class: 'girar' }), ' a carregar…'));
	let d;
	try {
		d = await ctx.api('GET', 'mapaNo', undefined, { id });
	} catch (e) {
		corpo.replaceChildren(el('div', { class: 'vazio' }, e.message));
		return;
	}
	if (m.sel !== id) return;
	const item = (x, extra) =>
		el('li', { onclick: () => selecionar(x.id) }, el('i', { style: { background: corTipo(x.tipo) } }), el('span', { title: x.nome }, x.nome), el('small', {}, extra ?? (x.vezes > 1 ? `×${x.vezes}` : '')));
	const lista = (titulo, arr, fn) =>
		arr?.length
			? el('div', { class: 'det-sec' }, el('h3', {}, titulo, el('span', {}, arr.length)), el('ul', { class: 'det-lista' }, ...arr.slice(0, 150).map(fn), arr.length > 150 ? el('li', {}, el('small', {}, `+${arr.length - 150}`)) : null))
			: null;
	const href = linkEditor(d.ficheiro, d.l);
	const avisos = [];
	if (d.a) avisos.push(...d.a.map((a) => (a === 'view em falta' ? 'Esta view é chamada no código mas o ficheiro não existe — vale a pena criar ou corrigir o nome.' : a)));
	if (d.u) avisos.push(`${d.u} método(s) sem chamada detetada. Podem ser usados de forma dinâmica; confirma antes de mexer.`);
	corpo.replaceChildren(
		el(
			'div',
			{ class: 'det-cab' },
			el('h2', {}, d.n),
			el('div', { class: 'etqs' }, el('span', { class: 'etq', style: { background: rgba(corTipo(d.t), 0.22), color: corTipo(d.t) } }, TIPOS[d.t]?.[0] || d.t), d.c === 'pontes' ? el('span', { class: 'etq info', title: 'Muito ligada: une vários subsistemas' }, 'ponte entre subsistemas') : d.c && d.c !== 'isolados' && d.c !== d.n ? el('span', { class: 'etq' }, `subsistema ${d.c}`) : null, el('span', { class: 'etq' }, `${d.d || 0} ligações`)),
			d.f ? (href ? el('a', { class: 'ficheiro-link', href, title: 'Abrir no editor' }, `${d.f}${d.l ? ':' + d.l : ''}`) : el('span', { class: 'ficheiro-link' }, d.f)) : d.ficheiro ? el('a', { class: 'ficheiro-link', href: linkEditor(d.ficheiro, 1) }, d.ficheiro) : null,
		),
		el(
			'div',
			{ class: 'det-acoes' },
			d.t !== 'rota' && d.t !== 'view' ? el('button', { type: 'button', class: 'bt pequeno primario', onclick: () => impacto(d.id) }, ctx.icone('raio'), 'Impacto de mudar') : null,
			el('button', { type: 'button', class: 'bt pequeno', onclick: () => escolherDestino(d.id) }, ctx.icone('caminho'), 'Caminho até…'),
			el('button', { type: 'button', class: 'bt pequeno', onclick: () => focar(visiveis.nodes.find((x) => x.id === d.id), 140) }, ctx.icone('centrar'), 'Centrar'),
			el('button', { type: 'button', class: 'bt pequeno', onclick: () => { m.foco = d.n; $('#m-pesquisa').value = d.n; filtrar(); } }, ctx.icone('foco'), 'Só à volta'),
		),
		avisos.length ? el('div', { class: 'avisos-no' }, ctx.icone('dica'), el('span', {}, avisos.join(' '))) : null,
		lista('Usado por', d.usadoPor, (x) => item(x)),
		lista('Usa', d.usa, (x) => item(x)),
		lista('Rotas', d.rotas, (r) =>
			el('li', { title: r.handler || '' }, el('i', { style: { background: corTipo('rota') } }), el('span', {}, r.verbo ? `${r.verbo} ${r.caminho}` : r.nome), el('small', {}, r.verbo ? r.nome : r.handler?.split('::')[1] || '')),
		),
		lista('Métodos', d.metodos, (x) => {
			const h = linkEditor(d.ficheiro, x.linha);
			return el('li', { onclick: () => h && window.open(h, '_self') }, el('i', { style: { background: 'var(--texto-3)' } }), el('span', {}, `${x.nome}()`), el('small', {}, `l.${x.linha} · ${x.linhas} linhas`));
		}),
	);
}

// ------------------------------------------------------------------ impacto e caminho
async function impacto(id) {
	try {
		const r = await ctx.api('GET', 'mapaImpacto', undefined, { id, prof: 3 });
		// mostra os tipos escondidos que forem afetados
		let mudou = false;
		for (const nid of Object.keys(r.nos)) {
			const t = porId.get(nid)?.t;
			if (t && m.ocultar.has(t)) (m.ocultar.delete(t), (mudou = true));
		}
		if (m.foco) (m.foco = null), (mudou = true);
		if (mudou) filtrar();
		m.modo = 'impacto';
		m.impacto = r.nos;
		m.destaque = null;
		repintar();
		modoBarra(`Impacto de mudar ${r.alvo}: ${r.total} classe(s) afetada(s) · ${r.rotas.length} rota(s). Vermelho = direto, amarelo = mais longe.`);
		setTimeout(() => G.zoomToFit(800, 140, (n) => r.nos[n.id] !== undefined), 100);
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}

function escolherDestino(origem) {
	m.modo = 'escolher-destino';
	m.origem = origem;
	m.caminho = new Set([origem]);
	repintar();
	modoBarra(`Clica no nó de destino para ver o caminho a partir de ${porId.get(origem)?.n}.`);
}

function tracarCaminho(a, b) {
	// BFS sem direção sobre o que está visível
	const adj = new Map();
	for (const l of visiveis.links) {
		const s = idDe(l.source);
		const t = idDe(l.target);
		if (!adj.has(s)) adj.set(s, []);
		if (!adj.has(t)) adj.set(t, []);
		adj.get(s).push(t);
		adj.get(t).push(s);
	}
	const ant = new Map([[a, null]]);
	const fila = [a];
	while (fila.length && !ant.has(b)) {
		const x = fila.shift();
		for (const v of adj.get(x) || []) if (!ant.has(v)) (ant.set(v, x), fila.push(v));
	}
	if (!ant.has(b)) {
		ctx.toast(`Não há caminho entre ${porId.get(a)?.n} e ${porId.get(b)?.n} com os filtros atuais. Experimenta mostrar mais tipos.`, 'info', 7000);
		return;
	}
	const path = [];
	for (let x = b; x != null; x = ant.get(x)) path.unshift(x);
	m.modo = 'caminho';
	m.caminho = new Set(path);
	m.caminhoLig = new Set(path.slice(1).map((x, i) => path[i] + '|' + x));
	repintar();
	modoBarra(`Caminho (${path.length - 1} passo${path.length === 2 ? '' : 's'}): ${path.map((x) => porId.get(x)?.n).join(' → ')}`);
	setTimeout(() => G.zoomToFit(800, 80, (n) => m.caminho.has(n.id)), 50);
}

function modoBarra(txt) {
	$('#m-modo-txt').textContent = txt;
	$('#m-modo').hidden = false;
}

function sairModo() {
	m.modo = null;
	m.impacto = null;
	m.caminho = null;
	m.caminhoLig = null;
	$('#m-modo').hidden = true;
	if (m.sel) m.destaque = new Set([m.sel, ...(viz.get(m.sel) || [])]);
	repintar();
}

// ------------------------------------------------------------------ etiquetas (HTML por cima do canvas)
function ciclo() {
	cancelAnimationFrame(raf);
	const camada = $('#mapa-etiquetas');
	const pool = [];
	let ultimaCam = '';
	const passo = () => {
		raf = requestAnimationFrame(passo);
		if (!G || m.aDormir || $('[data-vista="mapa"]').hidden) return;
		const cam = G.camera().position;
		const tgt = G.controls().target || { x: 0, y: 0, z: 0 };
		// só recalcula quando a câmara mexe, a simulação corre ou a seleção muda
		const chaveCam = `${cam.x.toFixed(1)},${cam.y.toFixed(1)},${cam.z.toFixed(1)},${tgt.x.toFixed(1)},${tgt.y.toFixed(1)},${tgt.z.toFixed(1)}`;
		if (chaveCam === ultimaCam && !m.etiquetasSujas) return;
		ultimaCam = chaveCam;
		m.etiquetasSujas = false;
		// prioridade: selecionado > caminho/vizinhos > os mais ligados
		const extra = m.modo === 'caminho' && m.caminho ? [...m.caminho] : m.destaque ? [...m.destaque].slice(0, 40) : [];
		const alvo = [];
		const ids = new Set();
		const add = (n) => n && !ids.has(n.id) && (ids.add(n.id), alvo.push(n));
		if (m.sel) add(porId.get(m.sel));
		for (const id of extra) add(porId.get(id));
		if (m.etiquetas && !m.modo) for (const n of m.hubs || []) add(n);
		const dir = { x: tgt.x - cam.x, y: tgt.y - cam.y, z: tgt.z - cam.z };
		const ocupado = []; // retângulos já usados: os nomes não se sobrepõem
		let i = 0;
		for (const n of alvo) {
			if (!n || n.x == null) continue;
			if (dir.x * (n.x - cam.x) + dir.y * (n.y - cam.y) + dir.z * ((n.z || 0) - cam.z) <= 0) continue; // atrás da câmara
			const p = G.graph2ScreenCoords(n.x, n.y, n.z || 0);
			const w = n.n.length * 6.6 + 12;
			const r = { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - 26, y1: p.y - 8 };
			if (ocupado.some((o) => r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0)) continue;
			ocupado.push(r);
			if (ocupado.length > 45) break;
			let s = pool[i];
			if (!s) camada.append((s = pool[i] = document.createElement('span')));
			if (s.textContent !== n.n) s.textContent = n.n;
			s.className = n.id === m.sel ? 'sel' : '';
			s.style.left = `${p.x}px`;
			s.style.top = `${p.y}px`;
			s.hidden = false;
			i++;
		}
		for (; i < pool.length; i++) pool[i].hidden = true;
	};
	passo();
}

// ------------------------------------------------------------------ controlos
function montarControlos() {
	const { el } = ctx;
	const segDim = document.querySelectorAll('#m-dim button');
	const marcarDim = () => segDim.forEach((b) => b.classList.toggle('ativo', Number(b.dataset.v) === m.dim));
	segDim.forEach((b) =>
		b.addEventListener('click', () => {
			m.dim = Number(b.dataset.v);
			marcarDim();
			acordar();
			G.numDimensions(m.dim);
			m.enquadrar = true;
		}),
	);
	marcarDim();

	const agr = $('#m-agrupar');
	agr.value = m.agrupar;
	agr.onchange = () => {
		m.agrupar = agr.value;
		acordar();
		G.d3ReheatSimulation();
		repintar();
	};
	const col = $('#m-colorir');
	col.value = m.colorir;
	col.onchange = () => {
		m.colorir = col.value;
		repintar();
	};

	const liga = (id, chave, depois) => {
		const i = $(id);
		i.checked = !!m[chave];
		i.onchange = () => {
			m[chave] = i.checked;
			depois?.();
			repintar();
		};
	};
	liga('#m-etiquetas', 'etiquetas');
	liga('#m-setas', 'setas', () => G.linkDirectionalArrowLength(m.setas ? 3 : 0));
	liga('#m-avisos', 'avisos', () => {
		if (m.avisos && m.ocultar.has('view')) (m.ocultar.delete('view'), filtrar());
	});
	const tam = $('#m-tamanho');
	tam.value = m.tamanho;
	tam.oninput = () => {
		m.tamanho = Number(tam.value);
		G.nodeVal(G.nodeVal());
		acordar();
	};

	// vistas guardadas
	const sel = $('#m-vista');
	const desenharVistas = () => {
		const vistas = ctx.config().vistas || [];
		sel.replaceChildren(el('option', { value: '' }, vistas.length ? 'Vistas guardadas…' : 'Sem vistas guardadas'), ...vistas.map((v, i) => el('option', { value: String(i) }, v.nome)));
	};
	desenharVistas();
	sel.onchange = () => {
		const v = (ctx.config().vistas || [])[Number(sel.value)];
		if (!v) return;
		m.foco = v.pesquisa || null;
		$('#m-pesquisa').value = v.pesquisa || '';
		if (v.ocultar) m.ocultar = new Set(v.ocultar);
		if (v.agrupar) (m.agrupar = v.agrupar), (agr.value = v.agrupar);
		if (v.colorir) (m.colorir = v.colorir), (col.value = v.colorir);
		sairModo();
		limparSelecao();
		filtrar();
		m.enquadrar = true;
	};
	$('#m-guardar-vista').onclick = async () => {
		const nome = await ctx.pedirTexto('Nome da vista (ex.: Via Verde)', m.foco || '');
		if (!nome) return;
		const vistas = (ctx.config().vistas || []).filter((v) => v.nome !== nome);
		vistas.push({ nome, pesquisa: m.foco || '', ocultar: [...m.ocultar], agrupar: m.agrupar, colorir: m.colorir });
		try {
			await ctx.guardarMapa({ vistas });
			desenharVistas();
			ctx.toast(`Vista «${nome}» guardada.`);
		} catch (e) {
			ctx.toast(e.message, 'erro');
		}
	};
	$('#m-guardar-padrao').onclick = async () => {
		try {
			await ctx.guardarMapa({ dimensoes: m.dim, agrupar: m.agrupar, colorir: m.colorir, ocultar: [...m.ocultar], tamanho: m.tamanho, etiquetas: m.etiquetas, cores: Object.fromEntries(Object.entries(m.cores).filter(([, v]) => /^#[0-9a-f]{6}$/i.test(v))) });
			ctx.toast('O mapa abre assim da próxima vez.');
		} catch (e) {
			ctx.toast(e.message, 'erro');
		}
	};

	$('#m-fechar').onclick = limparSelecao;
	$('#m-modo-sair').onclick = sairModo;
	montarPesquisa();
}

function montarPesquisa() {
	const { el } = ctx;
	const inp = $('#m-pesquisa');
	const ul = $('#m-sugestoes');
	let ativo = 0;
	let itens = [];
	const fechar = () => (ul.hidden = true);
	const escolher = (x) => {
		fechar();
		if (x.foco !== undefined) {
			m.foco = x.foco || null;
			sairModo();
			filtrar();
			m.enquadrar = true;
			return;
		}
		inp.value = x.n;
		selecionar(x.id);
	};
	const desenhar = () => {
		ul.replaceChildren(
			...itens.map((x, i) =>
				el(
					'li',
					{ class: i === ativo ? 'ativo' : '', onmousedown: (e) => (e.preventDefault(), escolher(x)) },
					x.foco !== undefined ? el('i', { style: { background: 'var(--primaria)' } }) : el('i', { style: { background: corTipo(x.t) } }),
					x.foco !== undefined ? (x.foco ? `Mostrar só o que contém «${x.foco}»` : 'Mostrar tudo') : x.n,
					el('small', {}, x.foco !== undefined ? 'filtro' : TIPOS[x.t]?.[0] || x.t),
				),
			),
		);
		ul.hidden = !itens.length;
	};
	inp.addEventListener('input', () => {
		const q = inp.value.trim().toLowerCase();
		ativo = 0;
		if (!q) {
			itens = m.foco ? [{ foco: '' }] : [];
			return desenhar();
		}
		const r = dados.nos
			.filter((n) => n.n.toLowerCase().includes(q))
			.sort((a, b) => (b.n.toLowerCase().startsWith(q) - a.n.toLowerCase().startsWith(q)) || (b.d || 0) - (a.d || 0))
			.slice(0, 12);
		itens = [...r, { foco: inp.value.trim() }];
		desenhar();
	});
	inp.addEventListener('keydown', (e) => {
		if (ul.hidden) return;
		if (e.key === 'ArrowDown') (ativo = Math.min(itens.length - 1, ativo + 1)), desenhar(), e.preventDefault();
		else if (e.key === 'ArrowUp') (ativo = Math.max(0, ativo - 1)), desenhar(), e.preventDefault();
		else if (e.key === 'Enter' && itens[ativo]) escolher(itens[ativo]);
		else if (e.key === 'Escape') fechar();
	});
	inp.addEventListener('blur', () => setTimeout(fechar, 150));
	inp.addEventListener('focus', () => inp.dispatchEvent(new Event('input')));
}
