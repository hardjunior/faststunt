// Página "Ferramentas": saúde do projeto (as ferramentas marcadas "validar") e
// todas as ferramentas de uso diário, por grupo. Tudo por textContent (el()).

const $ = (s, r = document) => r.querySelector(s);

let ctx = null;
let lista = [];
let relogio = null;
let ligado = false;
const valores = new Map(); // id -> { nome: valor } escolhidos na página (sobrevivem ao redesenho)

const ESTADO = {
	ok: ['ok', 'Em ordem', 'ok'],
	aviso: ['aviso', 'Com pontos a ver', 'dica'],
	erro: ['erro', 'Falhou', 'alerta'],
};

const fmtDur = (ms) => (ms == null ? '' : ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`);

function etiquetaEstado(f) {
	const { el, icone } = ctx;
	if (f.aCorrer) return el('span', { class: 'etq info fer-a-correr' }, el('span', { class: 'fer-pulso' }), `A correr · ${fmtDur(Date.now() - new Date(f.aCorrer.inicio).getTime())}`);
	if (f.naFila) return el('span', { class: 'etq' }, 'Na fila');
	if (!f.ultimo) return el('span', { class: 'etq' }, 'Ainda não correu');
	const [cls, txt, ic] = ESTADO[f.ultimo.estado] || ['', f.ultimo.estado, 'info'];
	return el('span', { class: `etq ${cls}` }, icone(ic), txt);
}

// ------------------------------------------------------------------ saúde
function saude() {
	const { el, relativo } = ctx;
	const v = lista.filter((f) => f.validar);
	const box = $('#fer-saude');
	if (!v.length) {
		box.replaceChildren(
			el('div', { class: 'cartao-cab' }, el('h2', {}, 'Saúde do projeto')),
			el('p', { class: 'vazio' }, 'Marca com "validar": true as ferramentas que verificam o projeto (testes, auditorias, sintaxe). Aparecem aqui e correm juntas em «Validar o projeto».'),
		);
		$('#fer-validar').disabled = true;
		return;
	}
	$('#fer-validar').disabled = v.some((f) => f.aCorrer || f.naFila);
	const n = (e) => v.filter((f) => f.ultimo?.estado === e && !f.aCorrer).length;
	const nunca = v.filter((f) => !f.ultimo).length;
	const aCorrer = v.filter((f) => f.aCorrer || f.naFila).length;
	const ultimo = v.map((f) => f.ultimo?.inicio).filter(Boolean).sort().at(-1);
	let resumo;
	if (aCorrer) resumo = `A validar… faltam ${aCorrer} de ${v.length}`;
	else if (nunca === v.length) resumo = 'Ainda não validado. Carrega em «Validar o projeto».';
	else if (n('ok') === v.length) resumo = `Tudo em ordem: ${v.length} de ${v.length}`;
	else resumo = [`${n('ok')} em ordem`, n('aviso') && `${n('aviso')} com pontos a ver`, n('erro') && `${n('erro')} a corrigir`, nunca && `${nunca} por correr`].filter(Boolean).join(' · ');
	box.replaceChildren(
		el('div', { class: 'cartao-cab' }, el('div', {}, el('h2', {}, 'Saúde do projeto'), el('p', { class: 'sub' }, resumo, ultimo && !aCorrer ? ` · última validação ${relativo(ultimo)}` : '')), el('div', { class: 'fer-barra', role: 'img', 'aria-label': resumo }, v.map((f) => el('i', { class: f.aCorrer ? 'a-correr' : f.ultimo?.estado || 'nunca', title: `${f.nome}: ${f.aCorrer ? 'a correr' : ESTADO[f.ultimo?.estado]?.[1] || 'por correr'}` })))),
		el(
			'ul',
			{ class: 'fer-saude-lista' },
			v.map((f) =>
				el(
					'li',
					{},
					el('button', { type: 'button', class: 'fer-saude-nome', onclick: () => document.getElementById(`fer-${f.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, f.nome),
					etiquetaEstado(f),
					el('small', { class: 'fer-saude-resumo', title: f.ultimo?.resumo || '' }, f.aCorrer ? '' : f.ultimo?.resumo || ''),
				),
			),
		),
	);
}

