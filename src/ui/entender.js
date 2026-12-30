// Página "Entender": o projeto explicado a quem chega.
//   Estrutura:          camadas (Rotas → Controllers → … → Tabelas) → duplo clique → peças por área
//   Áreas do negócio:   áreas (Via Verde, Oficina…) → duplo clique → a fatia da área, camada a camada
//   Painel:             o que cada peça faz em linguagem simples, ligações explicadas, abrir o código
//   Tour:               passos pela ordem em que vale a pena conhecer o projeto
// Os textos vêm do "faststunt entender" (Ollama local); sem eles, do próprio código.
let ctx = null;
let dados = null;
let ligado = false;
let vista = 'estrutura'; // estrutura | areas
let nivel = null; // null = topo · { tipo: 'camada' | 'dominio', id }
let sel = null;
let tourI = -1;
let destaque = null; // Set de ids realçados pelo passo do tour
let porId = new Map();
let viz = new Map();
let mostrarTodos = new Set();
let ultimoFeitos = 0;
let desligarAviso = null;
let observador = null;

const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const LIMITE_GRUPO = 48;

const NOME_TIPO = { controller: 'Controller', service: 'Serviço', model: 'Model', classe: 'Classe', helper: 'Utilitário', interface: 'Interface', trait: 'Trait', enum: 'Enum', tabela: 'Tabela', view: 'Ecrã', rota: 'Rotas', migracao: 'Migração', teste: 'Teste' };
const nomeTipo = (t) => NOME_TIPO[t] || t;
const VERBO_USA = { calls: 'chama', static: 'chama', new: 'cria', extends: 'herda de', implements: 'implementa', tabela: 'lê e grava', usa: 'usa a tabela', view: 'mostra o ecrã', rota: 'entrega pedidos a' };
const VERBO_POR = { calls: 'é chamado por', static: 'é chamado por', new: 'é criado por', extends: 'é a base de', implements: 'é implementado por', tabela: 'é lida e gravada por', usa: 'é usada por', view: 'é mostrado por', rota: 'recebe pedidos de' };
const NOME_CX = { simples: 'simples', moderada: 'moderada', complexa: 'complexa' };

function s(tag, attrs = {}, ...kids) {
	const e = document.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, v);
	for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
	return e;
}

/** Procura: nome (aproximado), explicação e etiquetas. Devolve pontuação (0 = não casa). */
export function pontuar(no, q) {
	if (!q) return 1;
	const nome = no.nome.toLowerCase();
	if (nome === q) return 100;
	if (nome.startsWith(q)) return 80;
	if (nome.includes(q)) return 60;
	if ((no.etiquetas || []).some((e) => e.includes(q))) return 40;
	if ((no.resumo || '').toLowerCase().includes(q)) return 20;
	let i = 0;
	for (const c of nome) if (c === q[i]) i++;
	return i === q.length && q.length >= 3 ? 10 : 0;
}

