// Separador "Git e IA": ficheiros por commitar e as conversas de IA que lhes mexeram.
// Tudo entra no DOM por textContent (via el()), nunca innerHTML.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let ctx = null;
let dados = null;
let filtro = '';
let sessaoSel = null; // chave da conversa escolhida (filtra os ficheiros)
let aCarregar = false;

const FONTE = { claude: 'Claude Code', codex: 'Codex' };
const ESTADO = {
	M: 'alterado',
	A: 'adicionado',
	D: 'apagado',
	R: 'renomeado',
	C: 'copiado',
	T: 'tipo mudou',
};

function nomeSessao(s) {
	return s?.titulo || 'Conversa sem título';
}

function grupoDe(f) {
	if (f.conflito) return 'conflito';
	if (f.novo) return 'novo';
	if (f.staged) return 'staged';
	return 'modificado';
}
const GRUPOS = [
	['conflito', 'Em conflito', 'Resolve estes primeiro: o git está à espera deles.'],
	['staged', 'Staged', 'Prontos para o próximo commit.'],
	['modificado', 'Modificados', 'Alterados, ainda fora do staged.'],
	['novo', 'Novos', 'Ainda não seguidos pelo git.'],
];

function rotuloEstado(f) {
	if (f.conflito) return 'conflito';
	if (f.novo) return f.pasta ? 'pasta nova' : 'novo';
	const x = f.x !== '.' ? ESTADO[f.x] : null;
	const y = f.y !== '.' ? ESTADO[f.y] : null;
	if (x && y && x !== y) return `${x} · ${y}`;
	return x || y || '—';
}

// ------------------------------------------------------------------ desenho
function kpis() {
	const { el, icone } = ctx;
	const fs = dados.ficheiros;
	const comIA = fs.filter((f) => f.sessoes.length).length;
	const ativas = dados.sessoes.filter((s) => s.ativa).length;
	const comPend = dados.sessoes.filter((s) => s.pendentes).length;
	const n = (g) => fs.filter((f) => grupoDe(f) === g).length;
	let sinc = 'sem ramo remoto';
	if (dados.upstream) sinc = !dados.frente && !dados.atras ? `em dia com ${dados.upstream}` : [dados.frente && `${dados.frente} à frente`, dados.atras && `${dados.atras} atrás`].filter(Boolean).join(' · ') + ` de ${dados.upstream}`;
	const kpi = (rot, valor, sub, ic) => el('div', { class: 'kpi' }, el('span', { class: 'rot' }, ic && icone(ic), rot), el('strong', {}, valor), el('small', { title: sub }, sub));
	$('#gitia-kpis').replaceChildren(
		kpi('Ramo', dados.ramo || '(sem ramo)', sinc, 'git'),
		kpi('Por commitar', String(fs.length), `${n('staged')} staged · ${n('modificado')} modificados · ${n('novo')} novos${n('conflito') ? ` · ${n('conflito')} em conflito` : ''}`),
		kpi('Feito com IA', fs.length ? `${comIA} de ${fs.length}` : '—', fs.length ? `${fs.length - comIA} sem conversa (à mão, por script ou mais antigos)` : 'nada por commitar', 'conversa'),
		kpi('Conversas', String(dados.sessoes.length), `${ativas ? `${ativas} ativa${ativas > 1 ? 's' : ''} agora · ` : ''}${comPend} com trabalho por commitar · últimos ${dados.dias || 14} dias`),
	);
}

