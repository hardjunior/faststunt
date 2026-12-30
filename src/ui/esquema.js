// Página "Esquema": um grafo que explica (schemas ↔ tabelas com diferenças),
// um painel em linguagem simples por ponto, um percurso guiado pela ordem de
// resolução e a passagem a um chat do projeto. Só leitura.
let ctx = null;
let dados = null;
let ligado = false;
let selecionado = null;
let percurso = false;
let busca = '';
const escondidos = new Set();

const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';

// classe -> [nome, cor (variável CSS), descrição curta]
const CLASSES = {
	coluna: ['Coluna em falta', 'var(--erro)', 'existe num schema e falta noutro'],
	tipo: ['Tipo diferente', 'var(--es-tipo)', 'a mesma coluna com definições diferentes'],
	vista: ['Vista com schemas alheios', 'var(--info)', 'lê dados de outra empresa'],
	usada: ['Só nalguns schemas · usada', 'var(--aviso)', 'o código usa-a: falta criar nos outros?'],
	parecida: ['Só nalguns schemas · versão nova', 'var(--primaria)', 'o código usa o mesmo nome sem prefixo'],
	legado: ['Só nalguns schemas · sem uso', 'var(--es-legado)', 'nenhuma classe a usa: provável legado'],
};
const classe = (p) => p.classe || p.tipo;
const nomePonto = (p) => (p.coluna ? `${p.tabela}.${p.coluna}` : p.tabela);

function s(tag, attrs = {}, ...kids) {
	const e = document.createElementNS(NS, tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v == null || v === false) continue;
		if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
		else e.setAttribute(k, v);
	}
	for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
	return e;
}

/** Correspondência aproximada: as letras da pesquisa aparecem por ordem no nome. */
export function casa(nome, q) {
	if (!q) return true;
	const n = nome.toLowerCase();
	if (n.includes(q)) return true;
	let i = 0;
	for (const c of n) if (c === q[i]) i++;
	return i === q.length;
}

const visiveis = () => (dados?.pontos || []).filter((p) => !escondidos.has(classe(p)) && casa(nomePonto(p), busca));

// ------------------------------------------------------------------ carregar
async function carregar(atualizar = false) {
	const palco = $('#es-palco');
	if (!dados) palco.replaceChildren(ctx.el('p', { class: 'dica es-vazio' }, 'A conferir os schemas… pode levar uns segundos.'));
	$('#es-atualizar').disabled = true;
	try {
		const r = await ctx.api('GET', 'esquema', undefined, atualizar ? { atualizar: 1 } : undefined);
		if (r.semComando) return semComando(r.ficheiro);
		if (r.erro) {
			dados = null;
			return palco.replaceChildren(ctx.el('div', { class: 'es-vazio' }, ctx.el('p', {}, 'Não foi possível ler o esquema.'), ctx.el('pre', { class: 'es-erro' }, r.erro), ctx.el('p', { class: 'dica' }, 'Confirma que a base de dados está ligada (página Docker) e tenta de novo.')));
		}
		dados = r;
		if (selecionado && !dados.pontos.some((p) => p.id === selecionado)) selecionado = null;
		desenharTudo();
		if (atualizar) ctx.toast('Esquema conferido de novo.', 'info');
	} catch (e) {
		ctx.toast(e.message, 'erro');
	} finally {
		$('#es-atualizar').disabled = false;
	}
}

function semComando(ficheiro) {
	dados = null;
	$('#es-kpis').replaceChildren();
	$('#es-legenda').replaceChildren();
	$('#es-lado').replaceChildren();
	$('#es-palco').replaceChildren(
		ctx.el(
			'div',
			{ class: 'es-vazio' },
			ctx.el('p', {}, 'Esta página ainda não sabe como ler o esquema deste projeto.'),
			ctx.el('p', { class: 'dica' }, `Acrescenta "esquema.comando" em ${ficheiro}: um comando só de leitura que devolva JSON com os âmbitos, as colunas em falta, os tipos diferentes e as tabelas que só existem nalguns schemas. Ver docs/esquema.md.`),
		),
	);
}