/** Duração legível de segundos ("~45 min", "~2 h 10 min"). */
export function duracao(seg) {
	if (!Number.isFinite(seg) || seg <= 0) return '';
	if (seg < 60) return 'menos de 1 min';
	const m = Math.round(seg / 60);
	if (m < 60) return `~${m} min`;
	return `~${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

const domId = (nome) => dados.dominios.find((d) => d.nome === nome)?.id;
const camada = (id) => dados.camadas.find((c) => c.id === id);
const dominio = (id) => dados.dominios.find((d) => d.id === id);
const resumoDe = (n) => n.resumo || `${nomeTipo(n.tipo)} ${n.nome}.`;
const editorUrl = (n) => {
	if (!n.ficheiro || !dados.raiz) return null;
	const f = (dados.raiz.replace(/[\\/]+$/, '') + '/' + n.ficheiro).replace(/\\/g, '/');
	return ctx.editor().replace('{ficheiro}', encodeURI(f)).replace('{linha}', String(n.linha || 1));
};

// ------------------------------------------------------------------ carregar
async function carregar({ silencioso = false } = {}) {
	if (!dados && !silencioso) $('#en-palco').replaceChildren(ctx.el('p', { class: 'dica en-vazio' }, 'A ler o projeto…'));
	try {
		const r = await ctx.api('GET', 'entender');
		dados = r;
		porId = new Map(r.nos.map((n) => [n.id, n]));
		viz = new Map();
		const de = (id) => viz.get(id) || viz.set(id, { usa: [], por: [] }).get(id);
		for (const l of r.ligacoes) {
			de(l.s).usa.push(l);
			de(l.t).por.push(l);
		}
		for (const v of viz.values()) for (const a of [v.usa, v.por]) a.sort((x, y) => y.w - x.w);
		ultimoFeitos = r.progresso?.feitos || 0;
		if (nivel && !(nivel.tipo === 'camada' ? camada(nivel.id) : dominio(nivel.id))) nivel = null;
		if (sel && !porId.has(sel) && !camada(sel) && !dominio(sel)) sel = null;
		progresso(r.progresso, r.aCorrer);
		desenhar();
	} catch (e) {
		$('#en-palco').replaceChildren(ctx.el('div', { class: 'en-vazio' }, ctx.el('p', {}, 'Não foi possível ler o projeto.'), ctx.el('pre', { class: 'es-erro' }, e.message), ctx.el('p', { class: 'dica' }, 'Confirma que o mapa foi gerado (Início → Atualizar mapa) e tenta de novo.')));
	}
}

function progresso(p, aCorrer) {
	const caixa = $('#en-progresso');
	const bt = $('#en-gerar');
	const c = dados?.contagem || { total: 0, comIa: 0 };
	const sub = $('#en-sub');
	const correr = !!aCorrer && p?.estado === 'a correr';
	bt.disabled = correr;
	bt.classList.toggle('a-correr', correr);
	bt.lastChild.textContent = correr ? 'A escrever…' : c.comIa ? 'Atualizar explicações' : 'Escrever explicações';
	if (correr) {
		const fase = p.fase === 'classes' ? 'peças' : 'áreas e tour';
		const falta = p.segPorItem && p.total ? duracao((p.total - p.feitos) * p.segPorItem) : '';
		const pct = p.total ? Math.round((p.feitos / p.total) * 100) : 0;
		caixa.hidden = false;
		caixa.replaceChildren(
			ctx.el('div', { class: 'en-prog-txt' }, ctx.el('b', {}, `O Ollama está a escrever as explicações (${p.modelo || dados.modelo})`), ctx.el('span', {}, ` · ${fase}: ${p.feitos} de ${p.total}${falta ? ` · faltam ${falta}` : ''}${p.atual ? ` · agora: ${p.atual}` : ''}`)),
			ctx.el('div', { class: 'en-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, ctx.el('i', { style: { width: pct + '%' } })),
			ctx.el('p', { class: 'dica' }, 'Podes continuar a usar o painel: a página atualiza-se sozinha à medida que os textos chegam.'),
			ctx.el('button', { type: 'button', class: 'bt pequeno fantasma', onclick: parar }, ctx.icone('fechar'), 'Parar'),
		);
	} else if (p?.estado === 'erro') {
		caixa.hidden = false;
		caixa.replaceChildren(ctx.el('div', { class: 'en-prog-txt' }, ctx.el('b', {}, 'As explicações pararam a meio.'), ctx.el('span', {}, ` ${p.erro || ''}`)), ctx.el('p', { class: 'dica' }, 'Confirma que o Ollama está a correr (página Início → Verificar) e carrega de novo em «Atualizar explicações»: continua de onde ficou.'));
	} else if (p?.estado === 'parado' || (p?.estado === 'a correr' && !aCorrer)) {
		caixa.hidden = false;
		caixa.replaceChildren(ctx.el('div', { class: 'en-prog-txt' }, ctx.el('b', {}, 'As explicações ficaram a meio.'), ctx.el('span', {}, ` ${c.comIa} de ${c.total} peças já têm texto. «Atualizar explicações» continua de onde ficou.`)));
	} else if (!c.comIa && dados) {
		caixa.hidden = false;
		caixa.replaceChildren(
			ctx.el('div', { class: 'en-prog-txt' }, ctx.el('b', {}, 'Por agora os textos vêm do próprio código'), ctx.el('span', {}, ' (comentários dos autores e ligações).')),
			ctx.el('p', { class: 'dica' }, `Com «Escrever explicações», o Ollama local (${dados.modelo}) escreve o que faz cada uma das ${c.total} peças, cada área e cada passo do tour. Em CPU leva ${duracao(c.total * 8)}; corre em segundo plano e depois só refaz o que mudar.`),
		);
	} else caixa.hidden = true;
	if (dados) {
		const quando = p?.fim ? ` · atualizadas ${ctx.relativo(p.fim)}` : '';
		sub.textContent = `${dados.camadas.filter((x) => !x.oculta).reduce((a, x) => a + x.total, 0)} peças em ${dados.camadas.filter((x) => !x.oculta).length} camadas e ${dados.dominios.filter((d) => d.nome !== 'Outros').length} áreas do negócio. ${c.comIa ? `${c.comIa} de ${c.total} peças com explicação da IA${quando}.` : ''}`;
	}
}

async function gerar() {
	try {
		await ctx.api('POST', 'entenderGerar', {});
		ctx.toast('O Ollama começou a escrever as explicações. A página vai-se atualizando.');
		const r = await ctx.api('GET', 'entenderProgresso');
		progresso(r.progresso || { estado: 'a correr', feitos: 0, total: dados?.contagem?.total || 0, fase: 'classes' }, r.aCorrer || true);
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}

async function parar() {
	try {
		await ctx.api('POST', 'entenderParar', {});
		ctx.toast('Parado. O que já foi escrito fica guardado.');
		await carregar({ silencioso: true });
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}

async function aoProgresso() {
	if (!ligado) return;
	try {
		const r = await ctx.api('GET', 'entenderProgresso');
		const p = r.progresso;
		const acabou = !r.aCorrer || p?.estado !== 'a correr';
		// os textos novos entram aos bocados (de 20 em 20) e no fim
		if (acabou || (p?.feitos || 0) - ultimoFeitos >= 20 || p?.fase !== 'classes') {
			await carregar({ silencioso: true });
			if (acabou && p?.estado === 'ok') ctx.toast('As explicações estão prontas.');
		} else progresso(p, r.aCorrer);
	} catch {
		/* sem ligação: o app.js trata */
	}
}

// ------------------------------------------------------------------ desenhar
function desenhar() {
	if (!dados) return;
	$$seg('#en-vista', vista);
	migalhas();
	const palco = $('#en-palco');
	const tela = ctx.el('div', { class: 'en-tela' });
	const fios = s('svg', { class: 'en-fios', 'aria-hidden': 'true' });
	tela.append(fios);
	if (!nivel) tela.append(vista === 'estrutura' ? topoEstrutura() : topoAreas());
	else tela.append(nivel.tipo === 'camada' ? dentroCamada(camada(nivel.id)) : dentroDominio(dominio(nivel.id)));
	palco.replaceChildren(tela);
	marcar();
	requestAnimationFrame(fiar);
	lado();
}

function $$seg(q, v) {
	for (const b of document.querySelectorAll(`${q} button`)) b.classList.toggle('ativo', b.dataset.v === v);
}

function migalhas() {
	const m = $('#en-migalhas');
	const raiz = ctx.el('button', { type: 'button', class: 'en-mig', onclick: () => subir(true) }, vista === 'estrutura' ? 'Projeto' : 'Áreas');
	if (!nivel) return m.replaceChildren(raiz);
	const nome = nivel.tipo === 'camada' ? camada(nivel.id)?.nome : dominio(nivel.id)?.nome;
	m.replaceChildren(raiz, ctx.el('span', { class: 'en-sep' }, '›'), ctx.el('b', {}, nome), ctx.el('small', {}, ' (Esc para voltar)'));
}

function cartao(id, { classe, rotulo, titulo, texto, rodape, cx, etiquetas }) {
	return ctx.el(
		'div',
		{
			class: `en-cartao ${classe || ''}`,
			tabindex: '0',
			role: 'button',
			'data-id': id,
			'aria-label': titulo,
			onclick: () => selecionar(id),
			ondblclick: () => entrar(id),
			onkeydown: (e) => {
				if (e.key === 'Enter') entrar(id);
				else if (e.key === ' ') {
					e.preventDefault();
					selecionar(id);
				}
			},
		},
		ctx.el('div', { class: 'en-cab' }, ctx.el('span', { class: 'en-rot' }, rotulo), cx ? ctx.el('span', { class: `en-cx en-cx-${cx}` }, NOME_CX[cx]) : null),
		ctx.el('h3', {}, titulo),
		ctx.el('p', {}, texto),
		etiquetas?.length ? ctx.el('div', { class: 'en-etqs' }, etiquetas.slice(0, 4).map((e) => ctx.el('span', { class: 'en-etq' }, e))) : null,
		rodape ? ctx.el('small', {}, rodape) : null,
	);
}

function topoEstrutura() {
	const caixa = ctx.el('div', { class: 'en-camadas' });
	const linhas = new Map();
	for (const c of dados.camadas) {
		if (!linhas.has(c.linha)) linhas.set(c.linha, []);
		linhas.get(c.linha).push(c);
	}
	for (const [, cs] of [...linhas].sort((a, b) => a[0] - b[0]))
		caixa.append(
			ctx.el(
				'div',
				{ class: 'en-linha' },
				cs.map((c) =>
					cartao(c.id, {
						classe: `en-c-${c.chave} ${c.oculta ? 'en-oculta' : ''}`,
						rotulo: 'Camada',
						titulo: c.nome,
						texto: c.papel,
						cx: c.complexidade,
						rodape: c.chave === 'rotas' ? `${dados.nos.filter((n) => n.camada === 'rotas').reduce((a, n) => a + (n.rotas || 0), 0)} endereços em ${c.total} grupos` : `${c.total} ${c.chave === 'tabelas' ? 'tabelas' : 'peças'}`,
					}),
				),
			),
		);
	return caixa;
}

function topoAreas() {
	return ctx.el(
		'div',
		{ class: 'en-areas' },
		dados.dominios.map((d) => {
			const partes = [];
			const k = d.camadas || {};
			if (k.controllers) partes.push(`${k.controllers} controllers`);
			if (k.servicos) partes.push(`${k.servicos} serviços`);
			if (k.models) partes.push(`${k.models} models`);
			if (d.tabelas.length) partes.push(`${d.tabelas.length} tabelas`);
			return cartao(d.id, { classe: `en-area ${d.nome === 'Outros' || d.nome === 'Base comum' ? 'en-area-fraca' : ''}`, rotulo: 'Área', titulo: d.nome, texto: d.resumo, etiquetas: d.etiquetas, rodape: partes.join(' · ') || `${d.total} peças` });
		}),
	);
}

function miniCartao(n) {
	return ctx.el(
		'div',
		{
			class: `en-mini en-c-${n.camada}`,
			tabindex: '0',
			role: 'button',
			'data-id': n.id,
			'aria-label': n.nome,
			onclick: () => selecionar(n.id),
			onkeydown: (e) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					selecionar(n.id);
				}
			},
		},
		ctx.el('div', { class: 'en-cab' }, ctx.el('span', { class: 'en-rot' }, nomeTipo(n.tipo)), n.complexidade ? ctx.el('span', { class: `en-cx en-cx-${n.complexidade}` }, NOME_CX[n.complexidade]) : null),
		ctx.el('b', {}, n.tipo === 'rota' ? n.nome.replace(/^rotas\s+/, '') : n.nome),
		ctx.el('p', {}, resumoDe(n)),
	);
}

function grupo(chave, titulo, membros, { cor } = {}) {
	const todos = mostrarTodos.has(chave);
	const lista = todos ? membros : membros.slice(0, LIMITE_GRUPO);
	return ctx.el(
		'section',
		{ class: `en-grupo ${cor ? `en-c-${cor}` : ''}` },
		ctx.el('header', {}, ctx.el('b', {}, titulo), ctx.el('small', {}, String(membros.length))),
		ctx.el('div', { class: 'en-minis' }, lista.map(miniCartao)),
		membros.length > lista.length
			? ctx.el('button', { type: 'button', class: 'bt pequeno fantasma', onclick: () => (mostrarTodos.add(chave), desenhar()) }, `Mostrar mais ${membros.length - lista.length}`)
			: null,
	);
}

const porLigacoes = (a, b) => b.ligacoes - a.ligacoes || (a.nome < b.nome ? -1 : 1);

function dentroCamada(c) {
	const membros = dados.nos.filter((n) => n.camada === c.chave);
	const chave = (n) => (c.oculta ? n.pasta || '—' : n.dominio || 'Sem área');
	const grupos = new Map();
	for (const n of membros) {
		const k = chave(n);
		if (!grupos.has(k)) grupos.set(k, []);
		grupos.get(k).push(n);
	}
	const ordem = [...grupos].sort((a, b) => (a[0] === 'Outros') - (b[0] === 'Outros') || b[1].length - a[1].length);
	return ctx.el('div', { class: 'en-grupos' }, ordem.map(([k, ns]) => grupo(`${c.id}|${k}`, k, ns.sort(porLigacoes))));
}

function dentroDominio(d) {
	const membros = dados.nos.filter((n) => n.dominio === d.nome);
	return ctx.el(
		'div',
		{ class: 'en-grupos en-fatia' },
		dados.camadas
			.map((c) => [c, membros.filter((n) => n.camada === c.chave).sort(porLigacoes)])
			.filter(([, ns]) => ns.length)
			.map(([c, ns]) => grupo(`${d.id}|${c.id}`, c.nome, ns, { cor: c.chave })),
	);
}

/** Classes de estado nos cartões: selecionado, vizinhos, realce do tour, apagados. */
function marcar() {
	const vizinhos = new Set();
	if (sel && porId.has(sel)) for (const l of [...(viz.get(sel)?.usa || []), ...(viz.get(sel)?.por || [])]) vizinhos.add(l.s === sel ? l.t : l.s);
	if (sel && sel.startsWith('dominio:'))
		for (const l of dados.ligacoesDominios) {
			if (l.s === sel) vizinhos.add(l.t);
			if (l.t === sel) vizinhos.add(l.s);
		}
	const algum = sel || destaque;
	for (const e of document.querySelectorAll('#en-palco [data-id]')) {
		const id = e.dataset.id;
		e.classList.toggle('sel', id === sel);
		e.classList.toggle('viz', vizinhos.has(id));
		e.classList.toggle('destaque', !!destaque?.has(id));
		e.classList.toggle('longe', !!algum && id !== sel && !vizinhos.has(id) && !destaque?.has(id) && !(sel?.startsWith('camada:') && !nivel));
	}
}

/** As linhas: entre camadas (sempre), entre áreas e entre peças (só da selecionada). */
function fiar() {
	const tela = document.querySelector('#en-palco .en-tela');
	const svg = tela?.querySelector('.en-fios');
	if (!svg) return;
	svg.replaceChildren();
	svg.setAttribute('width', tela.scrollWidth);
	svg.setAttribute('height', tela.scrollHeight);
	const base = tela.getBoundingClientRect();
	const caixa = new Map();
	for (const e of tela.querySelectorAll('[data-id]')) {
		const r = e.getBoundingClientRect();
		if (r.width) caixa.set(e.dataset.id, { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
	}
	const linha = (a, b, { w = 1, rotulo = null, quente = false } = {}) => {
		const A = caixa.get(a);
		const B = caixa.get(b);
		if (!A || !B) return;
		let x1, y1, x2, y2, d;
		if (B.y > A.y + A.h - 4) {
			[x1, y1, x2, y2] = [A.x + A.w / 2, A.y + A.h, B.x + B.w / 2, B.y];
			const m = (y1 + y2) / 2;
			d = `M${x1},${y1} C${x1},${m} ${x2},${m} ${x2},${y2}`;
		} else if (A.y > B.y + B.h - 4) {
			[x1, y1, x2, y2] = [A.x + A.w / 2, A.y, B.x + B.w / 2, B.y + B.h];
			const m = (y1 + y2) / 2;
			d = `M${x1},${y1} C${x1},${m} ${x2},${m} ${x2},${y2}`;
		} else {
			const dir = B.x > A.x ? 1 : -1;
			[x1, y1, x2, y2] = [dir > 0 ? A.x + A.w : A.x, A.y + A.h / 2, dir > 0 ? B.x : B.x + B.w, B.y + B.h / 2];
			const m = (x1 + x2) / 2;
			d = `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`;
		}
		svg.append(s('path', { d, class: `en-fio ${quente ? 'quente' : ''}`, 'stroke-width': Math.min(4, 1 + Math.log2(w)).toFixed(1) }));
		if (rotulo != null) {
			const mx = (x1 + x2) / 2;
			const my = (y1 + y2) / 2;
			svg.append(s('g', { class: `en-fio-rot ${quente ? 'quente' : ''}` }, s('circle', { cx: mx, cy: my, r: 9 }), s('text', { x: mx, y: my + 3.5, 'text-anchor': 'middle' }, rotulo)));
		}
	};
	if (!nivel && vista === 'estrutura') {
		const fortes = [...dados.ligacoesCamadas].sort((a, b) => b.w - a.w).slice(0, 16);
		for (const l of fortes) linha(l.s, l.t, { w: l.w, rotulo: l.w, quente: sel === l.s || sel === l.t || !!(destaque?.has(l.s) && destaque?.has(l.t)) });
	} else if (!nivel && vista === 'areas' && sel?.startsWith('dominio:')) {
		const ls = dados.ligacoesDominios.filter((l) => l.s === sel || l.t === sel).sort((a, b) => b.w - a.w).slice(0, 8);
		for (const l of ls) linha(sel, l.s === sel ? l.t : l.s, { w: l.w, rotulo: l.w, quente: true });
	} else if (sel && porId.has(sel)) {
		const v = viz.get(sel) || { usa: [], por: [] };
		for (const l of [...v.usa, ...v.por].slice(0, 40)) linha(sel, l.s === sel ? l.t : l.s, { w: l.w, quente: true });
	}
}

// ------------------------------------------------------------------ navegar
function selecionar(id, { rolar = false } = {}) {
	sel = sel === id && !rolar ? null : id;
	marcar();
	fiar();
	lado();
	// só o palco se desloca (scrollIntoView também moveria a página e esconderia o cabeçalho)
	const e = rolar && sel && document.querySelector(`#en-palco [data-id="${CSS.escape(sel)}"]`);
	if (e) {
		const p = $('#en-palco');
		const r = e.getBoundingClientRect();
		const pr = p.getBoundingClientRect();
		p.scrollTo({ top: p.scrollTop + r.top - pr.top - (pr.height - r.height) / 2, left: p.scrollLeft + r.left - pr.left - (pr.width - r.width) / 2, behavior: 'smooth' });
	}
}