// ------------------------------------------------------------------ cartões
function campo(f, a) {
	const { el } = ctx;
	const vs = valores.get(f.id) || {};
	const atual = vs[a.nome] ?? a.padrao ?? (a.tipo === 'interruptor' ? false : '');
	const mudar = (v) => {
		valores.set(f.id, { ...(valores.get(f.id) || {}), [a.nome]: v });
		if (a.semConfirmar) setTimeout(grupos); // o botão passa de «Simular» a «Correr…»
	};
	if (a.tipo === 'interruptor')
		return el('label', { class: 'interruptor pequeno', title: a.dica || '' }, el('input', { type: 'checkbox', checked: !!atual, onchange: (e) => mudar(e.target.checked) }), el('span', {}), a.rotulo);
	if (a.tipo === 'escolha') {
		const ops = a.opcoes || [];
		if (!ops.length) return el('label', { class: 'fer-campo', title: a.opcoesErro || '' }, el('span', {}, a.rotulo), el('select', { disabled: true }, el('option', {}, a.opcoesErro ? 'lista indisponível' : 'a carregar…')));
		const s = el('select', { onchange: (e) => mudar(e.target.value), 'aria-label': a.rotulo }, !a.obrigatorio && a.padrao == null ? el('option', { value: '' }, '(todos)') : null, ops.map((o) => el('option', { value: o }, o)));
		s.value = atual;
		return el('label', { class: 'fer-campo', title: a.dica || '' }, el('span', {}, a.rotulo), s);
	}
	return el('label', { class: 'fer-campo', title: a.dica || '' }, el('span', {}, a.rotulo), el('input', { type: 'text', value: atual, placeholder: a.dica || '', maxLength: 120, oninput: (e) => mudar(e.target.value.trim()) }));
}

// Um interruptor "semConfirmar" ligado (ex.: --pretend) dispensa a confirmação: só mostra, não altera.
function soSimula(f) {
	const vs = valores.get(f.id) || {};
	return f.argumentos.some((a) => a.tipo === 'interruptor' && a.semConfirmar && !!(vs[a.nome] ?? a.padrao));
}

async function correr(f) {
	const vs = valores.get(f.id) || {};
	if (f.confirmar && !soSimula(f)) {
		let p;
		try {
			p = await ctx.api('POST', 'ferramentasPrevia', { id: f.id, valores: vs });
		} catch (e) {
			return ctx.toast(e.message, 'erro');
		}
		const palavra = f.confirmar === true ? 'sim' : String(f.confirmar);
		const r = await ctx.pedirTexto(`«${f.nome}» vai alterar o projeto ou a base de dados. Para confirmar, escreve: ${palavra}`, '', `${p.comando}\n(pasta: ${p.cwd})`);
		if (r === null) return; // cancelado
		if (r !== palavra) return ctx.toast('Não corri: a confirmação não coincide.', 'info');
	}
	await pedir([{ id: f.id, valores: vs }], `${f.nome} a correr.`);
}