function desenharTudo() {
	desenharKpis();
	desenharLegenda();
	desenharGrafo();
	desenharLado();
}

function desenharKpis() {
	const c = dados.conta;
	const n = (k) => c[k] || 0;
	const fix = dados.pontos.filter((p) => p.fix.length).length;
	const kpi = (rot, valor, sub, ic) => ctx.el('div', { class: 'kpi' }, ctx.el('span', { class: 'rot' }, ic && ctx.icone(ic), rot), ctx.el('strong', {}, valor), ctx.el('small', { title: sub }, sub));
	$('#es-kpis').replaceChildren(
		kpi('Por resolver', dados.pontos.length ? String(dados.pontos.length) : 'Tudo alinhado', dados.pontos.length ? 'pela ordem do percurso guiado' : 'os schemas estão iguais', 'esquema'),
		kpi('Colunas e tipos', String(n('coluna') + n('tipo')), fix ? `${fix} com correção automática (schema:fix)` : 'nada para o schema:fix', 'ferramenta'),
		kpi('Tabelas só nalguns schemas', String(n('usada') + n('parecida') + n('legado')), `${n('usada')} usadas · ${n('parecida')} com versão nova · ${n('legado')} sem uso`, 'mapa'),
		kpi('Conferido', ctx.relativo(Math.min(Date.parse(dados.lido) || Date.now(), Date.now() - 1000)), dados.comGrafo ? 'cruzado com o Mapa do projeto' : 'sem o Mapa: indexa o código para ver quem usa cada tabela', 'atualizar'),
	);
}

function desenharLegenda() {
	const chips = Object.entries(CLASSES)
		.filter(([k]) => dados.conta[k])
		.map(([k, [nome, cor, desc]]) =>
			ctx.el(
				'button',
				{ type: 'button', class: `es-chip ${escondidos.has(k) ? 'fora' : ''}`, 'aria-pressed': String(!escondidos.has(k)), title: `${desc} · clica para ${escondidos.has(k) ? 'mostrar' : 'esconder'}`, onclick: () => (escondidos.has(k) ? escondidos.delete(k) : escondidos.add(k), desenharLegenda(), aplicarFiltro()) },
				ctx.el('span', { class: `es-bola es-c-${k}`, style: { '--cor': cor } }),
				nome,
				ctx.el('b', {}, String(dados.conta[k])),
			),
		);
	$('#es-legenda').replaceChildren(...chips);
}

// ------------------------------------------------------------------ grafo
const PILULA = { w: 176, h: 28, gx: 8, gy: 8 };

