// Página "Por corrigir": tudo o que as outras páginas encontraram, num só sítio,
// com o que se decidiu sobre cada ponto. Marcar não corrige nada: um ponto sai
// sozinho quando a origem deixa de o encontrar.
let ctx = null;
let preparado = false;
let dados = null; // { pontos, conta, erros, origens, raiz, lido }
let estado = 'abertos';
let risco = '';
let origem = '';
let grav = '';
let area = '';
let busca = '';
let ultima = null;
let aCarregar = false;
const marcados = new Set();
const abertos = new Set(); // grupos abertos, para não fecharem a cada mudança

const $ = (s) => document.querySelector(s);
const num = (n) => Number(n || 0).toLocaleString('pt-PT');
const GRAVS = [['alta', 'Ver primeiro'], ['media', 'Médias'], ['baixa', 'Pequenas']];
export const NOMES = { ver: 'Por ver', corrigir: 'Por corrigir', nao: 'Não é problema', corrigido: 'Corrigido' };
const COR = { ver: '', corrigir: 'aviso', nao: 'info', corrigido: 'ok' };
const PASSO = 100; // linhas desenhadas de cada vez num grupo

/** Filtro puro. estado: abertos | ver | corrigir | nao | corrigido */
export function filtrar(pontos, f) {
	const q = (f.busca || '').trim().toLowerCase();
	return pontos.filter((p) => (f.estado === 'abertos' ? p.estado === 'ver' || p.estado === 'corrigir' : p.estado === f.estado) && (!f.risco || (f.risco === 'todos' ? !!p.risco : p.risco === f.risco)) && (!f.origem || p.origem === f.origem) && (!f.grav || p.grav === f.grav) && (!f.area || (p.area || 'Sem área') === f.area) && (!q || [p.titulo, p.grupo, p.detalhe, p.motivo, p.nota, p.motivoNao, p.ficheiro].some((t) => t && t.toLowerCase().includes(q))));
}

// ------------------------------------------------------------------ usado também por Diagramas
/** O número de pontos em aberto no menu. */
export function menu(conta) {
	const e = $('#nav-pontos');
	if (!e || !conta) return;
	e.textContent = conta.abertos > 999 ? '999+' : String(conta.abertos);
	e.hidden = !conta.abertos;
	e.title = `${conta.abertos} pontos em aberto`;
}
/** Grava a decisão; «não é problema» pede o motivo. Devolve true se ficou guardada. */
export async function decidir(c, ids, novo) {
	let motivo;
	if (novo === 'nao') {
		motivo = await c.pedirTexto('Porque não é problema?', '', ids.length > 1 ? `O mesmo motivo fica em ${ids.length} pontos.` : 'Fica guardado para quem vier depois. Se o código mudar, o ponto volta a «Por ver».', 500);
		if (!motivo) return false;
	}
	try {
		const r = await c.api('POST', 'pontosDecidir', { ids, estado: novo, motivo });
		menu(r.conta);
		c.toast(ids.length > 1 ? `${ids.length} pontos: ${NOMES[novo].toLowerCase()}.` : `Marcado: ${NOMES[novo].toLowerCase()}.`, 'ok');
		return true;
	} catch (e) {
		c.toast(e.message, 'erro');
		return false;
	}
}
/** Os botões para mudar o estado de um ponto. depois(estado) corre quando fica guardado. */
export function botoesEstado(c, id, atual, depois) {
	const b = (novo, texto) => c.el('button', { type: 'button', class: 'bt pequeno', onclick: async () => (await decidir(c, [id], novo)) && depois(novo) }, texto);
	return [atual === 'corrigir' ? null : b('corrigir', 'É para corrigir'), atual === 'nao' ? null : b('nao', 'Não é problema…'), atual === 'ver' ? null : b('ver', 'Voltar a «Por ver»')].filter(Boolean);
}

// ------------------------------------------------------------------ desenhar
const bt = (texto, fn, ic, extra = '') => ctx.el('button', { type: 'button', class: `bt pequeno ${extra}`, onclick: fn }, ic ? ctx.icone(ic) : null, texto);
const dia = (t) => new Date(t).toLocaleDateString('pt-PT');