function chipsSessoes(f) {
	const { el, icone, relativo } = ctx;
	if (!f.sessoes.length) return el('span', { class: 'gitia-mao', title: `Nenhuma conversa dos últimos ${dados.dias || 14} dias o editou com as ferramentas de edição. Pode ter sido à mão, por um script ou numa conversa mais antiga.` }, icone('mao'), 'sem conversa');
	const porChave = new Map(dados.sessoes.map((s) => [s.chave, s]));
	return el(
		'div',
		{ class: 'gitia-chips' },
		f.sessoes.map((x) => {
			const s = porChave.get(x.chave);
			return el(
				'button',
				{ type: 'button', class: `gitia-chip ${s?.fonte || ''} ${sessaoSel === x.chave ? 'sel' : ''}`, title: `${FONTE[s?.fonte] || ''}: ${nomeSessao(s)} — ${relativo(x.quando)}`, onclick: () => escolher(x.chave) },
				el('span', { class: 'gitia-ponto' }),
				el('span', { class: 'gitia-chip-txt' }, nomeSessao(s)),
			);
		}),
	);
}

function ficheiros() {
	const { el, icone, relativo } = ctx;
	let lista = dados.ficheiros;
	if (filtro === 'ia') lista = lista.filter((f) => f.sessoes.length);
	else if (filtro === 'mao') lista = lista.filter((f) => !f.sessoes.length);
	else if (filtro === 'varias') lista = lista.filter((f) => f.varias);
	if (sessaoSel) lista = lista.filter((f) => f.sessoes.some((s) => s.chave === sessaoSel));

	const s = sessaoSel && dados.sessoes.find((x) => x.chave === sessaoSel);
	$('#gitia-sel').replaceChildren(
		s &&
			el(
				'div',
				{ class: 'gitia-selecao' },
				icone('conversa'),
				el('span', {}, 'Só os ficheiros de ', el('strong', {}, nomeSessao(s))),
				el('button', { type: 'button', class: 'bt pequeno fantasma', 'aria-label': 'Mostrar todos os ficheiros', onclick: () => escolher(null) }, icone('fechar'), 'Ver todos'),
			),
	);

	if (!dados.ficheiros.length) {
		$('#gitia-ficheiros').replaceChildren(el('p', { class: 'vazio' }, 'Tudo commitado. A árvore de trabalho está limpa.'));
		return;
	}
	if (!lista.length) {
		$('#gitia-ficheiros').replaceChildren(el('p', { class: 'vazio' }, 'Nenhum ficheiro com este filtro.'));
		return;
	}
	const blocos = [];
	for (const [g, titulo, dica] of GRUPOS) {
		const doGrupo = lista.filter((f) => grupoDe(f) === g);
		if (!doGrupo.length) continue;
		blocos.push(
			el(
				'div',
				{ class: `gitia-grupo ${g}` },
				el('h3', {}, titulo, el('span', { class: 'etq' }, String(doGrupo.length)), el('small', {}, dica)),
				el(
					'ul',
					{ class: 'gitia-lista' },
					doGrupo.map((f) => {
						const partes = f.caminho.replace(/\/$/, '').split('/');
						const nome = partes.pop() + (f.pasta ? '/' : '');
						return el(
							'li',
							{ class: f.varias ? 'varias' : '' },
							el(
								'div',
								{ class: 'gitia-fich' },
								el('span', { class: 'gitia-nome', title: f.antigo ? `${f.antigo} → ${f.caminho}` : f.caminho }, nome),
								el('span', { class: 'gitia-pasta' }, partes.join('/')),
							),
							el('span', { class: 'gitia-est' }, rotuloEstado(f)),
							el('span', { class: 'gitia-linhas' }, f.mais || f.menos ? [el('span', { class: 'mais' }, `+${f.mais}`), ' ', el('span', { class: 'menos' }, `−${f.menos}`)] : ''),
							chipsSessoes(f),
							el('span', { class: 'gitia-quando', title: f.mudou ? new Date(f.mudou).toLocaleString('pt-PT') : '' }, f.mudou ? relativo(f.mudou) : ''),
						);
					}),
				),
			),
		);
	}
	const varias = dados.ficheiros.filter((f) => f.varias).length;
	$('#gitia-ficheiros').replaceChildren(
		varias && filtro !== 'varias' && !sessaoSel
			? el('p', { class: 'avisos-no' }, icone('dica'), el('span', {}, `${varias} ficheiro${varias > 1 ? 's foram mexidos' : ' foi mexido'} por mais de uma conversa. Vale a pena rever ${varias > 1 ? 'esses' : 'esse'} antes do commit.`))
			: null,
		blocos,
	);
}