/** Posições: por âmbito, schemas numa linha e as tabelas em ilhas por baixo dos schemas onde existem. */
export function disposicao(ambitos, pontos, larguraMax = 760) {
	const faixas = [];
	let y = 0;
	let largura = 0;
	for (const a of ambitos) {
		const meus = pontos.filter((p) => p.ambito === a.ambito);
		const W0 = Math.max(larguraMax, a.schemas.length * 200);
		const maxCols = Math.max(1, Math.floor((W0 - 32 + PILULA.gx) / (PILULA.w + PILULA.gx)));
		const sx = new Map(a.schemas.map((sc, i) => [sc, (W0 * (i + 0.5)) / a.schemas.length]));
		const ilhas = new Map();
		for (const p of meus) {
			const k = [...p.tem].sort().join('|');
			if (!ilhas.has(k)) ilhas.set(k, []);
			ilhas.get(k).push(p);
		}
		const lista = [...ilhas.entries()].map(([k, ps]) => {
			const xs = ps[0].tem.map((t) => sx.get(t)).filter((v) => v != null);
			const cols = Math.min(maxCols, ps.length > 12 ? 4 : ps.length > 4 ? 3 : Math.min(ps.length, 2));
			return { k, ps, cols, centro: xs.length ? xs.reduce((s2, v) => s2 + v, 0) / xs.length : W0 / 2, w: cols * PILULA.w + (cols - 1) * PILULA.gx, linhas: Math.ceil(ps.length / cols) };
		});
		lista.sort((x2, y2) => x2.centro - y2.centro);
		// não cabe tudo na largura: tira colunas à ilha mais larga (fica mais alta, sem rolar de lado)
		const total = () => lista.reduce((t, il) => t + il.w, 0) + (lista.length - 1) * 32 + 32;
		for (let maior; total() > W0 && (maior = [...lista].sort((x2, y2) => y2.cols - x2.cols)[0]).cols > 1; ) {
			maior.cols--;
			maior.w = maior.cols * PILULA.w + (maior.cols - 1) * PILULA.gx;
			maior.linhas = Math.ceil(maior.ps.length / maior.cols);
		}
		let fim = 0;
		for (const il of lista) {
			il.x = Math.max(il.centro - il.w / 2, fim ? fim + 32 : 16);
			fim = il.x + il.w;
		}
		// passou da direita: puxa tudo para a esquerda, até onde houver margem
		const excesso = fim - (W0 - 16);
		if (excesso > 0 && lista.length) {
			const d = Math.min(excesso, lista[0].x - 16);
			for (const il of lista) il.x -= d;
			fim -= d;
		}
		const topo = y + 118;
		const nos = [];
		let altura = 0;
		for (const il of lista) {
			il.ps.forEach((p, i) => {
				const c = i % il.cols;
				const l = Math.floor(i / il.cols);
				nos.push({ p, x: il.x + c * (PILULA.w + PILULA.gx), y: topo + l * (PILULA.h + PILULA.gy) });
			});
			altura = Math.max(altura, il.linhas * (PILULA.h + PILULA.gy));
		}
		const W = Math.max(W0, fim + 16);
		faixas.push({ ambito: a.ambito, y, altura: 118 + (altura || 30) + 24, schemas: a.schemas.map((sc) => ({ nome: sc, x: sx.get(sc), y: y + 44 })), nos });
		largura = Math.max(largura, W);
		y += 118 + (altura || 30) + 40;
	}
	return { faixas, largura, altura: Math.max(y, 200) };
}

/** Tira o prefixo comum a todos os schemas (app_loja_norte, app_loja_sul → loja_norte…), até ao primeiro «_». */
export function semPrefixo(nome, faixas) {
	const pre = nome.slice(0, nome.indexOf('_') + 1);
	return pre && faixas.every((f) => f.schemas.every((s) => s.nome.startsWith(pre) && s.nome.length > pre.length)) ? nome.slice(pre.length) : nome;
}
const curto = (t, n = 24) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