function entrar(id) {
	if (id.startsWith('camada:')) nivel = { tipo: 'camada', id };
	else if (id.startsWith('dominio:')) nivel = { tipo: 'dominio', id };
	else return selecionar(id);
	sel = null;
	destaque = null;
	desenhar();
	$('#en-palco').scrollTo({ top: 0, left: 0 });
}

function subir(tudo = false) {
	if (nivel) {
		const antes = nivel.id;
		nivel = null;
		sel = tudo ? null : antes;
		desenhar();
	} else if (sel) selecionar(sel);
}

/** Vai para qualquer coisa: camada, área ou peça (abre o nível certo e seleciona). */
function irPara(id) {
	if (id.startsWith('camada:')) {
		vista = 'estrutura';
		nivel = null;
	} else if (id.startsWith('dominio:')) {
		vista = 'areas';
		nivel = null;
	} else {
		const n = porId.get(id);
		if (!n) return;
		const d = n.dominio && domId(n.dominio);
		if (vista === 'areas' && d) nivel = { tipo: 'dominio', id: d };
		else {
			vista = 'estrutura';
			nivel = { tipo: 'camada', id: 'camada:' + n.camada };
			const k = camada(nivel.id)?.oculta ? n.pasta || '—' : n.dominio || 'Sem área';
			mostrarTodos.add(`${nivel.id}|${k}`);
		}
		if (vista === 'areas' && d) mostrarTodos.add(`${d}|camada:${n.camada}`);
	}
	sel = null;
	desenhar();
	selecionar(id, { rolar: true });
}