function sessoes() {
	const { el, icone, relativo, toast } = ctx;
	const todas = $('#gitia-todas').checked;
	let lista = dados.sessoes;
	if (!todas) lista = lista.filter((s) => s.ativa || s.pendentes || s.chave === sessaoSel);
	if (!dados.sessoes.length) {
		$('#gitia-sessoes').replaceChildren(el('p', { class: 'vazio' }, dados.iaDesligada ? 'A leitura das conversas está desligada (ia.ativo).' : 'Nenhuma conversa de IA nesta pasta nos últimos dias.'));
	} else if (!lista.length) {
		$('#gitia-sessoes').replaceChildren(el('p', { class: 'vazio' }, 'Nenhuma conversa com trabalho por commitar. Liga «Todas» para ver as restantes.'));
	} else {
		$('#gitia-sessoes').replaceChildren(
			el(
				'ul',
				{ class: 'gitia-sessoes' },
				lista.map((s) =>
					el(
						'li',
						{ class: `${s.fonte} ${sessaoSel === s.chave ? 'sel' : ''}` },
						el(
							'button',
							{ type: 'button', class: 'gitia-sessao', onclick: () => escolher(sessaoSel === s.chave ? null : s.chave), 'aria-pressed': String(sessaoSel === s.chave) },
							el('span', { class: 'gitia-sessao-cab' }, el('span', { class: 'gitia-ponto' }), el('span', { class: 'gitia-fonte' }, FONTE[s.fonte] || s.fonte), s.ativa && el('span', { class: 'etq ok' }, 'ativa agora'), s.ramo && s.ramo !== dados.ramo && el('span', { class: 'etq aviso', title: 'Esta conversa trabalhou noutro ramo' }, s.ramo)),
							el('strong', {}, nomeSessao(s)),
							el('small', {}, relativo(s.ultima), ' · ', s.pendentes ? `${s.pendentes} por commitar` : 'nada por commitar', s.ficheiros.length > s.pendentes ? ` · ${s.ficheiros.length} editados no total` : ''),
						),
						s.retomar &&
							el(
								'button',
								{ type: 'button', class: 'bt pequeno fantasma gitia-retomar', title: `Copiar: ${s.retomar}`, 'aria-label': 'Copiar o comando para retomar esta conversa', onclick: () => navigator.clipboard?.writeText(s.retomar).then(() => toast('Comando para retomar copiado.', 'info')) },
								icone('copiar'),
							),
					),
				),
			),
		);
	}
	$('#gitia-fontes').textContent = dados.fontes?.length
		? 'Lido de: ' + dados.fontes.map((f) => `${FONTE[f.tipo] || f.tipo} (${f.existe ? `${f.sessoes} registo${f.sessoes === 1 ? '' : 's'}` : 'pasta não encontrada'})`).join(' · ') + '. Só título, pasta, ramo, horas e caminhos: o texto das conversas nunca é lido para o painel.'
		: '';
}

function desenhar() {
	if (!dados) return;
	if (dados.semRepo) {
		$('#gitia-kpis').replaceChildren();
		$('#gitia-ficheiros').replaceChildren(ctx.el('p', { class: 'vazio' }, `Esta pasta ainda não é um repositório git. Aponta "codigo.repo" para a pasta certa no Avançado. (${dados.erro || ''})`));
		$('#gitia-sessoes').replaceChildren();
		return;
	}
	kpis();
	ficheiros();
	sessoes();
}

function escolher(chave) {
	sessaoSel = chave;
	ficheiros();
	sessoes();
}