function desenharGrafo() {
	const palco = $('#es-palco');
	if (!dados.pontos.length && !dados.ambitos.length) return palco.replaceChildren(ctx.el('p', { class: 'dica es-vazio' }, 'Nada para mostrar.'));
	const d = disposicao(dados.ambitos, dados.pontos, Math.max(520, palco.clientWidth - 18));
	const svg = s('svg', { class: 'es-svg', width: d.largura, height: d.altura, viewBox: `0 0 ${d.largura} ${d.altura}`, role: 'group', 'aria-label': 'Grafo: schemas em cima, tabelas com diferenças por baixo, ligadas aos schemas onde existem' });
	const gLig = s('g', { class: 'es-ligs' });
	const gNos = s('g');
	svg.append(gLig, gNos);
	for (const f of d.faixas) {
		gNos.append(s('text', { x: 16, y: f.y + 16, class: 'es-faixa' }, `Âmbito ${f.ambito}`));
		const pos = new Map(f.schemas.map((sc) => [sc.nome, sc]));
		for (const sc of f.schemas) {
			gNos.append(
				s('g', { class: 'es-schema', 'data-schema': sc.nome }, s('circle', { cx: sc.x, cy: sc.y, r: 20 }), s('text', { x: sc.x, y: sc.y + 38, 'text-anchor': 'middle' }, semPrefixo(sc.nome, d.faixas)), s('title', {}, sc.nome)),
			);
		}
		if (!f.nos.length) gNos.append(s('text', { x: 16, y: f.y + 132, class: 'es-ok' }, '✓ Tudo alinhado neste âmbito'));
		for (const n of f.nos) {
			const p = n.p;
			const k = classe(p);
			const cx = n.x + PILULA.w / 2;
			for (const sc of p.tem) {
				const o = pos.get(sc);
				if (o) gLig.append(s('path', { d: `M${cx},${n.y} C${cx},${n.y - 40} ${o.x},${o.y + 60} ${o.x},${o.y + 20}`, class: 'es-lig', 'data-de': p.id }));
			}
			for (const sc of p.falta) {
				const o = pos.get(sc);
				if (o) gLig.append(s('path', { d: `M${cx},${n.y} C${cx},${n.y - 40} ${o.x},${o.y + 60} ${o.x},${o.y + 20}`, class: 'es-lig falta', 'data-de': p.id }));
			}
			const g = s(
				'g',
				{
					class: `es-no es-c-${k}`,
					'data-id': p.id,
					tabindex: 0,
					role: 'button',
					'aria-label': `${nomePonto(p)}: ${CLASSES[k][0]}`,
					onclick: () => selecionar(p.id),
					onkeydown: (e) => {
						if (e.key === 'Enter' || e.key === ' ') {
							e.preventDefault();
							selecionar(p.id);
						}
					},
					onmouseenter: () => realcar(p.id, true),
					onmouseleave: () => realcar(p.id, false),
				},
				s('rect', { x: n.x, y: n.y, width: PILULA.w, height: PILULA.h, rx: 8 }),
				s('rect', { x: n.x, y: n.y, width: 5, height: PILULA.h, rx: 2, class: 'es-barra' }),
				s('text', { x: n.x + 14, y: n.y + 18 }, curto(nomePonto(p))),
				s('title', {}, `${nomePonto(p)} — ${CLASSES[k][0]}`),
			);
			gNos.append(g);
		}
	}
	palco.replaceChildren(svg);
	aplicarFiltro();
	if (selecionado) marcar(selecionado);
}

function realcar(id, sim) {
	for (const l of document.querySelectorAll(`.es-lig[data-de="${CSS.escape(id)}"]`)) l.classList.toggle('quente', sim || id === selecionado);
}

function aplicarFiltro() {
	if (!dados) return;
	const vis = new Set(visiveis().map((p) => p.id));
	for (const g of document.querySelectorAll('.es-no')) g.classList.toggle('apagado', !vis.has(g.dataset.id));
	for (const l of document.querySelectorAll('.es-lig')) l.classList.toggle('apagado', !vis.has(l.dataset.de));
}

function marcar(id) {
	for (const g of document.querySelectorAll('.es-no.sel')) g.classList.remove('sel');
	for (const l of document.querySelectorAll('.es-lig.quente')) l.classList.remove('quente');
	const g = document.querySelector(`.es-no[data-id="${CSS.escape(id)}"]`);
	if (!g) return;
	g.classList.add('sel');
	realcar(id, true);
	g.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
}

function selecionar(id) {
	selecionado = id;
	marcar(id);
	desenharLado();
}