function corpo(p) {
	const el = ctx.el;
	const url = p.ficheiro && ctx.editor().replace('{ficheiro}', encodeURI(`${dados.raiz.replace(/[\\/]+$/, '')}/${p.ficheiro}`.replace(/\\/g, '/'))).replace('{linha}', String(p.linha || 1));
	return [
		p.reaberto ? el('p', { class: 'pt-reaberto' }, p.reaberto.porque === 'voltou' ? `Já tinha ficado corrigido e voltou a aparecer em ${dia(p.reaberto.quando)}.` : `Voltou a «Por ver» em ${dia(p.reaberto.quando)}, porque mudou desde a decisão. Motivo de então: ${p.motivoNao}`) : null,
		p.estado === 'nao' ? el('p', {}, el('b', {}, 'Porque não é problema: '), p.motivoNao, el('small', {}, ` (${dia(p.decidido)})`)) : null,
		p.estado === 'corrigido' ? el('p', {}, `Deixou de aparecer em ${dia(p.corrigido)}. Se voltar, reabre sozinho.`) : null,
		p.semDados ? el('p', { class: 'dica' }, 'A origem deste ponto não pôde ser lida agora: mostra-se o que estava guardado.') : null,
		p.motivo ? el('p', {}, p.risco ? el('b', {}, 'O que é: ') : null, p.motivo) : null,
		p.perigo ? el('p', {}, el('b', {}, 'O que pode acontecer: '), p.perigo) : null,
		p.confirmar ? el('p', {}, el('b', {}, 'Como confirmar: '), p.confirmar) : null,
		p.sugestao ? el('p', {}, el('b', {}, p.risco ? 'Como corrigir: ' : 'O que fazer: '), p.sugestao) : null,
		p.exemplo ? el('pre', { class: 'dg-sql' }, p.exemplo) : null,
		p.detalhe || p.ficheiro ? el('p', { class: 'dica' }, [p.origem === 'bd' ? `Schemas: ${p.detalhe}` : p.detalhe, p.ficheiro ? `${p.ficheiro}:${p.linha}` : '', p.quando ? `correu ${ctx.relativo(p.quando)}` : ''].filter(Boolean).join(' · ')) : null,
		p.sql ? el('pre', { class: 'dg-sql' }, p.sql) : null,
		p.nota ? el('p', {}, el('b', {}, 'Nota: '), p.nota) : null,
		p.estado === 'corrigido' ? null : el('div', { class: 'es-lado-acoes' },
			botoesEstado(ctx, p.id, p.estado, () => carregar()),
			p.motivo && !['ferramentas', 'seguranca'].includes(p.ver?.pagina) ? bt(p.ver.pagina === 'esquema' ? 'Ver no Esquema' : 'Ver no diagrama', () => ctx.irPara(p.ver), 'mapa') : null,
			p.run ? bt('Ver o log', () => ctx.verLog(p.run), 'ver') : null,
			p.origem === 'ferramentas' ? bt('Ir para Ferramentas', () => ctx.irPara({ pagina: 'ferramentas' }), 'ferramenta') : null,
			url ? el('a', { class: 'bt pequeno', href: url }, 'Abrir código') : null,
			bt(p.nota ? 'Mudar a nota' : 'Juntar nota', () => anotar(p)),
			p.motivo ? bt('Passar ao chat', () => passar([p.id]), 'copiar') : null,
		),
	].filter(Boolean);
}

function linha(p) {
	const el = ctx.el;
	const caixa = p.estado === 'corrigido' ? null : el('input', { type: 'checkbox', checked: marcados.has(p.id), 'aria-label': `Escolher ${p.titulo}`, onchange: (e) => ((e.target.checked ? marcados.add(p.id) : marcados.delete(p.id)), barra()) });
	const d = el('details', { class: `dg-ponto dg-${p.grav}`, 'data-id': p.id }, el('summary', {}, caixa, el('span', { class: 'pt-tit' }, p.titulo), p.estado !== 'ver' ? el('span', { class: `etq ${COR[p.estado]}` }, NOMES[p.estado]) : null, p.reaberto ? el('span', { class: 'etq erro' }, 'reaberto') : p.novo && p.estado === 'ver' ? el('span', { class: 'etq info' }, 'novo') : null, p.area ? el('small', {}, p.area) : null));
	d.addEventListener('toggle', () => d.open && d.childElementCount === 1 && d.append(...corpo(p))); // só escreve o corpo de quem se abre
	return d;
}