// ------------------------------------------------------------------ painel lateral
const h4 = (t) => ctx.el('h4', {}, t);
const fonte = (x) => ctx.el('p', { class: 'en-fonte' }, x.fonte === 'ia' ? `Explicação escrita pela IA local (${dados.modelo}). Confirma no código antes de decidir.` : 'Tirado do código (comentário do autor e ligações). Fica mais claro depois de «Escrever explicações».');
const ir = (id, texto) => ctx.el('button', { type: 'button', class: 'en-ir', onclick: () => irPara(id) }, texto);

function lado() {
	const l = $('#en-lado');
	if (tourI >= 0) return l.replaceChildren(...ladoTour());
	if (sel?.startsWith('camada:')) return l.replaceChildren(...ladoCamada(camada(sel)));
	if (sel?.startsWith('dominio:')) return l.replaceChildren(...ladoDominio(dominio(sel)));
	if (sel && porId.has(sel)) return l.replaceChildren(...ladoNo(porId.get(sel)));
	if (nivel) return l.replaceChildren(...(nivel.tipo === 'camada' ? ladoCamada(camada(nivel.id)) : ladoDominio(dominio(nivel.id))));
	l.replaceChildren(...ladoProjeto());
}

function ladoProjeto() {
	return [
		ctx.el('h3', {}, dados.projeto),
		ctx.el('p', {}, dados.resumoProjeto || 'Começa pelo tour: mostra as camadas, o caminho de um pedido e cada área do negócio, uma de cada vez.'),
		h4('Tour do projeto'),
		ctx.el('p', { class: 'dica' }, `${dados.tour.length} passos · uma visita guiada pelo código`),
		ctx.el('button', { type: 'button', class: 'bt primario en-largo', onclick: () => tour(0) }, ctx.icone('caminho'), 'Começar o tour'),
		ctx.el('ol', { class: 'en-passos' }, dados.tour.map((p, i) => ctx.el('li', {}, ctx.el('button', { type: 'button', onclick: () => tour(i) }, ctx.el('span', {}, `${i + 1}.`), p.titulo)))),
	];
}