// ------------------------------------------------------------------ painel lateral
function desenharLado() {
	const lado = $('#es-lado');
	const el = ctx.el;
	const p = dados?.pontos.find((x) => x.id === selecionado);
	if (!p) {
		const vazio = !dados?.pontos.length;
		return lado.replaceChildren(
			el('h3', {}, vazio ? 'Tudo alinhado' : 'Como ler o grafo'),
			vazio
				? el('p', {}, 'Os schemas têm as mesmas tabelas e colunas. Bom trabalho! Volta aqui depois de uma migration para conferir.')
				: [
						el('p', {}, 'Em cima estão os schemas de cada âmbito. Por baixo, cada tabela ou coluna que ainda não está igual em todos, ligada aos schemas onde existe. Ao escolher uma, as linhas tracejadas mostram onde falta.'),
						el('p', { class: 'dica' }, 'As cores dizem o tipo de ponto (ver a legenda). O percurso guiado passa por todos, pela ordem em que vale a pena resolver: primeiro colunas, depois tipos, por fim as tabelas.'),
						el('button', { type: 'button', class: 'bt primario', onclick: () => irPasso(0) }, ctx.icone('caminho'), 'Começar o percurso'),
					],
		);
	}
	const k = classe(p);
	const lista = visiveis();
	const i = lista.findIndex((x) => x.id === p.id);
	const quem = p.uso.exato;
	// «para que serve», escrito na página Entender para o model (ou a classe) que usa a tabela
	const comTexto = [...quem, ...(p.uso.parecida?.por || [])].filter((u) => u.resumo);
	const serve = comTexto.find((u) => u.tipo === 'model') || comTexto[0];
	lado.replaceChildren(
		percurso && i >= 0
			? el(
					'div',
					{ class: 'es-passo' },
					el('span', {}, `Passo ${i + 1} de ${lista.length}`),
					el('div', { class: 'acoes' }, el('button', { type: 'button', class: 'bt pequeno', disabled: i === 0, onclick: () => irPasso(i - 1) }, 'Anterior'), el('button', { type: 'button', class: 'bt pequeno primario', disabled: i === lista.length - 1, onclick: () => irPasso(i + 1) }, 'Seguinte')),
				)
			: null,
		el('div', { class: 'es-etqs' }, el('span', { class: `es-etq es-c-${k}` }, el('span', { class: 'es-bola' }), CLASSES[k][0]), el('span', { class: 'es-etq' }, `âmbito ${p.ambito}`)),
		el('h3', { class: 'es-titulo' }, nomePonto(p)),
		el('h4', {}, 'O que se passa'),
		el('p', {}, p.explicar),
		el(
			'ul',
			{ class: 'es-onde' },
			p.tem.map((x) => el('li', { class: 'tem' }, el('span', { 'aria-hidden': 'true' }, '✓'), x, el('small', {}, ' tem'))),
			p.falta.map((x) => el('li', { class: 'falta' }, el('span', { 'aria-hidden': 'true' }, '✗'), x, el('small', {}, ' falta'))),
		),
		p.assinaturas ? el('div', { class: 'es-assin' }, Object.entries(p.assinaturas).map(([sc, a]) => el('div', {}, el('small', {}, sc), el('code', {}, a)))) : null,
		serve ? [el('h4', {}, 'Para que serve'), el('p', {}, serve.resumo), el('p', { class: 'dica' }, `Segundo a explicação de ${serve.nome} (página Entender).`)] : null,
		el('h4', {}, 'Quem a usa no código'),
		quem.length
			? el('div', { class: 'es-quem' }, quem.slice(0, 18).map((u) => el('span', { class: 'es-etq', title: u.tipo }, u.nome)), quem.length > 18 ? el('small', {}, ` e mais ${quem.length - 18}`) : null)
			: p.uso.parecida
				? el('p', {}, `Nenhuma classe usa «${p.tabela}», mas ${p.uso.parecida.por.length} usam «${p.uso.parecida.nome}»: `, el('span', { class: 'dica' }, p.uso.parecida.por.slice(0, 6).map((u) => u.nome).join(', ')))
				: el('p', { class: 'dica' }, dados.comGrafo ? 'Nenhuma classe do código analisado. Vale confirmar também no código antigo, fora do grafo.' : 'Sem o Mapa do projeto não dá para saber: indexa o código na página Código e RAG.'),
		el('h4', {}, 'O que se pode fazer'),
		el('p', {}, p.sugestao),
		p.fix.length
			? el(
					'div',
					{ class: 'es-sql' },
					el('pre', {}, p.fix.map((f) => `-- ${f.schema}\n${f.sql}`).join('\n')),
					el('button', { type: 'button', class: 'bt pequeno', onclick: () => copiar(p.fix.map((f) => f.sql).join('\n'), 'SQL copiado. Simula primeiro com o schema:fix.') }, ctx.icone('copiar'), 'Copiar SQL'),
				)
			: null,
		el('div', { class: 'es-lado-acoes' }, el('button', { type: 'button', class: 'bt', onclick: () => passar([p.id]) }, ctx.icone('copiar'), 'Passar só este ao chat'), percurso ? null : el('button', { type: 'button', class: 'bt fantasma', onclick: () => irPasso(Math.max(0, i)) }, ctx.icone('caminho'), 'Percurso a partir daqui')),
	);
}