function grupo(chave, nome, g, xs) {
	const el = ctx.el;
	const escolhiveis = xs.filter((p) => p.estado !== 'corrigido');
	const d = el('details', { class: `dg-tipo dg-${g}` }, el('summary', {}, nome + ' ', el('small', {}, num(xs.length))));
	const encher = () => {
		if (d.childElementCount > 1) return;
		if (escolhiveis.length > 1) d.append(el('div', { class: 'es-lado-acoes' }, bt(`Escolher os ${num(escolhiveis.length)}`, () => (escolhiveis.forEach((p) => marcados.add(p.id)), d.querySelectorAll('.dg-ponto input').forEach((i) => (i.checked = true)), barra()))));
		let n = 0;
		const mais = bt('', () => juntar());
		const juntar = () => {
			mais.before(...xs.slice(n, (n += PASSO)).map(linha));
			mais.hidden = n >= xs.length;
			mais.textContent = `Mostrar mais ${Math.min(PASSO, xs.length - n)} de ${num(xs.length - n)}`;
		};
		d.append(mais);
		juntar();
	};
	d.addEventListener('toggle', () => (d.open ? (abertos.add(chave), encher()) : abertos.delete(chave)));
	if (abertos.has(chave)) (d.open = true), encher();
	return d;
}

function barra() {
	$('#pt-barra').hidden = !marcados.size;
	$('#pt-escolhidos').textContent = marcados.size === 1 ? '1 ponto escolhido' : `${num(marcados.size)} pontos escolhidos`;
}

function desenhar() {
	const el = ctx.el;
	const c = dados.conta;
	const novos = dados.pontos.filter((p) => p.estado === 'ver' && (p.novo || p.reaberto)).length;
	const kpi = (rot, v, sub) => el('article', { class: 'kpi' }, el('span', { class: 'rot' }, rot), el('strong', {}, num(v)), el('small', { title: sub }, sub));
	$('#pt-kpis').replaceChildren(
		kpi('Em aberto', c.abertos, `${num(c.grav.alta)} a ver primeiro · ${num(c.grav.media)} médios · ${num(c.grav.baixa)} pequenos`),
		kpi('Segurança', c.seguranca.alta + c.seguranca.media + c.seguranca.baixa, `${num(c.seguranca.alta)} a ver primeiro`),
		kpi('Novos ou reabertos', novos, 'nos últimos 7 dias'),
		kpi('Corrigidos', c.corrigido, `${num(c.corrigir)} por corrigir · ${num(c.nao)} não são problema`),
	);
	menu(c);
	for (const b of document.querySelectorAll('#pt-estado button')) b.classList.toggle('ativo', b.dataset.v === estado);
	const op = (sel, xs, v) => sel.replaceChildren(...xs.map(([val, t]) => el('option', { value: val, selected: val === v }, t)));
	const doEstado = filtrar(dados.pontos, { estado });
	const quantos = (k, v) => doEstado.filter((p) => (k === 'area' ? p.area || 'Sem área' : p[k]) === v).length;
	const doRisco = (id) => doEstado.filter((p) => (id === 'todos' ? p.risco : p.risco === id)).length;
	op($('#pt-risco'), [['', 'Tudo'], ['todos', `Só segurança (${doRisco('todos')})`], ...dados.riscos.map(([k, n]) => [k, `${n} (${doRisco(k)})`])], risco);
	op($('#pt-origem'), [['', 'Todas as origens'], ...Object.entries(dados.origens).map(([k, n]) => [k, `${n} (${quantos('origem', k)})`])], origem);
	op($('#pt-grav'), [['', 'Todas'], ...GRAVS.map(([k, n]) => [k, `${n} (${quantos('grav', k)})`])], grav);
	const areas = [...new Set([...doEstado.map((p) => p.area || 'Sem área'), ...(area ? [area] : [])])].sort((a, b) => a.localeCompare(b, 'pt'));
	op($('#pt-area'), [['', 'Todas as áreas'], ...areas.map((a) => [a, `${a} (${quantos('area', a)})`])], area);
	$('#pt-erros').replaceChildren(...Object.entries(dados.erros).map(([o, e]) => el('p', { class: 'pt-reaberto' }, `Não consegui ler «${dados.origens[o]}»: ${e}. Os pontos dessa origem ficaram como estavam.`)));

	const xs = filtrar(dados.pontos, { estado, risco, origem, grav, area, busca });
	const visiveis = new Set(xs.map((p) => p.id));
	for (const id of marcados) if (!visiveis.has(id)) marcados.delete(id); // nunca se decide sobre o que não se está a ver
	barra();
	const vazio = { abertos: 'Nada em aberto. Bom trabalho!', ver: 'Nada por ver.', corrigir: 'Ainda não confirmaste nenhum ponto. Abre um e escolhe «É para corrigir».', nao: 'Nenhum ponto marcado como não sendo problema.', corrigido: 'Ainda nenhum. Um ponto passa para aqui sozinho, quando deixa de ser encontrado.' };
	$('#pt-lista').replaceChildren(...(xs.length ? GRAVS.map(([g, nome]) => {
		const ys = xs.filter((p) => p.grav === g);
		return ys.length ? el('section', { class: 'dg-grav' }, el('h2', {}, `${nome} (${num(ys.length)})`), [...new Set(ys.map((p) => p.grupo))].map((n) => grupo(`${g}|${n}`, n, g, ys.filter((p) => p.grupo === n)))) : null;
	}).filter(Boolean) : [el('p', { class: 'dica' }, risco || origem || grav || area || busca ? 'Nada com estes filtros.' : vazio[estado])]));
}