function ladoCamada(c) {
	if (!c) return [];
	const membros = dados.nos.filter((n) => n.camada === c.chave);
	const porDom = new Map();
	for (const n of membros) if (n.dominio) porDom.set(n.dominio, (porDom.get(n.dominio) || 0) + 1);
	const maiores = [...membros].filter((n) => n.ficheiro).sort(porLigacoes).slice(0, 6);
	return [
		ctx.el('div', { class: 'en-selos' }, ctx.el('span', { class: `en-selo en-c-${c.chave}` }, 'Camada'), c.complexidade ? ctx.el('span', { class: `en-cx en-cx-${c.complexidade}` }, NOME_CX[c.complexidade]) : null),
		ctx.el('h3', {}, c.nome),
		ctx.el('p', {}, c.papel),
		ctx.el('p', { class: 'dica' }, `${c.total} ${c.chave === 'tabelas' ? 'tabelas' : 'peças'}.`),
		porDom.size ? [h4('Por área do negócio'), ctx.el('div', { class: 'en-etqs' }, [...porDom].sort((a, b) => b[1] - a[1]).map(([d, k]) => ctx.el('button', { type: 'button', class: 'en-etq en-etq-bt', onclick: () => irPara(domId(d)) }, `${d} · ${k}`)))] : null,
		maiores.length ? [h4('As mais ligadas'), ctx.el('ul', { class: 'en-lista' }, maiores.map((n) => ctx.el('li', {}, ir(n.id, n.nome), ctx.el('small', {}, ` ${n.ligacoes} ligações`))))] : null,
		nivel?.id !== c.id ? ctx.el('div', { class: 'es-lado-acoes' }, ctx.el('button', { type: 'button', class: 'bt', onclick: () => entrar(c.id) }, ctx.icone('seta'), 'Ver o que tem dentro')) : null,
	];
}