async function carregar(manual) {
	if (aCarregar) return;
	aCarregar = true;
	$('#gitia-atualizar').disabled = true;
	try {
		dados = await ctx.api('GET', 'git');
		if (sessaoSel && !dados.sessoes?.some((s) => s.chave === sessaoSel)) sessaoSel = null;
		desenhar();
		if (manual) ctx.toast('Estado do git atualizado.', 'info', 2500);
	} catch (e) {
		ctx.toast(`Não consegui ler o git: ${e.message}`, 'erro');
	} finally {
		aCarregar = false;
		$('#gitia-atualizar').disabled = false;
	}
}

// ------------------------------------------------------------------ plano de commits
let plano = null; // { grupos:[{id, mensagem, ficheiros:[...]}], decidir:[...], staged }

const aspas = (s) => `"${String(s).replace(/["`$]/g, '')}"`;
function comandos(g) {
	if (!g.ficheiros.length) return '';
	return `git add -- ${g.ficheiros.map((f) => aspas(f.caminho)).join(' ')}\ngit commit -m ${aspas(g.mensagem)}`;
}
function copiar(txt, msg) {
	navigator.clipboard?.writeText(txt).then(
		() => ctx.toast(msg, 'info', 2500),
		() => ctx.toast('O navegador não deixou copiar.', 'erro'),
	);
}

function moverPara(caminho, destinoId) {
	let f = null;
	for (const g of plano.grupos) {
		const i = g.ficheiros.findIndex((x) => x.caminho === caminho);
		if (i >= 0) f = g.ficheiros.splice(i, 1)[0];
	}
	const i = plano.decidir.findIndex((x) => x.caminho === caminho);
	if (i >= 0) f = plano.decidir.splice(i, 1)[0];
	if (!f) return;
	if (destinoId === '_decidir') plano.decidir.push(f);
	else plano.grupos.find((g) => g.id === destinoId)?.ficheiros.push({ ...f, motivo: 'movido por ti' });
	desenharPlano();
}

function seletorGrupo(f, atual) {
	const { el } = ctx;
	const opcoes = [el('option', { value: '_decidir' }, 'A decidir')];
	plano.grupos.forEach((g, i) => opcoes.push(el('option', { value: g.id }, `${i + 1}. ${g.mensagem.slice(0, 60)}`)));
	const s = el('select', { class: 'gitia-mover', 'aria-label': `Grupo de ${f.caminho}`, onchange: (e) => moverPara(f.caminho, e.target.value) }, opcoes);
	s.value = atual;
	return s;
}

function linhaFicheiro(f, atual) {
	const { el } = ctx;
	return el(
		'li',
		{},
		el('div', { class: 'gitia-fich' }, el('span', { class: 'gitia-nome', title: f.caminho }, f.caminho), el('span', { class: 'gitia-pasta gitia-motivo' }, f.motivo)),
		el('span', { class: 'gitia-linhas' }, f.mais || f.menos ? [el('span', { class: 'mais' }, `+${f.mais}`), ' ', el('span', { class: 'menos' }, `−${f.menos}`)] : f.estado === 'novo' ? 'novo' : ''),
		seletorGrupo(f, atual),
	);
}