// ------------------------------------------------------------------ ações
async function anotar(p) {
	const t = await ctx.pedirTexto('Nota', p.nota || '', 'Uma nota tua sobre este ponto. Para a tirar, escreve só um hífen (-).', 500);
	if (!t) return;
	try {
		await ctx.api('POST', 'pontosDecidir', { ids: [p.id], nota: t === '-' ? '' : t });
		await carregar();
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}
async function passar(ids) {
	try {
		ultima = await ctx.api('POST', 'pontosPassagem', { ids });
		$('#pt-passagem').hidden = false;
		$('#pt-passagem-texto').textContent = ultima.texto;
		$('#pt-passagem-dica').textContent = `Guardada em ${ultima.caminho}.${ultima.cortados ? ` Vão os primeiros 60; ficaram ${ultima.cortados} de fora, para uma próxima.` : ''}`;
		$('#pt-passagem').scrollIntoView({ behavior: 'smooth', block: 'start' });
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}
const copiar = (txt, msg) => navigator.clipboard?.writeText(txt).then(() => ctx.toast(msg, 'info'), () => ctx.toast('Não deu para copiar: seleciona o texto à mão.', 'erro'));

async function carregar(atualizar = false) {
	if (aCarregar) return;
	aCarregar = true;
	$('#pt-atualizar').disabled = true;
	if (!dados) $('#pt-lista').replaceChildren(ctx.el('p', { class: 'dica' }, 'A juntar os pontos de todas as páginas… na primeira vez pode levar uns 10 segundos.'));
	try {
		dados = await ctx.api('GET', 'pontos', undefined, atualizar ? { atualizar: 1 } : undefined);
		desenhar();
		if (atualizar) ctx.toast('Tudo lido de novo.', 'info');
	} catch (e) {
		if (!dados) $('#pt-lista').replaceChildren(ctx.el('p', {}, 'Não foi possível juntar os pontos.'), ctx.el('p', { class: 'dica' }, e.message));
		else ctx.toast(e.message, 'erro');
	} finally {
		aCarregar = false;
		$('#pt-atualizar').disabled = false;
	}
}

/** Abre já filtrado por um risco (vindo da página Segurança). */
export function destino(r) {
	[estado, risco, origem, grav, area, busca] = ['abertos', r || '', '', '', '', ''];
	if ($('#pt-busca')) $('#pt-busca').value = '';
}

export function abrir(c) {
	ctx = c;
	if (!preparado) {
		preparado = true;
		$('#pt-atualizar').addEventListener('click', () => carregar(true));
		for (const b of document.querySelectorAll('#pt-estado button')) b.addEventListener('click', () => ((estado = b.dataset.v), desenhar()));
		$('#pt-risco').addEventListener('change', (e) => ((risco = e.target.value), desenhar()));
		$('#pt-origem').addEventListener('change', (e) => ((origem = e.target.value), desenhar()));
		$('#pt-grav').addEventListener('change', (e) => ((grav = e.target.value), desenhar()));
		$('#pt-area').addEventListener('change', (e) => ((area = e.target.value), desenhar()));
		$('#pt-busca').addEventListener('input', (e) => ((busca = e.target.value), dados && desenhar()));
		for (const b of document.querySelectorAll('#pt-barra [data-e]')) b.addEventListener('click', async () => {
			if (!(await decidir(ctx, [...marcados], b.dataset.e))) return;
			marcados.clear();
			carregar();
		});
		$('#pt-barra-passar').addEventListener('click', () => passar([...marcados]));
		$('#pt-barra-limpar').addEventListener('click', () => (marcados.clear(), desenhar()));
		$('#pt-passagem-fechar').addEventListener('click', () => ($('#pt-passagem').hidden = true));
		$('#pt-passagem-copiar').addEventListener('click', () => ultima && copiar(ultima.texto, 'Texto copiado.'));
		$('#pt-passagem-pedido').addEventListener('click', () => ultima && copiar(`Lê ${ultima.caminho} e trata dos pontos pela ordem indicada, seguindo as regras do projeto.`, 'Pedido copiado: cola-o na conversa do projeto.'));
	}
	if (dados) desenhar(); // já com o filtro pedido, enquanto se lê de novo
	carregar();
}