function ladoDominio(d) {
	if (!d) return [];
	const outras = dados.ligacoesDominios
		.filter((l) => l.s === d.id || l.t === d.id)
		.map((l) => ({ id: l.s === d.id ? l.t : l.s, w: l.w }))
		.reduce((m, x) => m.set(x.id, (m.get(x.id) || 0) + x.w), new Map());
	return [
		ctx.el('div', { class: 'en-selos' }, ctx.el('span', { class: 'en-selo' }, 'Área do negócio')),
		ctx.el('h3', {}, d.nome),
		ctx.el('p', {}, d.resumo),
		fonte(d),
		d.etiquetas?.length ? ctx.el('div', { class: 'en-etqs' }, d.etiquetas.map((e) => ctx.el('span', { class: 'en-etq' }, e))) : null,
		h4('Por onde começar'),
		ctx.el('ul', { class: 'en-lista' }, d.principais.map((id) => porId.get(id)).filter(Boolean).map((n) => ctx.el('li', {}, ir(n.id, n.nome), ctx.el('small', {}, ` ${nomeTipo(n.tipo).toLowerCase()}`)))),
		d.tabelas.length ? [h4(`Tabelas (${d.tabelas.length})`), ctx.el('div', { class: 'en-etqs' }, d.tabelas.slice(0, 24).map((t) => ctx.el('button', { type: 'button', class: 'en-etq en-etq-bt', onclick: () => irPara('tabela:' + t) }, t)))] : null,
		outras.size ? [h4('Liga-se a'), ctx.el('ul', { class: 'en-lista' }, [...outras].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, w]) => ctx.el('li', {}, ir(id, dominio(id)?.nome || id), ctx.el('small', {}, ` ${w} ligações`))))] : null,
		nivel?.id !== d.id ? ctx.el('div', { class: 'es-lado-acoes' }, ctx.el('button', { type: 'button', class: 'bt', onclick: () => entrar(d.id) }, ctx.icone('seta'), 'Ver a área por dentro')) : null,
	];
}