async function pedir(pedidos, msg) {
	try {
		await ctx.api('POST', 'ferramentasCorrer', { pedidos });
		ctx.toast(msg, 'info', 2500);
		await carregar();
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}

async function verRelatorio(f) {
	try {
		const r = await ctx.api('GET', 'ferramentasRelatorio', undefined, { id: f.id });
		$('#relTitulo').textContent = `${f.nome} · ${new Date(r.quando).toLocaleString('pt-PT')}`;
		$('#relQuadro').srcdoc = r.html; // sandbox sem scripts: só para ler
		$('#dlgRelatorio').showModal();
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}

function cartao(f) {
	const { el, icone, relativo } = ctx;
	const u = f.ultimo;
	return el(
		'article',
		{ class: `fer-cartao ${f.aCorrer ? 'a-correr' : u?.estado || ''}`, id: `fer-${f.id}` },
		el('div', { class: 'fer-cab' }, el('h3', {}, f.nome), etiquetaEstado(f)),
		f.descricao && el('p', { class: 'fer-desc' }, f.descricao),
		u && !f.aCorrer && el('p', { class: 'fer-ultimo' }, `${relativo(u.inicio)} · ${fmtDur(u.duracaoMs)}`, u.resumo ? [el('br'), el('span', { class: 'fer-resumo', title: u.resumo }, u.resumo)] : ''),
		f.argumentos.length ? el('div', { class: 'fer-campos' }, f.argumentos.map((a) => campo(f, a))) : null,
		el(
			'div',
			{ class: 'fer-acoes' },
			f.aCorrer
				? el('button', { type: 'button', class: 'bt pequeno', onclick: () => ctx.api('POST', 'ferramentasParar', { id: f.id }).then(carregar) }, icone('parar'), 'Parar')
				: el('button', { type: 'button', class: `bt pequeno ${f.confirmar && !soSimula(f) ? 'perigo' : 'primario'}`, disabled: f.naFila, onclick: () => correr(f) }, icone('correr'), f.confirmar ? (soSimula(f) ? 'Simular' : 'Correr…') : 'Correr'),
			(f.aCorrer || u) && el('button', { type: 'button', class: 'bt pequeno fantasma', onclick: () => ctx.verLog(f.aCorrer ? { id: f.aCorrer.runId, tipo: `ferramenta-${f.id}`, nome: f.nome, inicio: f.aCorrer.inicio } : u, !!f.aCorrer) }, icone('ver'), 'Log'),
			f.temRelatorio && el('button', { type: 'button', class: 'bt pequeno fantasma', onclick: () => verRelatorio(f) }, icone('info'), 'Relatório'),
			el('code', { class: 'fer-cmd', title: f.comando }, f.comando),
		),
	);
}

function grupos() {
	const { el } = ctx;
	if (!lista.length) {
		$('#fer-grupos').replaceChildren(
			el('section', { class: 'cartao' }, el('p', { class: 'vazio' }, 'Ainda não há ferramentas. Acrescenta-as em "ferramentas.lista" no faststunt.config.json (só as de uso diário). Exemplos em docs/ferramentas.md.')),
		);
		return;
	}
	const porGrupo = new Map();
	for (const f of lista) {
		if (!porGrupo.has(f.grupo)) porGrupo.set(f.grupo, []);
		porGrupo.get(f.grupo).push(f);
	}
	// mantém o foco/valor de um campo que esteja a ser escrito
	$('#fer-grupos').replaceChildren(
		[...porGrupo].map(([g, fs]) => el('section', { class: 'fer-grupo' }, el('h2', {}, g, el('span', { class: 'etq' }, String(fs.length))), el('div', { class: 'fer-grelha' }, fs.map(cartao)))),
	);
}

function desenhar() {
	saude();
	const a = document.activeElement;
	if (a && $('#fer-grupos').contains(a) && ['INPUT', 'SELECT'].includes(a.tagName)) return; // não redesenha debaixo do cursor
	grupos();
}

async function carregar() {
	try {
		lista = (await ctx.api('GET', 'ferramentas')).ferramentas;
		desenhar();
	} catch (e) {
		ctx.toast(`Não consegui ler as ferramentas: ${e.message}`, 'erro');
	}
	agendar();
}

function agendar() {
	clearTimeout(relogio);
	if ($('[data-vista="ferramentas"]').hidden) return;
	const ocupado = lista.some((f) => f.aCorrer || f.naFila);
	relogio = setTimeout(() => !document.hidden && carregar(), ocupado ? 1500 : 20000);
}

export function abrir(c) {
	ctx = c;
	if (!ligado) {
		ligado = true;
		$('#fer-validar').addEventListener('click', () => {
			const v = lista.filter((f) => f.validar && !f.confirmar);
			pedir(
				v.map((f) => ({ id: f.id, valores: valores.get(f.id) || {} })),
				`A validar o projeto: ${v.length} ferramenta${v.length === 1 ? '' : 's'}, uma de cada vez.`,
			);
		});
		$('#fecharRel').addEventListener('click', () => $('#dlgRelatorio').close());
	}
	carregar();
}

export function pausar() {
	clearTimeout(relogio);
	relogio = null;
}