function desenharPlano() {
	const { el, icone } = ctx;
	const corpo = $('#gitia-plano-corpo');
	if (!plano) return;
	if (!plano.grupos.some((g) => g.ficheiros.length) && !plano.decidir.length) {
		corpo.replaceChildren(el('p', { class: 'vazio' }, 'Nada por commitar.'));
		return;
	}
	const porId = new Map(plano.grupos.map((g, i) => [g.id, i + 1]));
	corpo.replaceChildren(
		plano.staged
			? el('p', { class: 'avisos-no' }, icone('dica'), el('span', {}, `Já há ${plano.staged} ficheiro${plano.staged > 1 ? 's' : ''} em staged: entram no primeiro commit que fizeres. Se não for isso que queres, corre antes `, el('code', {}, 'git restore --staged .'), '.'))
			: null,
		plano.decidir.length
			? el(
					'div',
					{ class: 'gitia-grupo-plano decidir' },
					el('h3', {}, icone('alerta'), 'A decidir', el('span', { class: 'etq aviso' }, String(plano.decidir.length)), el('small', {}, 'Mexidos por mais de uma conversa ou em conflito: escolhe o grupo de cada um.')),
					el('ul', { class: 'gitia-lista' }, plano.decidir.map((f) => linhaFicheiro(f, '_decidir'))),
				)
			: null,
		plano.grupos
			.filter((g) => g.ficheiros.length)
			.map((g) => {
				const n = porId.get(g.id);
				const sessao = g.sessao && dados?.sessoes?.find((s) => s.chave === g.sessao);
				return el(
					'div',
					{ class: `gitia-grupo-plano ${g.fonte || ''}` },
					el(
						'div',
						{ class: 'gitia-plano-cab' },
						el('span', { class: 'gitia-num' }, String(n)),
						el('input', { type: 'text', class: 'gitia-msg', value: g.mensagem, maxLength: 120, 'aria-label': `Mensagem do commit ${n}`, oninput: (e) => (g.mensagem = e.target.value.replace(/["`$]/g, "'")) }),
						el('button', { type: 'button', class: 'bt pequeno', onclick: () => copiar(comandos(g), `Comandos do commit ${n} copiados.`) }, icone('copiar'), 'Copiar'),
					),
					el(
						'p',
						{ class: 'gitia-plano-sub' },
						g.sessao ? [el('span', { class: 'gitia-ponto' }), nomeSessao(sessao || { titulo: g.titulo }), ' · '] : 'Sem conversa · ',
						`${g.ficheiros.length} ficheiro${g.ficheiros.length > 1 ? 's' : ''}`,
						g.depende.length ? ` · depois de ${g.depende.map((d) => porId.get(d)).filter(Boolean).map((x) => `#${x}`).join(', ')}` : '',
					),
					el('ul', { class: 'gitia-lista' }, g.ficheiros.map((f) => linhaFicheiro(f, g.id))),
				);
			}),
	);
}

async function proporCommits() {
	const b = $('#gitia-propor');
	b.disabled = true;
	try {
		plano = await ctx.api('GET', 'gitCommits');
		if (plano.semRepo) return ctx.toast('Esta pasta ainda não é um repositório git.', 'info');
		$('#gitia-plano').hidden = false;
		desenharPlano();
		$('#gitia-plano').scrollIntoView({ behavior: 'smooth', block: 'start' });
	} catch (e) {
		ctx.toast(`Não consegui preparar o plano: ${e.message}`, 'erro');
	} finally {
		b.disabled = false;
	}
}

let ligado = false;
let largar = null; // desliga dos avisos ao sair da página
export function abrir(c) {
	ctx = c;
	if (!ligado) {
		ligado = true;
		$('#gitia-atualizar').addEventListener('click', () => carregar(true));
		$('#gitia-propor').addEventListener('click', proporCommits);
		$('#gitia-fechar-plano').addEventListener('click', () => {
			$('#gitia-plano').hidden = true;
			plano = null;
		});
		$('#gitia-copiar-tudo').addEventListener('click', () => {
			const tudo = plano.grupos.filter((g) => g.ficheiros.length).map(comandos).join('\n\n');
			copiar(tudo, `${plano.grupos.filter((g) => g.ficheiros.length).length} commits copiados, pela ordem proposta.`);
			if (plano.decidir.length) ctx.toast(`${plano.decidir.length} ficheiro(s) a decidir ficaram de fora.`, 'info');
		});
		$('#gitia-todas').addEventListener('change', sessoes);
		$$('#gitia-filtro button').forEach((b) =>
			b.addEventListener('click', () => {
				filtro = b.dataset.v;
				$$('#gitia-filtro button').forEach((x) => x.classList.toggle('ativo', x === b));
				ficheiros();
			}),
		);
	}
	// sem relógio: recarrega quando o git ou as conversas de IA mudam (avisos do servidor)
	largar?.();
	largar = ctx.aoAviso((a) => ['git', 'ia', 'visivel', 'religado'].includes(a.tipo) && carregar());
	carregar();
}

export function pausar() {
	largar?.();
	largar = null;
}