function irPasso(i) {
	const lista = visiveis();
	if (!lista.length) return ctx.toast('Nada para percorrer com estes filtros.', 'info');
	percurso = true;
	$('#es-percurso').classList.add('ativo');
	selecionar(lista[Math.min(Math.max(i, 0), lista.length - 1)].id);
}

function alternarPercurso() {
	if (percurso) {
		percurso = false;
		$('#es-percurso').classList.remove('ativo');
		desenharLado();
	} else irPasso(0);
}

// ------------------------------------------------------------------ passagem ao chat
let ultimaPassagem = null;

async function passar(ids) {
	if (!dados) return;
	try {
		ultimaPassagem = await ctx.api('POST', 'esquemaPassagem', { ids: ids || [] });
		$('#es-passagem').hidden = false;
		$('#es-passagem-texto').textContent = ultimaPassagem.texto;
		$('#es-passagem-dica').textContent = `Guardada em ${ultimaPassagem.caminho}. Numa conversa do projeto, cola o texto ou usa «Copiar pedido» para pedir que a leia e trate dos pontos.`;
		$('#es-passagem').scrollIntoView({ behavior: 'smooth', block: 'start' });
		ctx.toast(ids?.length ? 'Passagem deste ponto pronta.' : 'Passagem pronta para o chat.', 'ok');
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}

function copiar(txt, msg) {
	navigator.clipboard?.writeText(txt).then(
		() => ctx.toast(msg, 'info'),
		() => ctx.toast('Não deu para copiar: seleciona o texto à mão.', 'erro'),
	);
}

// ------------------------------------------------------------------ entrada
/** Outra página pede para abrir já com este ponto escolhido. */
export function destino(id) {
	selecionado = id;
	escondidos.clear();
	busca = '';
	$('#es-busca').value = '';
}

export function abrir(c) {
	ctx = c;
	if (!ligado) {
		ligado = true;
		$('#es-atualizar').addEventListener('click', () => carregar(true));
		$('#es-percurso').addEventListener('click', alternarPercurso);
		$('#es-passar').addEventListener('click', () => passar(null));
		$('#es-fechar-passagem').addEventListener('click', () => ($('#es-passagem').hidden = true));
		$('#es-copiar-texto').addEventListener('click', () => ultimaPassagem && copiar(ultimaPassagem.texto, 'Texto da passagem copiado.'));
		$('#es-copiar-caminho').addEventListener('click', () => ultimaPassagem && copiar(`Lê ${ultimaPassagem.caminho} e trata dos pontos pela ordem indicada, seguindo as regras do projeto.`, 'Pedido copiado: cola-o na conversa do projeto.'));
		$('#es-busca').addEventListener('input', (e) => {
			busca = e.target.value.trim().toLowerCase();
			aplicarFiltro();
		});
	}
	carregar(false);
}
