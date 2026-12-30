// Página "Segurança": por cada risco, o que se viu e o que falta ver, em linguagem simples.
// Os pontos tratam-se em "Por corrigir": daqui vai-se para lá já com o filtro certo.
let ctx = null;
let preparado = false;
let dados = null; // { riscos, abertos, projetos, conta, erros, publica, ficheiros, lido }
let aCarregar = false;
let pedido = '';

const $ = (s) => document.querySelector(s);
const num = (n) => Number(n || 0).toLocaleString('pt-PT');
const varios = (n, um, mais) => `${num(n)} ${n === 1 ? um : mais}`;
const ETQ = { alta: ['erro', 'ver primeiro'], ver: ['aviso', 'há pontos a ver'], ok: ['ok', 'nada encontrado'], nao: ['', 'por verificar'] };

const menores = (s) => [s.media && varios(s.media, 'médio', 'médios'), s.baixa && varios(s.baixa, 'pequeno', 'pequenos')].filter(Boolean).join(' e ');
/** A frase do topo. */
export function veredicto(conta) {
	const s = conta?.seguranca || { alta: 0, media: 0, baixa: 0 };
	if (s.alta) return ['erro', `${varios(s.alta, 'ponto de segurança', 'pontos de segurança')} para ver primeiro.`, `${s.media + s.baixa ? `Há mais ${menores(s)}. ` : ''}Começa pelos cartões a vermelho.`];
	if (s.media) return ['aviso', 'Nada grave em aberto.', `Ainda há ${menores(s)} para confirmar.`];
	return ['ok', 'Sem pontos de segurança graves ou médios em aberto.', s.baixa ? `Ficam ${varios(s.baixa, 'pormenor', 'pormenores')} para quando houver tempo.` : 'Volta a verificar depois de cada alteração grande.'];
}

/** O n.º a vermelho no menu: só o que é para ver primeiro. */
export function menu(conta) {
	const e = $('#nav-seguranca');
	if (!e || !conta?.seguranca) return;
	e.textContent = String(conta.seguranca.alta);
	e.hidden = !conta.seguranca.alta;
	e.title = `${varios(conta.seguranca.alta, 'ponto de segurança', 'pontos de segurança')} para ver primeiro`;
}

function cartao(r) {
	const { el, icone } = ctx;
	const [cor, txt] = ETQ[r.estado];
	const partes = [r.grav.alta && `${num(r.grav.alta)} a ver primeiro`, r.grav.media && varios(r.grav.media, 'médio', 'médios'), r.grav.baixa && varios(r.grav.baixa, 'pequeno', 'pequenos')].filter(Boolean);
	return el('article', { class: `cartao sg-cartao sg-${r.estado}`, id: `sg-${r.id}` },
		el('div', { class: 'cartao-cab' }, el('h2', {}, r.nome), el('span', { class: `etq ${cor}` }, txt)),
		el('p', { class: 'sg-pergunta' }, r.pergunta),
		el('p', { class: 'dica' }, r.perigo),
		el('ul', { class: 'sg-provas' }, r.provas.map((p) => el('li', { class: `sg-${p.estado}` },
			el('span', { class: 'sg-marca', 'aria-hidden': 'true' }, p.estado === 'ok' ? '✓' : p.estado === 'nao' ? '–' : num(p.n)),
			el('span', {}, p.nome, p.estado === 'nao' ? el('small', {}, ` (não verificado: ${p.porque})`) : null)))),
		r.abertos ? el('div', { class: 'es-lado-acoes' }, el('button', { type: 'button', class: 'bt', onclick: () => ctx.irPara({ pagina: 'pontos', risco: r.id }) }, icone('pontos'), r.abertos === 1 ? 'Ver o ponto' : `Ver os ${num(r.abertos)} pontos`), el('small', { class: 'dica' }, partes.join(' · '))) : null,
	);
}

function enderecos() {
	const { el } = ctx;
	const url = (a) => ctx.editor().replace('{ficheiro}', encodeURI(`${dados.raiz.replace(/[\\/]+$/, '')}/${a.ficheiro}`.replace(/\\/g, '/'))).replace('{linha}', String(a.linha || 1));
	const tabela = (xs) => el('div', { class: 'tabela-rolo' }, el('table', { class: 'tabela' }, el('thead', {}, el('tr', {}, el('th', {}, 'Endereço'), el('th', {}, 'O que faz'), el('th', {}, 'Tratado por'))), el('tbody', {}, xs.map((a) => el('tr', {}, el('td', {}, el('code', {}, a.id)), el('td', {}, a.grava ? el('span', { class: 'etq aviso' }, 'grava') : a.le ? el('span', { class: 'etq info' }, 'lê dados') : el('span', { class: 'etq' }, 'não se vê dados')), el('td', {}, el('a', { href: url(a) }, a.tratado)))))));
	const xs = dados.abertos;
	const fora = xs.filter((a) => !a.declarado);
	const dentro = xs.filter((a) => a.declarado).sort((a, b) => b.grava - a.grava || b.le - a.le);
	$('#sg-enderecos').replaceChildren(...(xs.length ? [
		fora.length ? el('details', { class: 'dg-tipo dg-media', open: true }, el('summary', {}, 'Não estão na lista dos públicos ', el('small', {}, num(fora.length))), el('p', { class: 'dica' }, 'Ninguém disse que são públicos: confirma cada um.'), tabela(fora)) : null,
		dentro.length ? el('details', { class: 'dg-tipo' }, el('summary', {}, 'Públicos de propósito ', el('small', {}, num(dentro.length))), el('p', { class: 'dica' }, 'Declarados na configuração. Vale a pena rever de vez em quando os que gravam.'), tabela(dentro)) : null,
	].filter(Boolean) : [el('p', { class: 'dica' }, 'Nenhum endereço sem sessão, ou o projeto não tem rotas que o faststunt conheça.')]));
}