function ligacoesDe(n) {
	const v = viz.get(n.id) || { usa: [], por: [] };
	const item = (l, outro, verbo) => {
		const o = porId.get(outro);
		return o ? ctx.el('li', {}, ctx.el('span', { class: 'en-verbo' }, verbo), ' ', ir(o.id, o.tipo === 'rota' ? o.nome.replace(/^rotas\s+/, '') : o.nome), l.w > 1 ? ctx.el('small', {}, ` ×${l.w}`) : null) : null;
	};
	const out = [];
	if (v.usa.length) out.push(h4(`Usa (${v.usa.length})`), ctx.el('ul', { class: 'en-lista' }, v.usa.slice(0, 15).map((l) => item(l, l.t, VERBO_USA[l.k] || l.k))));
	if (v.por.length) out.push(h4(`É usado por (${v.por.length})`), ctx.el('ul', { class: 'en-lista' }, v.por.slice(0, 15).map((l) => item(l, l.s, VERBO_POR[l.k] || l.k))));
	if (!out.length) out.push(h4('Ligações'), ctx.el('p', { class: 'dica' }, 'Nenhuma ligação encontrada no código indexado. Pode ser usado por código antigo, por um cron ou por texto montado em tempo de execução.'));
	return out;
}

function ladoNo(n) {
	const url = editorUrl(n);
	const cam = camada('camada:' + n.camada);
	return [
		ctx.el('div', { class: 'en-selos' }, ctx.el('span', { class: `en-selo en-c-${n.camada}` }, nomeTipo(n.tipo)), n.complexidade ? ctx.el('span', { class: `en-cx en-cx-${n.complexidade}` }, NOME_CX[n.complexidade]) : null, n.dominio ? ctx.el('button', { type: 'button', class: 'en-selo en-selo-bt', onclick: () => irPara(domId(n.dominio)) }, n.dominio) : null),
		ctx.el('h3', { class: 'en-titulo' }, n.tipo === 'rota' ? n.nome.replace(/^rotas\s+/, 'Rotas ') : n.nome),
		ctx.el('p', { class: 'en-resumo' }, resumoDe(n)),
		n.resumo ? fonte(n) : null,
		n.serve ? [h4('Para que serve'), ctx.el('p', {}, n.serve)] : null,
		n.doc ? [h4('Comentário do autor'), ctx.el('p', { class: 'en-doc' }, n.doc)] : null,
		n.ficheiro ? ctx.el('div', { class: 'en-ficheiro' }, ctx.el('div', {}, ctx.el('small', {}, 'Ficheiro'), ctx.el('code', { title: n.ficheiro }, n.ficheiro.split('/').slice(-3).join('/'))), url ? ctx.el('a', { class: 'bt pequeno', href: url }, 'Abrir código') : null) : null,
		n.linhas || n.metodos ? ctx.el('p', { class: 'dica' }, [n.linhas ? `${n.linhas} linhas` : '', n.metodos ? `${n.metodos} métodos` : '', `${n.ligacoes} ligações`].filter(Boolean).join(' · ')) : null,
		n.conceito ? [h4('Conceito de programação'), ctx.el('p', { class: 'en-conceito' }, n.conceito)] : null,
		n.etiquetas?.length ? [h4('Etiquetas'), ctx.el('div', { class: 'en-etqs' }, n.etiquetas.map((e) => ctx.el('button', { type: 'button', class: 'en-etq en-etq-bt', onclick: () => procurar(e) }, e)))] : null,
		n.avisos?.length ? ctx.el('p', { class: 'en-aviso' }, n.avisos.join(' · ')) : null,
		...ligacoesDe(n),
		cam ? ctx.el('p', { class: 'dica en-camada-nota' }, `Camada ${cam.nome}: ${cam.papel}`) : null,
	];
}

// ------------------------------------------------------------------ tour
function tour(i) {
	if (!dados.tour.length) return;
	tourI = Math.max(0, Math.min(i, dados.tour.length - 1));
	const p = dados.tour[tourI];
	sel = null;
	if (p.dominio) {
		vista = 'areas';
		nivel = { tipo: 'dominio', id: p.dominio };
	} else {
		vista = 'estrutura';
		nivel = null;
	}
	destaque = new Set([...(p.foco || []), ...(p.exemplo ? [p.exemplo] : [])]);
	desenhar();
	$('#en-palco').scrollTo({ top: 0, left: 0 });
	$('#en-lado').scrollTo({ top: 0 });
}

function sairTour() {
	tourI = -1;
	destaque = null;
	desenhar();
}

