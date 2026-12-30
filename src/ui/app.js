// Painel do faststunt. Tudo o que vem do servidor entra no DOM por textContent
// (nunca innerHTML), incluindo caminhos, nomes de classes e linhas de log.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// Rotas da API, por nome (o resto do código nunca escreve caminhos à mão)
const ROTAS = {
	ping: '/api/ping',
	estado: '/api/estado',
	runs: '/api/runs',
	config: '/api/config',
	agendar: '/api/agendar',
	acao: '/api/acao',
	hooks: '/api/hooks',
	doctor: '/api/doctor',
	log: '/api/log',
	mapa: '/api/mapa',
	mapaNo: '/api/mapa/no',
	mapaImpacto: '/api/mapa/impacto',
	git: '/api/git',
	gitCommits: '/api/git/commits',
	ferramentas: '/api/ferramentas',
	ferramentasCorrer: '/api/ferramentas/correr',
	ferramentasParar: '/api/ferramentas/parar',
	ferramentasRelatorio: '/api/ferramentas/relatorio',
	ferramentasPrevia: '/api/ferramentas/previa',
	docker: '/api/docker',
	dockerPasta: '/api/docker/pasta',
	dockerRegisto: '/api/docker/registo',
	dockerAcao: '/api/docker/acao',
	dockerComando: '/api/docker/comando',
	dockerConsola: '/api/docker/consola',
	dockerTerminal: '/api/docker/terminal',
	dockerDesktop: '/api/docker/desktop',
	dockerParar: '/api/docker/parar',
	dockerVivo: '/api/docker/vivo',
	esquema: '/api/esquema',
	esquemaPassagem: '/api/esquema/passagem',
	seguranca: '/api/seguranca',
	pontos: '/api/pontos',
	pontosEstados: '/api/pontos/estados',
	pontosDecidir: '/api/pontos/decidir',
	pontosPassagem: '/api/pontos/passagem',
	diagramaBd: '/api/diagrama/bd',
	diagramaClasses: '/api/diagrama/classes',
	diagramaPassagem: '/api/diagrama/passagem',
	diagramaRaias: '/api/diagrama/raias',
	diagramaRaiasPassagem: '/api/diagrama/raias/passagem',
	entender: '/api/entender',
	entenderProgresso: '/api/entender/progresso',
	entenderGerar: '/api/entender/gerar',
	entenderParar: '/api/entender/parar',
	eventos: '/api/eventos',
};

// ------------------------------------------------------------------ acesso
const TOKEN_KEY = 'faststunt-token';
const hashTok = new URLSearchParams(location.hash.slice(1)).get('t');
if (hashTok) {
	sessionStorage.setItem(TOKEN_KEY, hashTok);
	localStorage.setItem(TOKEN_KEY, hashTok); // o código é estável: sobrevive a fechar o separador
	history.replaceState(null, '', location.pathname); // tira o código da barra de endereço
}
const token = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '';

let estado = null; // o que o servidor devolveu
let cfg = null; // cópia editável do config "cru" (o que está no ficheiro)
let salvo = ''; // JSON do cfg guardado (para saber se há alterações)
let verificacoes = null;
let ligado = true;
let vistaAtual = 'inicio';

// ------------------------------------------------------------------ utilitários
// replaceChildren(null) escreveria «null» no ecrã: aqui os vazios (null/false) e as listas aninhadas são aceites
{
	const original = Element.prototype.replaceChildren;
	Element.prototype.replaceChildren = function (...kids) {
		return original.apply(this, kids.flat(Infinity).filter((k) => k != null && k !== false));
	};
}

export function el(tag, attrs = {}, ...kids) {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (v == null || v === false) continue;
		if (k === 'class') e.className = v;
		else if (k === 'style') Object.assign(e.style, v);
		else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
		else if (k in e && typeof v !== 'string') e[k] = v;
		else e.setAttribute(k, v === true ? '' : v);
	}
	for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
	return e;
}

/** Ícone do sprite SVG do index.html (um só traço, cor do texto). */
export function icone(nome, extra = '') {
	const ns = 'http://www.w3.org/2000/svg';
	const s = document.createElementNS(ns, 'svg');
	s.setAttribute('class', `i ${extra}`.trim());
	s.setAttribute('aria-hidden', 'true');
	const u = document.createElementNS(ns, 'use');
	u.setAttribute('href', `#i-${nome}`);
	s.append(u);
	return s;
}