function projetos() {
	const { el, icone } = ctx;
	const copiar = (p) => navigator.clipboard?.writeText(`faststunt ui --config "${p.config}"`).then(() => ctx.toast('Comando copiado: cola-o num terminal.', 'info'), () => ctx.toast('Não deu para copiar.', 'erro'));
	$('#sg-projetos').replaceChildren(el('div', { class: 'tabela-rolo' }, el('table', { class: 'tabela' }, el('thead', {}, el('tr', {}, ['Projeto', 'Segurança', 'Tudo em aberto', 'Última mudança', ''].map((t) => el('th', {}, t)))), el('tbody', {}, dados.projetos.map((p) => {
		const s = p.conta?.seguranca;
		const n = s ? s.alta + s.media + s.baixa : 0;
		return el('tr', {},
			el('td', {}, el('b', {}, p.nome), p.atual ? el('small', {}, ' (este)') : null, el('br'), el('small', {}, p.pasta)),
			el('td', {}, p.erro ? el('span', { class: 'etq erro', title: p.erro }, 'não se conseguiu ler') : p.porVer ? el('span', { class: 'etq' }, 'por verificar') : s.alta ? el('span', { class: 'etq erro' }, `${num(s.alta)} a ver primeiro`) : n ? el('span', { class: 'etq aviso' }, `${num(n)} a ver`) : el('span', { class: 'etq ok' }, 'nada em aberto')),
			el('td', {}, p.conta ? num(p.conta.abertos) : '—'),
			el('td', {}, p.mudou ? ctx.relativo(p.mudou) : '—'),
			el('td', {}, p.atual || p.erro ? null : el('button', { type: 'button', class: 'bt pequeno', onclick: () => copiar(p) }, icone('copiar'), 'Copiar comando para abrir')));
	})))));
}

function desenhar() {
	const { el } = ctx;
	const [cor, titulo, texto] = veredicto(dados.conta);
	menu(dados.conta);
	$('#sg-veredicto').className = `cartao sg-veredicto sg-v-${cor}`;
	$('#sg-veredicto').replaceChildren(el('h2', {}, titulo), el('p', {}, texto), el('p', { class: 'dica' }, `Foram lidos ${varios(dados.ficheiros, 'ficheiro', 'ficheiros')}${dados.publica.length ? `; pasta pública: ${dados.publica.join(', ')}` : ''}. São pistas tiradas do código, a confirmar uma a uma; o que está «nada encontrado» não é garantia de que não existe.`));
	$('#sg-erros').replaceChildren(...Object.values(dados.erros).map((e) => el('p', { class: 'pt-reaberto' }, `Não consegui verificar tudo: ${e}. Os pontos ficaram como estavam.`)));
	$('#sg-riscos').replaceChildren(...dados.riscos.map(cartao));
	enderecos();
	projetos();
	if (pedido) $(`#sg-${CSS.escape(pedido)}`)?.scrollIntoView({ block: 'center' });
	pedido = '';
}

async function carregar(atualizar = false) {
	if (aCarregar) return;
	aCarregar = true;
	$('#sg-atualizar').disabled = true;
	if (!dados) $('#sg-veredicto').replaceChildren(ctx.el('p', { class: 'dica' }, 'A ler o código, as rotas e a pasta pública… na primeira vez pode levar uns 10 segundos.'));
	try {
		dados = await ctx.api('GET', 'seguranca');
		desenhar();
		if (atualizar) ctx.toast('Tudo verificado de novo.', 'info');
	} catch (e) {
		if (!dados) $('#sg-veredicto').replaceChildren(ctx.el('p', {}, 'Não foi possível verificar.'), ctx.el('p', { class: 'dica' }, e.message));
		else ctx.toast(e.message, 'erro');
	} finally {
		aCarregar = false;
		$('#sg-atualizar').disabled = false;
	}
}

/** Risco a mostrar quando a página abrir. */
export const destino = (risco) => void (pedido = risco || '');

export function abrir(c) {
	ctx = c;
	if (!preparado) {
		preparado = true;
		$('#sg-atualizar').addEventListener('click', () => carregar(true));
	}
	carregar();
}