function ladoTour() {
	const p = dados.tour[tourI];
	const n = dados.tour.length;
	const refs = [...(p.foco || []), ...(p.exemplo ? [p.exemplo] : [])].map((id) => ({ id, nome: porId.get(id)?.nome || camada(id)?.nome })).filter((x) => x.nome);
	return [
		ctx.el('div', { class: 'en-tour-cab' }, ctx.el('span', {}, `Tour ${tourI + 1} / ${n}`), ctx.el('button', { type: 'button', class: 'bt pequeno fantasma', onclick: sairTour }, 'Sair do tour')),
		ctx.el('div', { class: 'en-barra fina' }, ctx.el('i', { style: { width: `${((tourI + 1) / n) * 100}%` } })),
		ctx.el('h3', {}, p.titulo),
		ctx.el('p', { class: 'en-resumo' }, p.texto),
		fonte(p),
		refs.length ? [h4('Peças referidas'), ctx.el('div', { class: 'en-etqs' }, refs.map((r) => ctx.el('button', { type: 'button', class: 'en-etq en-etq-bt', onclick: () => selecionar(r.id, { rolar: true }) }, r.nome)))] : null,
		ctx.el('div', { class: 'en-pontos' }, dados.tour.map((x, i) => ctx.el('button', { type: 'button', class: i === tourI ? 'ativo' : '', 'aria-label': `Passo ${i + 1}: ${x.titulo}`, onclick: () => tour(i) }))),
		ctx.el('div', { class: 'en-tour-nav' }, ctx.el('button', { type: 'button', class: 'bt', disabled: tourI === 0, onclick: () => tour(tourI - 1) }, 'Anterior'), tourI < n - 1 ? ctx.el('button', { type: 'button', class: 'bt primario', onclick: () => tour(tourI + 1) }, 'Seguinte') : ctx.el('button', { type: 'button', class: 'bt primario', onclick: sairTour }, 'Terminar')),
	];
}

// ------------------------------------------------------------------ procurar
function procurar(texto) {
	const inp = $('#en-busca');
	if (texto !== undefined) inp.value = texto;
	const q = inp.value.trim().toLowerCase();
	const caixa = $('#en-resultados');
	if (!q || !dados) return (caixa.hidden = true);
	const achados = dados.nos
		.map((n) => [n, pontuar(n, q)])
		.filter(([n, p]) => p > 0 && n.resumo)
		.sort((a, b) => b[1] - a[1] || b[0].ligacoes - a[0].ligacoes)
		.slice(0, 12);
	caixa.hidden = false;
	if (!achados.length) return caixa.replaceChildren(ctx.el('p', { class: 'dica' }, 'Nada encontrado. Tenta outra palavra ou parte do nome.'));
	caixa.replaceChildren(
		...achados.map(([n]) =>
			ctx.el(
				'button',
				{
					type: 'button',
					class: 'en-res',
					onclick: () => {
						caixa.hidden = true;
						if (tourI >= 0) tourI = -1;
						destaque = null;
						irPara(n.id);
					},
				},
				ctx.el('span', { class: `en-selo en-c-${n.camada}` }, nomeTipo(n.tipo)),
				ctx.el('b', {}, n.nome),
				ctx.el('small', {}, resumoDe(n)),
			),
		),
	);
}

// ------------------------------------------------------------------ ciclo
function tecla(e) {
	if (e.key !== 'Escape' || !ligado) return;
	if (!$('#en-resultados').hidden) return ($('#en-resultados').hidden = true);
	if (e.target?.closest?.('input, textarea')) return;
	if (nivel) subir();
	else if (sel) selecionar(sel);
	else if (tourI >= 0) sairTour();
}

let preparado = false;
function preparar() {
	if (preparado) return;
	preparado = true;
	for (const b of document.querySelectorAll('#en-vista button'))
		b.addEventListener('click', () => {
			if (vista === b.dataset.v) return;
			vista = b.dataset.v;
			nivel = null;
			sel = null;
			if (tourI < 0) destaque = null;
			desenhar();
		});
	$('#en-gerar').addEventListener('click', gerar);
	$('#en-tour').addEventListener('click', () => tour(0));
	$('#en-busca').addEventListener('input', () => procurar());
	$('#en-busca').addEventListener('keydown', (e) => {
		if (e.key === 'Enter') $('#en-resultados .en-res')?.click();
	});
	document.addEventListener('click', (e) => {
		if (!e.target.closest?.('.en-pesquisa')) $('#en-resultados').hidden = true;
	});
}

export function abrir(c) {
	ctx = c;
	preparar();
	ligado = true;
	document.addEventListener('keydown', tecla);
	desligarAviso?.();
	desligarAviso = ctx.aoAviso((a) => {
		if (a.tipo === 'entender') aoProgresso();
		else if (['religado', 'visivel'].includes(a.tipo)) carregar({ silencioso: true });
	});
	observador?.disconnect();
	observador = new ResizeObserver(() => ligado && fiar());
	observador.observe($('#en-palco'));
	carregar();
}

export function pausar() {
	ligado = false;
	document.removeEventListener('keydown', tecla);
	desligarAviso?.();
	desligarAviso = null;
	observador?.disconnect();
	observador = null;
}