export const fmtBytes = (n) => {
	if (n == null || isNaN(n)) return '—';
	const u = ['B', 'KB', 'MB', 'GB', 'TB'];
	let i = 0;
	while (n >= 1024 && i < u.length - 1) (n /= 1024), i++;
	return `${n.toLocaleString('pt-PT', { maximumFractionDigits: n < 10 && i ? 1 : 0 })} ${u[i]}`;
};
const fmtData = (d) => (d ? new Date(d).toLocaleString('pt-PT', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fmtDur = (ms) => (ms == null ? '' : ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60000)} min`);
function relativo(d) {
	if (!d) return '—';
	const t = new Date(d).getTime();
	const s = Math.round((t - Date.now()) / 1000);
	const a = Math.abs(s);
	const rtf = new Intl.RelativeTimeFormat('pt-PT', { numeric: 'auto' });
	if (a < 60) return s < 0 ? 'agora mesmo' : 'daqui a instantes';
	if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
	if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
	return rtf.format(Math.round(s / 86400), 'day');
}
/** "15/12/2026 02:00:00" (schtasks, pt) -> Date */
function dataWin(s) {
	const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/.exec(s || '');
	return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : null;
}

function toast(msg, tipo = 'ok', ms = 5000) {
	if (tipo === 'erro' && !ligado) return; // o aviso de ligação já diz tudo
	const t = el('div', { class: `toast ${tipo}`, role: tipo === 'erro' ? 'alert' : 'status' }, icone(tipo === 'erro' ? 'alerta' : tipo === 'info' ? 'info' : 'ok'), el('span', {}, msg));
	$('#toasts').append(t);
	setTimeout(() => t.remove(), tipo === 'erro' ? Math.max(ms, 10000) : ms);
}

function pedirTexto(titulo, valor = '', detalhe = '', maximo = 60) {
	const d = $('#dlgTexto');
	$('#dlgTexto-titulo').textContent = titulo;
	$('#dlgTexto-detalhe').textContent = detalhe;
	$('#dlgTexto-detalhe').hidden = !detalhe;
	const inp = $('#dlgTexto-valor');
	inp.maxLength = maximo;
	inp.value = valor;
	d.showModal();
	inp.focus();
	return new Promise((res) => {
		let feito = false;
		const fim = (v) => {
			if (feito) return;
			feito = true;
			d.close();
			res(v);
		};
		$$('#dlgTexto [data-r]').forEach((b) => (b.onclick = () => fim(b.dataset.r === 'ok' ? inp.value.trim() || null : null)));
		// com chavetas: num handler on…, devolver false cancelaria a tecla (e não se escrevia nada)
		inp.onkeydown = (e) => {
			if (e.key === 'Enter') fim(inp.value.trim() || null);
		};
		d.onclose = () => fim(null);
	});
}

// ------------------------------------------------------------------ servidor
/** api('GET', 'estado') · api('GET', 'mapaNo', undefined, { id }) · api('POST', 'acao', { acao }) */
async function api(method, rota, body, params) {
	if (!ROTAS[rota]) throw new Error(`rota desconhecida: ${rota}`);
	const url = ROTAS[rota] + (params ? '?' + new URLSearchParams(params) : '');
	let res;
	try {
		res = await fetch(url, {
			method,
			headers: { 'X-Faststunt-Token': token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
			body: body !== undefined ? JSON.stringify(body) : undefined,
		});
	} catch {
		perderLigacao();
		throw new Error('sem ligação ao servidor do faststunt');
	}
	const j = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(j.erros ? `${j.erro}: ${j.erros.join('; ')}` : j.erro || `HTTP ${res.status}`);
	return j;
}

function marcarLigado(ok) {
	$('#ponto').className = `ponto ${ok ? 'ok' : 'erro'}`;
	$('#servidor-txt').textContent = ok ? `ligado · pid ${estado?.servidor?.pid ?? ''}` : 'sem ligação';
}

function perderLigacao() {
	if (!ligado) return;
	ligado = false;
	marcarLigado(false);
	$('#ligacao').hidden = false;
	let n = 0;
	const tentar = async () => {
		n++;
		$('#ligacao-texto').textContent = `A tentar de novo… (${n}) Se não voltar, corre o comando ao lado num terminal.`;
		try {
			const r = await fetch(ROTAS.ping, { headers: { 'X-Faststunt-Token': token } });
			if (r.ok) {
				ligado = true;
				$('#ligacao').hidden = true;
				marcarLigado(true);
				toast('Ligação restabelecida.');
				carregar();
				return;
			}
		} catch {
			/* continua a tentar */
		}
		setTimeout(tentar, Math.min(3000 + n * 500, 10000));
	};
	setTimeout(tentar, 1500);
}

// ------------------------------------------------------------------ avisos do servidor
// Uma ligação aberta (GET /api/eventos, Server-Sent Events lidos com fetch para o
// código de acesso ir no cabeçalho). O servidor só diz "mudou X"; cada página vai
// buscar o que precisa. Com a página escondida mais de 1 min, a ligação fecha
// (o servidor desliga os vigias); ao voltar a ver-se, liga e recarrega.
const ouvintes = new Set();
function aoAviso(fn) {
	ouvintes.add(fn);
	return () => ouvintes.delete(fn);
}
const emitir = (a) => ouvintes.forEach((fn) => {
	try {
		fn(a);
	} catch (e) {
		console.error(e);
	}
});
function esperarAviso(tipos, ms) {
	return new Promise((r) => {
		const off = aoAviso((a) => tipos.includes(a.tipo) && (clearTimeout(t), off(), r(a)));
		const t = setTimeout(() => (off(), r(null)), ms);
	});
}
let canal = null;
let falhas = 0;
async function ligarCanal() {
	if (canal || !token) return;
	const ac = new AbortController();
	canal = ac;
	try {
		const res = await fetch(ROTAS.eventos, { headers: { 'X-Faststunt-Token': token }, signal: ac.signal });
		if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
		if (falhas) emitir({ tipo: 'religado' });
		falhas = 0;
		const leitor = res.body.pipeThrough(new TextDecoderStream()).getReader();
		let buf = '';
		for (;;) {
			const { value, done } = await leitor.read();
			if (done) break;
			buf += value;
			let i;
			while ((i = buf.indexOf('\n\n')) >= 0) {
				const bloco = buf.slice(0, i);
				buf = buf.slice(i + 2);
				for (const l of bloco.split('\n'))
					if (l.startsWith('data: '))
						try {
							emitir(JSON.parse(l.slice(6)));
						} catch {
							/* linha estragada: ignora */
						}
			}
		}
	} catch {
		/* caiu: volta a tentar abaixo */
	} finally {
		if (canal === ac) canal = null;
	}
	if (ac.signal.aborted || document.hidden) return;
	falhas++;
	setTimeout(ligarCanal, [1000, 2000, 5000][falhas - 1] ?? 10000);
}
let escondida = null;
let escondidaDesde = 0;
document.addEventListener('visibilitychange', () => {
	if (document.hidden) {
		escondidaDesde = Date.now();
		escondida = setTimeout(() => {
			canal?.abort();
			canal = null;
		}, 60000);
		return;
	}
	clearTimeout(escondida);
	const longe = Date.now() - escondidaDesde > 10000;
	if (!canal) {
		falhas = 0;
		ligarCanal();
	}
	if (longe) emitir({ tipo: 'visivel' });
});

// ------------------------------------------------------------------ config (cru + efetiva)
function obter(caminho) {
	const partes = caminho.split('.');
	let a = cfg;
	let b = estado?.efetiva;
	for (const p of partes) {
		a = a?.[p];
		b = b?.[p];
	}
	return a !== undefined ? a : structuredClone(b);
}
function definir(caminho, v) {
	const partes = caminho.split('.');
	let o = cfg;
	for (const p of partes.slice(0, -1)) {
		if (o[p] == null || typeof o[p] !== 'object') o[p] = {};
		o = o[p];
	}
	o[partes.at(-1)] = v;
	sujo();
}
/** Garante que cfg tem uma cópia editável do objeto em `caminho` (a partir do efetivo). */
function editavel(caminho) {
	const v = obter(caminho);
	const partes = caminho.split('.');
	let o = cfg;
	for (const p of partes.slice(0, -1)) {
		if (o[p] == null || typeof o[p] !== 'object') o[p] = {}; // o resto continua a vir dos valores por omissão
		o = o[p];
	}
	if (o[partes.at(-1)] === undefined) o[partes.at(-1)] = v;
	return o[partes.at(-1)];
}

function sujo() {
	$('#barra-guardar').hidden = JSON.stringify(cfg) === salvo;
	if (document.activeElement !== $('#json')) $('#json').value = JSON.stringify(cfg, null, 2);
}

async function guardar() {
	await api('PUT', 'config', cfg);
	salvo = JSON.stringify(cfg);
	sujo();
	toast('Configuração guardada.');
	await carregar();
}

// ------------------------------------------------------------------ navegação
function mostrar(nome) {
	if (nome !== vistaAtual) window.scrollTo(0, 0);
	vistaAtual = nome;
	$$('#nav button').forEach((b) => b.classList.toggle('ativo', b.dataset.vista === nome));
	$$('main .vista').forEach((s) => (s.hidden = s.dataset.vista !== nome));
	if (location.hash !== '#/' + nome) history[location.hash.startsWith('#/') ? 'pushState' : 'replaceState'](null, '', '#/' + nome);
	if (nome === 'mapa') abrirMapa();
	else if (mapaCarregado) import('./mapa.js').then((m) => m.pausar());
	if (nome === 'gitia') import('./gitia.js').then((m) => m.abrir({ api, el, icone, toast, relativo, aoAviso }));
	else if (gitiaCarregado) import('./gitia.js').then((m) => m.pausar());
	if (nome === 'gitia') gitiaCarregado = true;
	if (nome === 'ferramentas') import('./ferramentas.js').then((m) => m.abrir({ api, el, icone, toast, relativo, pedirTexto, verLog, aoAviso }));
	else if (ferCarregado) import('./ferramentas.js').then((m) => m.pausar());
	if (nome === 'ferramentas') ferCarregado = true;
	if (nome === 'docker') import('./docker.js').then((m) => m.abrir({ api, el, icone, toast, relativo, pedirTexto, verLog, obter, definir, aoAviso, fmtBytes }));
	else if (dkCarregado) import('./docker.js').then((m) => m.pausar());
	if (nome === 'docker') dkCarregado = true;
	if (nome === 'esquema') import('./esquema.js').then((m) => m.abrir({ api, el, icone, toast, relativo }));
	if (nome === 'seguranca') import('./seguranca.js').then((m) => m.abrir({ api, el, icone, toast, relativo, irPara, editor }));
	if (nome === 'pontos') import('./pontos.js').then((m) => m.abrir({ api, el, icone, toast, relativo, pedirTexto, verLog, irPara, editor }));
	if (nome === 'diagramas') import('./diagramas.js').then((m) => m.abrir({ api, el, icone, toast, pedirTexto, editor }));
	if (nome === 'entender') import('./entender.js').then((m) => m.abrir({ api, el, icone, toast, relativo, aoAviso, editor: () => estado?.efetiva?.ui?.editor || 'vscode://file/{ficheiro}:{linha}' }));
	else if (enCarregado) import('./entender.js').then((m) => m.pausar());
	if (nome === 'entender') enCarregado = true;
}
const editor = () => estado?.efetiva?.ui?.editor || 'vscode://file/{ficheiro}:{linha}';
/** Abre outra página já no sítio certo: { pagina, aba, schema, foco }. */
async function irPara(a) {
	if (a.pagina === 'diagramas') (await import('./diagramas.js')).destino(a);
	if (a.pagina === 'esquema') (await import('./esquema.js')).destino(a.foco);
	if (a.pagina === 'pontos') (await import('./pontos.js')).destino(a.risco);
	if (a.pagina === 'seguranca') (await import('./seguranca.js')).destino(a.foco);
	mostrar(a.pagina);
}
/** O número no menu: só lê o que está guardado. */
const numeroPontos = () => Promise.all([import('./pontos.js'), import('./seguranca.js'), api('GET', 'pontosEstados')]).then(([m, s, r]) => (m.menu(r.conta), s.menu(r.conta)), () => {});
let enCarregado = false;
let dkCarregado = false;
let gitiaCarregado = false;
let ferCarregado = false;

let mapaCarregado = false;
async function abrirMapa() {
	const m = await import('./mapa.js');
	mapaCarregado = true;
	m.abrir({
		api,
		el,
		icone,
		toast,
		pedirTexto,
		config: () => estado?.efetiva?.ui?.mapa || {},
		editor: () => estado?.efetiva?.ui?.editor || 'vscode://file/{ficheiro}:{linha}',
		guardarMapa: async (parcial) => {
			const m0 = editavel('ui.mapa');
			Object.assign(m0, parcial);
			await api('PUT', 'config', cfg);
			salvo = JSON.stringify(cfg);
			sujo();
			estado.efetiva.ui.mapa = { ...estado.efetiva.ui.mapa, ...parcial };
		},
	});
}

// ------------------------------------------------------------------ INÍCIO
const SELO = { ok: 'ok', 'sem-alteracoes': 'ok', simulado: 'info', ocupado: 'aviso', aviso: 'aviso', erro: 'erro' };
const NOME_ESTADO = { ok: 'correu bem', 'sem-alteracoes': 'nada mudou', simulado: 'simulado', ocupado: 'já estava a correr', aviso: 'com pontos a ver', erro: 'falhou' };
const NOME_TIPO = (t, r) =>
	({ 'backup-rapido': 'Backup rápido', 'backup-completo': 'Backup completo', indexar: 'Indexação RAG', entender: 'Explicações (Entender)' })[t] ||
	(t.startsWith('hook-') ? `Hook ${t.slice(5)}` : t.startsWith('ferramenta-') ? r?.nome || t.slice(11) : t.startsWith('docker-') ? `Docker · ${r?.nome || t.slice(7)}` : t);

function proximosAgendados() {
	const lista = [];
	for (const t of estado.tarefas || []) if (t.instalada && /^backup/.test(t.chave)) lista.push({ nome: t.titulo, quando: dataWin(t.proxima) });
	for (const t of estado.externas || []) if (/backup/i.test(t.tarefa + t.acao)) lista.push({ nome: t.tarefa, quando: dataWin(t.proxima) });
	return lista.filter((x) => x.quando).sort((a, b) => a.quando - b.quando);
}

function renderInicio() {
	const h = new Date().getHours();
	$('#saudacao').textContent = h < 6 ? 'Boa noite' : h < 13 ? 'Bom dia' : h < 20 ? 'Boa tarde' : 'Boa noite';

	const ub = estado.backup?.ultimoOk;
	const runUb = ub && estado.runs.find((r) => r.nome === ub.nome);
	$('#k-backup').textContent = ub ? relativo(ub.quando) : 'ainda nenhum';
	$('#k-backup-sub').textContent = ub ? `${ub.modo === 'completo' ? 'completo' : 'rápido'}${runUb?.tamanho ? ' · ' + fmtBytes(runUb.tamanho) : ''} · ${fmtData(ub.quando)}` : 'experimenta um backup rápido';

	const prox = proximosAgendados()[0];
	$('#k-proximo').textContent = prox ? relativo(prox.quando) : 'não agendado';
	$('#k-proximo-sub').textContent = prox ? `${prox.nome} · ${fmtData(prox.quando)}` : 'liga o agendamento para correr sozinho';

	const g = estado.grafo;
	$('#k-mapa').textContent = g ? `${g.classes.toLocaleString('pt-PT')} classes · ${g.rotas} rotas` : 'por gerar';
	$('#k-mapa-sub').textContent = g ? `atualizado ${relativo(g.atualizado)}` : 'carrega em "Atualizar mapa"';

	const d = (estado.destinos || []).find((x) => x.acessivel);
	if (d && d.total) {
		const usado = 1 - d.livre / d.total;
		$('#k-espaco').textContent = `${fmtBytes(d.livre)} livres`;
		$('#k-espaco-barra').style.width = `${Math.round(usado * 100)}%`;
		$('#k-espaco-barra').classList.toggle('alto', usado > 0.85);
		$('#k-espaco-sub').textContent = `${d.caminho} · backups: ${fmtBytes(d.ocupado)}`;
	} else {
		$('#k-espaco').textContent = estado.destinos?.length ? 'destino indisponível' : 'sem destino';
		$('#k-espaco-sub').textContent = estado.destinos?.length ? 'o Drive/disco está ligado?' : 'acrescenta um em Backups';
	}

	const runs = estado.runs.slice(0, 8);
	$('#atividade').replaceChildren(
		...(runs.length
			? runs.map((r) =>
					el(
						'li',
						{},
						el('span', { class: `bola ${SELO[r.estado] || ''}` }),
						el('div', {}, el('b', {}, NOME_TIPO(r.tipo, r)), ' ', el('small', {}, `· ${NOME_ESTADO[r.estado] || r.estado}${r.tamanho ? ' · ' + fmtBytes(r.tamanho) : ''}${r.duracaoMs ? ' · ' + fmtDur(r.duracaoMs) : ''}`)),
						el('small', { title: fmtData(r.inicio) }, relativo(r.inicio)),
					),
				)
			: [el('li', { class: 'vazio' }, 'Ainda sem atividade. Um backup rápido é um bom começo!')]),
	);
	renderSaude();
}

const ACAO_DA_VERIF = { 'Hooks do git': ['Instalar hooks', () => hooks('instalar')], 'Mapa do código': ['Atualizar mapa', () => executar('grafo')] };

function renderSaude() {
	if (!verificacoes) return;
	const ord = (c) => (c.ok ? 2 : c.aviso ? 1 : 0);
	const lista = [...verificacoes].sort((a, b) => ord(a) - ord(b));
	const ok = lista.filter((c) => c.ok).length;
	const maus = lista.length - ok;
	const grave = lista.some((c) => !c.ok && !c.aviso);
	const est = $('#saude-estado');
	est.className = `etq ${maus ? (grave ? 'erro' : 'aviso') : 'ok'}`;
	est.replaceChildren(icone(maus ? 'alerta' : 'ok'), maus ? `${maus} por afinar` : `${ok} de ${lista.length} em ordem`);
	$('#resumo-saude').textContent = maus ? `Quase lá: ${maus === 1 ? 'há 1 coisa' : `há ${maus} coisas`} a afinar. As sugestões estão abaixo.` : 'Está tudo a funcionar. Bom trabalho!';
	$('#saude').replaceChildren(
		...lista.map((c) => {
			const cls = c.ok ? 'compacto' : c.aviso ? 'aviso' : 'erro';
			const acao = !c.ok && ACAO_DA_VERIF[c.nome];
			return el(
				'div',
				{ class: `verif ${cls}`, title: c.ok ? c.detalhe : null },
				el('span', { class: 'est' }, icone(c.ok ? 'ok' : 'alerta')),
				el('div', {}, el('b', {}, c.nome), el('small', {}, c.detalhe), c.dica ? el('div', { class: 'como' }, icone('dica'), el('span', {}, c.dica)) : null, acao ? el('button', { type: 'button', class: 'bt pequeno primario', onclick: acao[1] }, acao[0]) : null),
			);
		}),
	);
}

async function verificar(btn) {
	btn?.classList.add('a-correr');
	try {
		verificacoes = (await api('POST', 'doctor', {})).verificacoes;
		renderSaude();
	} catch (e) {
		toast(e.message, 'erro');
	} finally {
		btn?.classList.remove('a-correr');
	}
}

// ------------------------------------------------------------------ BACKUPS
function zipsDoDestino() {
	const d = (estado.destinos || []).find((x) => x.acessivel && x.zips?.length);
	return d ? d.zips : [];
}

function renderGrafico() {
	const zips = zipsDoDestino().slice(-40);
	const g = $('#grafico');
	if (!zips.length) {
		g.replaceChildren(el('div', { class: 'vazio', style: { width: '100%' } }, 'Os backups aparecem aqui assim que houver o primeiro num destino.'));
		$('#grafico-legenda').textContent = '';
		return;
	}
	const max = Math.max(...zips.map((z) => z.tamanho));
	const ord = zips.map((z) => z.tamanho).sort((a, b) => a - b);
	const mediana = ord[Math.floor(ord.length / 2)];
	g.replaceChildren(
		...zips.map((z) =>
			el('div', {
				class: `b ${z.tamanho > mediana * 3 ? 'dump' : ''}`,
				style: { height: `${Math.max(3, (z.tamanho / max) * 100)}%` },
				title: `${z.nome}\n${fmtBytes(z.tamanho)} · ${fmtData(z.data)}`,
			}),
		),
	);
	const total = zips.reduce((s, z) => s + z.tamanho, 0);
	const comDump = zips.some((z) => z.tamanho > mediana * 3);
	$('#grafico-legenda').textContent = `${zips.length} backups · ${fmtBytes(total)}${comDump ? ' · as barras mais altas incluem o dump da BD' : ''}`;
}

function estimativa() {
	const zips = zipsDoDestino();
	const rec = zips.filter((z) => Date.now() - new Date(z.data) < 14 * 86400000);
	const base = rec.length ? rec : zips.slice(-10);
	if (!base.length) return null;
	// o tamanho que conta daqui para a frente é o dos mais recentes (ex.: desde que o dump entrou)
	const ult = base.slice(-3);
	const media = ult.reduce((s, z) => s + z.tamanho, 0) / ult.length;
	const dias = rec.length ? Math.max(1, (Date.now() - new Date(rec[0].data)) / 86400000) : 14;
	const porDia = Math.max(1, rec.length / dias);
	return { media, porDia, mes: media * porDia * 30 };
}

function renderRetencao() {
	const manter = obter('backup.manter') ?? 0;
	$('#b-manter-r').value = manter;
	$('#b-manter-txt').textContent = manter ? `Guardar os últimos ${manter}` : 'Guardar todos';
	const e = estimativa();
	$('#b-manter-est').textContent = e ? (manter ? `≈ ${fmtBytes(e.media * manter)} em cada destino` : `cresce ≈ ${fmtBytes(e.mes)} por mês`) : '';
	const dica = $('#b-manter-dica');
	dica.replaceChildren();
	if (e && !manter && e.mes > 1024 ** 3) {
		const sug = 30;
		dica.append(
			`Sugestão: guardar os últimos ${sug} dá cerca de ${Math.round(sug / e.porDia)} dias de histórico e ocupa ≈ ${fmtBytes(e.media * sug)}. `,
			el('button', { type: 'button', class: 'bt pequeno', onclick: () => { definir('backup.manter', sug); renderRetencao(); } }, `Usar ${sug}`),
		);
	} else if (manter) dica.textContent = 'Os mais antigos saem sozinhos depois de cada backup com sucesso.';
}

const OPCOES = [
	{ chave: 'saltarSemAlteracoes', campo: 'backup.saltarSemAlteracoes', titulo: 'Não repetir quando nada mudou', desc: 'O zip só é criado se algum ficheiro mudou desde o último backup.' },
	{ chave: 'gitEspelho', campo: 'backup.gitEspelho.ativo', titulo: 'Espelho git', desc: (o) => `Guarda cada versão de ${o.backup.gitEspelho.origem || '(origem)'} num repositório à parte.`, modo: true },
	{ chave: 'preflight', campo: 'backup.preflight.ativo', titulo: 'Pré-flight', desc: (o) => `Corre antes do backup: ${o.backup.preflight.comando || '(sem comando)'}`, modo: true },
	{ chave: 'sync', campo: 'backup.sync.ativo', titulo: 'Sincronizar outras máquinas', desc: (o) => `Script: ${o.backup.sync.script || '(sem script)'}`, modo: true },
	{ chave: 'dumpBd', campo: 'backup.dumpBd.ativo', titulo: 'Base de dados (dump a quente)', desc: 'Sem parar nada. A senha é lida dentro do container — nunca passa por aqui.', modo: true, extra: 'container' },
	{ chave: 'pararDocker', campo: 'backup.pararDocker', titulo: 'Parar o Docker durante o backup', desc: 'Normalmente desnecessário: nada do que se copia depende dele.' },
];

function renderOpcoes() {
	const ef = estado.efetiva;
	$('#opcoes-backup').replaceChildren(
		...OPCOES.map((o) => {
			const ativo = !!obter(o.campo);
			const modos = o.modo
				? el(
						'div',
						{ class: 'modos' },
						...['rapido', 'completo'].map((m) => {
							const on = !!obter(`backup.modos.${m}.${o.chave}`);
							return el('button', { type: 'button', class: `etq ${on ? 'info' : ''}`, title: 'Clica para ligar/desligar neste modo', onclick: () => { editavel(`backup.modos.${m}`); definir(`backup.modos.${m}.${o.chave}`, !on); renderOpcoes(); } }, icone(m === 'rapido' ? 'raio' : 'backup'), `${m === 'rapido' ? 'rápido' : 'completo'}${on ? '' : ' · não'}`);
						}),
					)
				: null;
			const extra =
				o.extra === 'container'
					? el('input', { type: 'text', value: obter('backup.dumpBd.container') || '', placeholder: 'nome do container (docker ps)', oninput: (e) => { editavel('backup.dumpBd'); definir('backup.dumpBd.container', e.target.value.trim()); } })
					: null;
			const pai = o.campo.split('.').slice(0, -1).join('.');
			return el(
				'div',
				{ class: 'opcao' },
				el('label', { class: 'interruptor' }, el('input', { type: 'checkbox', checked: ativo, onchange: (e) => { if (pai !== 'backup') editavel(pai); definir(o.campo, e.target.checked); } }), el('span')),
				el('div', {}, el('b', {}, o.titulo), el('small', {}, typeof o.desc === 'function' ? o.desc(ef) : o.desc), modos, extra),
			);
		}),
	);
}

function renderDestinos() {
	const dests = obter('backup.destinos') || [];
	const info = new Map((estado.destinos || []).map((d) => [d.caminho, d]));
	$('#destinos').replaceChildren(
		...(dests.length
			? dests.map((d, i) => {
					const x = info.get(d);
					const usado = x?.total ? 1 - x.livre / x.total : 0;
					return el(
						'div',
						{ class: 'destino' },
						el(
							'div',
							{ class: 'topo' },
							el('b', {}, d),
							el('span', {}, x ? el('span', { class: `etq ${x.acessivel ? 'ok' : 'aviso'}` }, x.acessivel ? 'acessível' : x.erro || 'indisponível') : el('span', { class: 'etq' }, 'por guardar'), ' ', el('button', { type: 'button', class: 'bt pequeno fantasma', title: 'Remover destino', 'aria-label': 'Remover destino', onclick: () => { editavel('backup.destinos').splice(i, 1); sujo(); renderDestinos(); } }, icone('fechar'))),
						),
						x?.acessivel ? el('div', { class: 'barra' }, el('i', { class: usado > 0.85 ? 'alto' : '', style: { width: `${Math.round(usado * 100)}%` } })) : null,
						x?.acessivel ? el('small', {}, `${fmtBytes(x.livre)} livres de ${fmtBytes(x.total)} · ${x.nZips} backups ocupam ${fmtBytes(x.ocupado)}`) : null,
					);
				})
			: [el('div', { class: 'vazio' }, 'Sem destinos: o zip fica só neste PC. Acrescenta um disco externo ou o Google Drive.')]),
	);
}

function renderItens() {
	const itens = obter('backup.itens') || [];
	const mudar = (i, k, v) => {
		editavel('backup.itens')[i][k] = v;
		sujo();
	};
	$('#itens').replaceChildren(
		...(itens.length
			? itens.map((it, i) =>
					el(
						'div',
						{ class: 'item' },
						el('input', { type: 'text', value: it.origem || '', placeholder: 'origem (pasta, ficheiro ou *.ini)', oninput: (e) => mudar(i, 'origem', e.target.value) }),
						el('span', { class: 'seta' }, icone('seta')),
						el('input', { type: 'text', value: it.destino || '', placeholder: '(raiz do zip)', oninput: (e) => mudar(i, 'destino', e.target.value || undefined) }),
						el('input', { type: 'text', value: (it.excluir || []).join(', '), placeholder: 'excluir: node_modules, …', oninput: (e) => mudar(i, 'excluir', e.target.value.split(',').map((s) => s.trim()).filter(Boolean)) }),
						el('label', { title: 'Não avisa se a origem não existir' }, el('input', { type: 'checkbox', checked: !!it.opcional, onchange: (e) => mudar(i, 'opcional', e.target.checked || undefined) }), 'opcional'),
						el('button', { type: 'button', class: 'lixo', title: 'Remover', 'aria-label': 'Remover item', onclick: () => { editavel('backup.itens').splice(i, 1); sujo(); renderItens(); } }, icone('lixo')),
					),
				)
			: [el('div', { class: 'vazio' }, 'Ainda nada escolhido. Acrescenta pastas ou ficheiros com «Item».')]),
	);
}

function renderBackups() {
	renderGrafico();
	renderDestinos();
	renderRetencao();
	renderOpcoes();
	renderItens();
}

// ------------------------------------------------------------------ AGENDA
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const CORES_TAREFA = { backupRapido: '#22d3ee', backupCompleto: '#6d7cff', indexar: '#a855f7' };

function horasDoDia(ag) {
	if (!ag?.ativo) return [];
	const [h, m] = (ag.hora || '00:00').split(':').map(Number);
	if (ag.tipo !== 'horas') return [h * 60 + m];
	const out = [];
	for (let t = h * 60 + m; t < 24 * 60; t += (ag.intervaloHoras || 4) * 60) out.push(t);
	return out;
}

function proximaExecucao(ag, agora = new Date()) {
	if (!ag?.ativo) return null;
	for (let d = 0; d < 8; d++) {
		const dia = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + d);
		if (ag.tipo === 'semanal' && !(ag.dias || []).includes(DIAS[dia.getDay()])) continue;
		for (const min of horasDoDia(ag)) {
			const t = new Date(dia.getTime() + min * 60000);
			if (t > agora) return t;
		}
	}
	return null;
}

function renderDia() {
	const pos = (min) => `${(min / 1440) * 100}%`;
	const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
	const kids = [el('div', { class: 'eixo' })];
	for (let h = 0; h <= 24; h += 3) kids.push(el('span', { class: 'hora', style: { left: pos(h * 60) } }, `${String(h).padStart(2, '0')}h`));
	const ag = obter('agendamento') || {};
	for (const t of estado.tarefas || []) {
		for (const min of horasDoDia(ag[t.chave])) {
			kids.push(el('div', { class: 'marca-t', style: { left: pos(min) }, title: `${t.titulo} · ${hhmm(min)}` }, el('span', {}, t.titulo.replace('Backup ', '')), el('i', { style: { background: CORES_TAREFA[t.chave] } })));
		}
	}
	for (const x of estado.externas || []) {
		const d = dataWin(x.proxima);
		if (!d) continue;
		const min = d.getHours() * 60 + d.getMinutes();
		kids.push(el('div', { class: 'marca-t', style: { left: pos(min) }, title: `${x.tarefa} (tarefa do Windows) · ${hhmm(min)}` }, el('span', {}, x.tarefa), el('i', { style: { background: 'var(--aviso)' } })));
	}
	const n = new Date();
	kids.push(el('div', { class: 'agora', style: { left: pos(n.getHours() * 60 + n.getMinutes()) } }));
	// nomes de marcas próximas em alturas diferentes (não se sobrepõem)
	const marcas = kids.filter((k) => k.classList?.contains('marca-t')).sort((a, b) => parseFloat(a.style.left) - parseFloat(b.style.left));
	const ultimaPorLinha = [];
	for (const mk of marcas) {
		const x = parseFloat(mk.style.left);
		let linha = ultimaPorLinha.findIndex((u) => x - u > 9);
		if (linha === -1) linha = Math.min(ultimaPorLinha.length, 2);
		ultimaPorLinha[linha] = x;
		mk.querySelector('span').style.top = `${-linha * 15}px`;
	}
	$('#dia').replaceChildren(...kids);
}

function renderTarefas() {
	$('#tarefas').replaceChildren(
		...(estado.tarefas || []).map((t) => {
			const a = obter(`agendamento.${t.chave}`) || {};
			const set = (k, v) => {
				editavel(`agendamento.${t.chave}`)[k] = v;
				sujo();
				renderTarefas();
				renderDia();
			};
			const prox = proximaExecucao(a);
			const winTxt = t.instalada ? `no Windows: ${t.estadoWindows || 'ativa'}` : a.ativo ? 'falta aplicar no Windows' : '';
			return el(
				'section',
				{ class: `cartao tarefa ${a.ativo ? '' : 'desligada'}` },
				el('div', { class: 'linha-cab' }, el('label', { class: 'interruptor' }, el('input', { type: 'checkbox', checked: !!a.ativo, onchange: (e) => set('ativo', e.target.checked) }), el('span'), el('b', {}, t.titulo)), winTxt ? el('span', { class: `etq ${t.instalada ? 'ok' : 'aviso'}` }, winTxt) : null),
				el(
					'div',
					{ class: 'campos' },
					el('label', {}, 'Frequência', el('select', { onchange: (e) => set('tipo', e.target.value) }, ...[['horas', 'A cada X horas'], ['diario', 'Todos os dias'], ['semanal', 'Em certos dias']].map(([v, n]) => el('option', { value: v, selected: a.tipo === v }, n)))),
					el('label', {}, a.tipo === 'horas' ? 'A partir das' : 'Às', el('input', { type: 'time', value: a.hora || '09:00', onchange: (e) => set('hora', e.target.value) })),
					a.tipo === 'horas' ? el('label', {}, 'Intervalo (horas)', el('input', { type: 'number', min: '1', max: '23', value: a.intervaloHoras ?? 4, onchange: (e) => set('intervaloHoras', Math.min(23, Math.max(1, parseInt(e.target.value, 10) || 4))) })) : null,
				),
				a.tipo === 'semanal'
					? el('div', { class: 'dias-sem' }, ...['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'].map((d) => el('button', { type: 'button', class: (a.dias || []).includes(d) ? 'ativo' : '', onclick: () => set('dias', (a.dias || []).includes(d) ? a.dias.filter((x) => x !== d) : [...(a.dias || []), d]) }, d)))
					: null,
				el('div', { class: 'proxima' }, a.ativo ? (prox ? ['Próxima execução: ', el('b', {}, fmtData(prox)), ` (${relativo(prox)})`] : 'Escolhe pelo menos um dia.') : 'Desligada — liga para correr sozinho.'),
			);
		}),
	);
	const ext = estado.externas || [];
	$('#externas-cartao').hidden = !ext.length;
	$('#externas').replaceChildren(
		...ext.map((x) => {
			const ok = x.resultado === '0';
			return el(
				'div',
				{ class: 'externa' },
				el('b', {}, x.tarefa),
				el('span', { class: `etq ${ok ? 'ok' : 'aviso'}` }, ok ? 'a última correu bem' : `a última terminou com código ${x.resultado}`),
				el('small', {}, `Próxima: ${x.proxima || '—'} · última: ${x.ultima || '—'}`),
				el('small', {}, x.acao),
			);
		}),
		ext.some((x) => /backup/i.test(x.acao)) && obter('agendamento.backupCompleto')?.ativo ? el('p', { class: 'dica' }, 'Dica: o «Backup completo» daqui e uma destas tarefas fazem o mesmo trabalho. Fica só com uma para não guardar o dobro.') : null,
	);
}

// ------------------------------------------------------------------ CÓDIGO
function renderCodigo() {
	const g = estado.grafo;
	const k = (rot, v, sub) => el('article', { class: 'kpi' }, el('span', { class: 'rot' }, rot), el('strong', {}, v), el('small', {}, sub || ''));
	$('#codigo-kpis').replaceChildren(
		k('Ficheiros', g ? g.ficheiros.toLocaleString('pt-PT') : '—', g ? `atualizado ${relativo(g.atualizado)}` : 'por gerar'),
		k('Classes', g ? g.classes.toLocaleString('pt-PT') : '—', g ? `${g.metodos.toLocaleString('pt-PT')} métodos` : ''),
		k('Rotas', g ? g.rotas.toLocaleString('pt-PT') : '—', 'do adaptador'),
		k('Ligações', g ? g.arestas.toLocaleString('pt-PT') : '—', 'chamadas, tabelas, views'),
	);
	const rag = $('#rag-ativo');
	rag.checked = !!obter('rag.ativo');
	rag.onchange = (e) => { editavel('rag'); definir('rag.ativo', e.target.checked); };
	const fundo = $('#rag-fundo');
	fundo.checked = !!obter('hooks.ragEmSegundoPlano');
	fundo.onchange = (e) => { editavel('hooks'); definir('hooks.ragEmSegundoPlano', e.target.checked); };
	$('#colecoes').replaceChildren(...Object.entries(estado.efetiva.rag.colecoes || {}).map(([n, alvos]) => el('li', {}, el('b', {}, n), el('small', {}, alvos.join(', ')))));
	$('#hooks').replaceChildren(...(estado.hooks || []).map((h) => el('li', {}, h.hook, el('span', { class: `etq ${h.estado === 'instalado' ? 'ok' : 'aviso'}` }, h.estado))));
}

async function hooks(acao) {
	try {
		const r = await api('POST', 'hooks', { acao });
		toast(r.linhas.at(-1) || 'feito');
		await carregar();
		verificar();
	} catch (e) {
		toast(e.message, 'erro');
	}
}

// ------------------------------------------------------------------ HISTÓRICO
let filtroHist = '';
function renderHistorico() {
	const runs = estado.runs.filter((r) => !filtroHist || r.tipo.startsWith(filtroHist));
	$('#runs').replaceChildren(
		...(runs.length
			? runs.map((r) => {
					const det = r.erro || (r.nome ? `${r.nome}${r.enviados?.length ? ` → ${r.enviados.length} destino(s)` : ''}` : r.chunks != null ? `${r.indexados} ficheiro(s), ${r.chunks} chunks` : r.reanalisados != null ? `${r.reanalisados} ficheiro(s) no mapa` : '');
					return el(
						'tr',
						{},
						el('td', { title: fmtData(r.inicio) }, relativo(r.inicio)),
						el('td', {}, NOME_TIPO(r.tipo, r)),
						el('td', {}, el('span', { class: `etq ${SELO[r.estado] || ''}` }, NOME_ESTADO[r.estado] || r.estado), r.avisos?.length ? [' ', el('span', { class: 'etq aviso', title: r.avisos.join('\n') }, `${r.avisos.length} aviso(s)`)] : null),
						el('td', {}, fmtDur(r.duracaoMs)),
						el('td', {}, r.tamanho ? `${fmtBytes(r.tamanho)} · ` : '', det),
						el('td', {}, el('button', { type: 'button', class: 'bt pequeno fantasma', onclick: () => verLog(r) }, 'ver log')),
					);
				})
			: [el('tr', {}, el('td', { colSpan: 6 }, el('div', { class: 'vazio' }, 'Ainda sem execuções deste tipo.')))]),
	);
}

/** Mostra o log de uma execução; com `vivo`, vai atualizando enquanto o diálogo está aberto. */
let logAberto = null; // id do log no diálogo (um log vivo antigo não se sobrepõe a outro)
async function verLog(r, vivo = false, repetir = false) {
	if (!repetir) logAberto = r.id;
	else if (logAberto !== r.id) return;
	try {
		const { linhas } = await api('GET', 'log', undefined, { id: r.id });
		$('#logTitulo').textContent = `${NOME_TIPO(r.tipo, r)} · ${fmtData(r.inicio)}${vivo ? ' · a correr' : ''}`;
		const pre = $('#logTexto');
		const noFim = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30;
		pre.textContent = linhas.join('\n');
		if (!$('#dlgLog').open) $('#dlgLog').showModal();
		if (vivo && noFim) pre.scrollTop = pre.scrollHeight;
		if (vivo) {
			const fim = linhas.some((l) => l.startsWith('— terminou com o código'));
			if (fim) $('#logTitulo').textContent = `${NOME_TIPO(r.tipo, r)} · ${fmtData(r.inicio)}`;
			else setTimeout(() => $('#dlgLog').open && verLog(r, true, true), 1500);
		}
	} catch (e) {
		toast(e.message, 'erro');
	}
}

// ------------------------------------------------------------------ ações em segundo plano
const TIPO_RUN = { 'backup-rapido': 'backup-rapido', 'backup-completo': 'backup-completo', 'backup-simular': 'backup-completo', indexar: 'indexar' };
const NOME_ACAO = { 'backup-rapido': 'Backup rápido', 'backup-completo': 'Backup completo', 'backup-simular': 'Simulação do backup', indexar: 'Indexação do RAG', grafo: 'Atualização do mapa', relatorio: 'Relatório do código' };
const aCorrer = new Set();

async function executar(acao) {
	if (aCorrer.has(acao)) return toast(`${NOME_ACAO[acao]} já está a correr.`, 'info');
	const marcar = (on) => $$(`[data-acao="${acao}"]`).forEach((b) => { b.classList.toggle('a-correr', on); b.disabled = on; });
	try {
		aCorrer.add(acao);
		marcar(true);
		const { desde } = await api('POST', 'acao', { acao });
		toast(`${NOME_ACAO[acao]} a correr em segundo plano…`, 'info', 3000);
		const tipo = TIPO_RUN[acao];
		if (!tipo) {
			await new Promise((r) => setTimeout(r, 3000));
			toast(`${NOME_ACAO[acao]}: feito.`);
			await carregar();
			return;
		}
		const t0 = new Date(desde).getTime() - 3000;
		for (let i = 0; i < 480; i++) {
			// o servidor avisa quando o histórico muda; os 30 s são só a rede de segurança
			await esperarAviso(['runs', 'religado', 'visivel'], 30000);
			const { runs } = await api('GET', 'runs');
			const r = runs.find((x) => x.tipo === tipo && new Date(x.inicio).getTime() >= t0);
			if (r) {
				toast(`${NOME_ACAO[acao]}: ${NOME_ESTADO[r.estado] || r.estado}${r.tamanho ? ' · ' + fmtBytes(r.tamanho) : ''}${r.erro ? ' — ' + r.erro : ''}`, r.estado === 'erro' ? 'erro' : 'ok');
				await carregar();
				return;
			}
		}
	} catch (e) {
		toast(e.message, 'erro');
	} finally {
		aCorrer.delete(acao);
		marcar(false);
	}
}

// ------------------------------------------------------------------ carregar
function renderTudo() {
	$('#projeto').textContent = estado.projeto;
	$('#configFile').textContent = estado.configFile;
	marcarLigado(true);
	renderInicio();
	renderBackups();
	renderDia();
	renderTarefas();
	renderCodigo();
	renderHistorico();
	if (document.activeElement !== $('#json')) $('#json').value = JSON.stringify(cfg, null, 2);
}

async function carregar() {
	try {
		estado = await api('GET', 'estado');
		// não deita fora alterações por guardar
		if (!cfg || JSON.stringify(cfg) === salvo) {
			cfg = structuredClone(estado.config);
			salvo = JSON.stringify(cfg);
		}
		if (!localStorage.getItem('faststunt-tema')) aplicarTema(estado.efetiva.ui?.tema || 'escuro');
		renderTudo();
		sujo();
	} catch (e) {
		if (ligado) toast(e.message, 'erro');
	}
}

function aplicarTema(t) {
	document.documentElement.dataset.tema = t === 'claro' ? 'claro' : 'escuro';
	window.dispatchEvent(new Event('faststunt-tema'));
}

// ------------------------------------------------------------------ eventos
$$('#nav button').forEach((b) => b.addEventListener('click', () => mostrar(b.dataset.vista)));
$$('[data-ir]').forEach((b) => b.addEventListener('click', () => mostrar(b.dataset.ir)));
$$('#nav button').forEach((b) => (b.title = b.textContent.trim())); // nome visível quando a lateral fica só com ícones
$$('[data-acao]').forEach((b) => b.addEventListener('click', () => executar(b.dataset.acao)));
$$('[data-hooks]').forEach((b) => b.addEventListener('click', () => hooks(b.dataset.hooks)));
$('#verificar').addEventListener('click', (e) => verificar(e.currentTarget));
$('#fecharLog').addEventListener('click', () => $('#dlgLog').close());
$('#guardar').addEventListener('click', () => guardar().catch((e) => toast(e.message, 'erro')));
$('#descartar').addEventListener('click', () => {
	cfg = JSON.parse(salvo);
	sujo();
	renderTudo();
	toast('Alterações descartadas.', 'info');
});
$('#tema').addEventListener('click', () => {
	const t = document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro';
	localStorage.setItem('faststunt-tema', t);
	aplicarTema(t);
});
$('#ligacao-copiar').addEventListener('click', () => navigator.clipboard?.writeText($('#ligacao-cmd').textContent).then(() => toast('Comando copiado.', 'info')));
$('#addDestino').addEventListener('click', () => {
	const v = $('#novoDestino').value.trim();
	if (!v) return;
	editavel('backup.destinos').push(v);
	$('#novoDestino').value = '';
	sujo();
	renderDestinos();
});
$('#addItem').addEventListener('click', () => {
	editavel('backup.itens').push({ origem: '' });
	sujo();
	renderItens();
	$$('#itens .item')
		.at(-1)
		?.querySelector('input')
		?.focus();
});
$('#b-manter-r').addEventListener('input', (e) => {
	definir('backup.manter', parseInt(e.target.value, 10) || 0);
	renderRetencao();
});
$('#aplicarAgenda').addEventListener('click', async (e) => {
	const b = e.currentTarget;
	b.classList.add('a-correr');
	try {
		if (JSON.stringify(cfg) !== salvo) {
			await api('PUT', 'config', cfg);
			salvo = JSON.stringify(cfg);
			sujo();
		}
		const { resultado } = await api('POST', 'agendar', {});
		const falhas = resultado.filter((r) => !r.ok);
		if (falhas.length) toast(`Algumas tarefas não ficaram aplicadas: ${falhas.map((f) => `${f.tarefa}: ${f.erro}`).join(' | ')}`, 'erro');
		else toast(`Agendamento aplicado: ${resultado.filter((r) => r.acao === 'criar').length} tarefa(s) ligada(s).`);
		await carregar();
	} catch (err) {
		toast(err.message, 'erro');
	} finally {
		b.classList.remove('a-correr');
	}
});
$('#guardarJson').addEventListener('click', () => {
	try {
		cfg = JSON.parse($('#json').value);
	} catch (err) {
		return toast(`JSON inválido: ${err.message}`, 'erro');
	}
	guardar().catch((e) => toast(e.message, 'erro'));
});
$('#json').addEventListener('input', () => ($('#barra-guardar').hidden = false));
$$('#filtro-hist button').forEach((b) =>
	b.addEventListener('click', () => {
		filtroHist = b.dataset.v;
		$$('#filtro-hist button').forEach((x) => x.classList.toggle('ativo', x === b));
		renderHistorico();
	}),
);
window.addEventListener('beforeunload', (e) => {
	if (cfg && JSON.stringify(cfg) !== salvo) e.preventDefault();
});

// ------------------------------------------------------------------ arranque
aplicarTema(localStorage.getItem('faststunt-tema') || 'escuro');
if (!token) {
	toast('Abre o painel pelo endereço completo que o comando "faststunt ui" mostra (traz o código de acesso).', 'erro', 60000);
} else {
	await carregar();
	verificar();
	numeroPontos();
	const daHash = () => {
		const v = location.hash.startsWith('#/') ? location.hash.slice(2) : 'inicio';
		return $(`#nav [data-vista="${v}"]`) ? v : 'inicio';
	};
	mostrar(daHash());
	window.addEventListener('hashchange', () => daHash() !== vistaAtual && mostrar(daHash())); // favoritos e botão voltar
}
// sem relógio: o Início recarrega quando o servidor avisa (execuções, tarefas, config)
// ou quando a página volta a ver-se
let estadoPendente = false;
const recarregarEstado = () => {
	if (!ligado || !estado) return;
	if (vistaAtual === 'mapa' || $('#dlgLog').open || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return void (estadoPendente = true);
	estadoPendente = false;
	carregar();
};
aoAviso((a) => ['runs', 'tarefas', 'config', 'religado', 'visivel'].includes(a.tipo) && recarregarEstado());
aoAviso((a) => a.tipo === 'runs' && numeroPontos());
document.addEventListener('focusout', () => estadoPendente && setTimeout(() => estadoPendente && recarregarEstado(), 300));
if (token) ligarCanal();
