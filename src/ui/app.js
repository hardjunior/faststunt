// Página de configuração do faststunt. Tudo o que vem do servidor entra no
// DOM por textContent (nunca innerHTML), incluindo caminhos e linhas de log.

const $ = (s) => document.querySelector(s);
const TOKEN_KEY = 'faststunt-token';
const hashTok = new URLSearchParams(location.hash.slice(1)).get('t');
if (hashTok) {
	sessionStorage.setItem(TOKEN_KEY, hashTok);
	history.replaceState(null, '', location.pathname); // tira o código da barra de endereço
}
const token = sessionStorage.getItem(TOKEN_KEY) || '';

let estado = null;
let cfg = null; // cópia editável do config "cru" (o que está no ficheiro)

function el(tag, attrs = {}, ...kids) {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (k === 'class') e.className = v;
		else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
		else if (k in e && typeof v !== 'string') e[k] = v;
		else e.setAttribute(k, v);
	}
	for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
	return e;
}

async function api(method, url, body) {
	const res = await fetch(url, {
		method,
		headers: { 'X-Faststunt-Token': token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
	const j = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(j.erros ? `${j.erro}: ${j.erros.join('; ')}` : j.erro || `HTTP ${res.status}`);
	return j;
}

function aviso(msg, erro = false) {
	const a = $('#aviso');
	a.textContent = msg;
	a.className = erro ? 'aviso erro' : 'aviso';
	a.hidden = false;
	clearTimeout(aviso.t);
	aviso.t = setTimeout(() => (a.hidden = true), erro ? 12000 : 5000);
}

const fmtData = (iso) => (iso ? new Date(iso).toLocaleString('pt-PT') : '—');
const fmtDur = (ms) => (ms == null ? '' : ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60000)} min`);
const SELO = { ok: 'ok', 'sem-alteracoes': 'ok', simulado: 'neutro', ocupado: 'aviso', erro: 'erro' };
const NOME_ESTADO = { ok: 'ok', 'sem-alteracoes': 'sem alterações', simulado: 'simulado', ocupado: 'já estava a correr', erro: 'erro' };

function garantir(o, k, def) {
	if (o[k] === undefined || o[k] === null) o[k] = structuredClone(def);
	return o[k];
}

// ------------------------------------------------------------------ render
function render() {
	const ef = estado.efetiva;
	$('#projeto').textContent = estado.projeto;
	$('#configFile').textContent = estado.configFile;

	const g = estado.grafo;
	$('#r-grafo').textContent = g ? `${g.ficheiros} ficheiros · ${g.rotas} rotas` : 'ainda não gerado';
	$('#r-grafo-quando').textContent = g ? `atualizado ${fmtData(g.atualizado)}` : 'corre "Atualizar grafo"';
	const ub = estado.backup?.ultimoOk;
	$('#r-backup').textContent = ub ? ub.nome : 'nenhum ainda';
	$('#r-backup-quando').textContent = ub ? `${fmtData(ub.quando)} · modo ${ub.modo}` : '';
	const hi = estado.hooks.filter((h) => h.estado === 'instalado').length;
	$('#r-hooks').textContent = `${hi}/${estado.hooks.length} instalados`;
	const ta = estado.tarefas.filter((t) => t.instalada).length;
	$('#r-tarefas').textContent = `${ta} ativa(s)`;

	// backup
	const b = garantir(cfg, 'backup', {});
	const dests = garantir(b, 'destinos', []);
	$('#destinos').replaceChildren(
		...(dests.length ? dests.map((d, i) => el('li', {}, el('span', {}, d), el('button', { type: 'button', class: 'lixo', title: 'Remover destino', onclick: () => { dests.splice(i, 1); rerender(); } }, 'remover'))) : [el('li', {}, el('span', { class: 'ajuda' }, 'Sem destinos: o zip fica só na pasta local. Acrescenta um disco ou o Google Drive.'))]),
	);
	$('#b-local').value = b.local ?? ef.backup.local;
	$('#b-manter').value = b.manter ?? ef.backup.manter;
	$('#b-saltar').checked = b.saltarSemAlteracoes ?? ef.backup.saltarSemAlteracoes;
	$('#b-docker').checked = b.pararDocker ?? ef.backup.pararDocker;
	$('#b-preflight').checked = (b.preflight ?? ef.backup.preflight).ativo;
	$('#b-sync').checked = (b.sync ?? ef.backup.sync).ativo;
	$('#b-espelho').checked = (b.gitEspelho ?? ef.backup.gitEspelho).ativo;
	$('#b-espelho-origem').textContent = (b.gitEspelho ?? ef.backup.gitEspelho).origem || '(sem origem)';
	$('#b-dump').checked = (b.dumpBd ?? ef.backup.dumpBd).ativo;
	$('#b-container').value = (b.dumpBd ?? ef.backup.dumpBd).container || '';

	const itens = garantir(b, 'itens', []);
	$('#n-itens').textContent = itens.length;
	$('#itens').replaceChildren(
		...itens.map((it, i) =>
			el(
				'tr',
				{},
				el('td', {}, el('input', { type: 'text', value: it.origem || '', oninput: (e) => (it.origem = e.target.value) })),
				el('td', {}, el('input', { type: 'text', value: it.destino || '', placeholder: '(raiz do zip)', oninput: (e) => (it.destino = e.target.value || undefined) })),
				el('td', {}, el('input', { type: 'text', value: (it.excluir || []).join(', '), placeholder: 'node_modules, ...', oninput: (e) => (it.excluir = e.target.value.split(',').map((s) => s.trim()).filter(Boolean)) })),
				el('td', {}, el('input', { type: 'checkbox', checked: !!it.opcional, onchange: (e) => (it.opcional = e.target.checked || undefined) })),
				el('td', {}, el('button', { type: 'button', class: 'lixo', onclick: () => { itens.splice(i, 1); rerender(); } }, 'remover')),
			),
		),
	);

	// agendamento
	const ag = garantir(cfg, 'agendamento', {});
	const dias = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
	$('#agendamento').replaceChildren(
		...estado.tarefas.map((t) => {
			const a = garantir(ag, t.chave, structuredClone(ef.agendamento[t.chave]));
			const estadoWin = t.instalada ? `No Windows: ${t.estadoWindows || 'instalada'} · próxima ${t.proxima || '—'}` : 'No Windows: não instalada';
			const linhaDias = el('div', { class: 'dias', hidden: a.tipo !== 'semanal' }, ...dias.map((d) => el('label', {}, el('input', { type: 'checkbox', checked: (a.dias || []).includes(d), onchange: (e) => { a.dias = e.target.checked ? [...new Set([...(a.dias || []), d])] : (a.dias || []).filter((x) => x !== d); } }), d)));
			const intervalo = el('label', { hidden: a.tipo !== 'horas' }, 'A cada (horas)', el('input', { type: 'number', min: '1', max: '23', value: a.intervaloHoras ?? 4, oninput: (e) => (a.intervaloHoras = Number(e.target.value)) }));
			return el(
				'div',
				{ class: 'tarefa' },
				el('div', { class: 'cab' }, el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !!a.ativo, onchange: (e) => (a.ativo = e.target.checked) }), ' ', el('b', {}, t.titulo)), el('span', { class: 'estado-win' }, estadoWin)),
				el(
					'div',
					{ class: 'opcoes' },
					el(
						'label',
						{},
						'Frequência',
						el(
							'select',
							{
								onchange: (e) => {
									a.tipo = e.target.value;
									intervalo.hidden = a.tipo !== 'horas';
									linhaDias.hidden = a.tipo !== 'semanal';
								},
							},
							...[['horas', 'A cada X horas'], ['diario', 'Todos os dias'], ['semanal', 'Em dias da semana']].map(([v, n]) => el('option', { value: v, selected: a.tipo === v }, n)),
						),
					),
					el('label', {}, a.tipo === 'horas' ? 'A partir das' : 'Às', el('input', { type: 'time', value: a.hora || '09:00', oninput: (e) => (a.hora = e.target.value) })),
					intervalo,
				),
				linhaDias,
			);
		}),
	);

	// rag + hooks
	const rag = garantir(cfg, 'rag', {});
	$('#rag-ativo').checked = rag.ativo ?? ef.rag.ativo;
	$('#rag-fundo').checked = (cfg.hooks?.ragEmSegundoPlano) ?? ef.hooks.ragEmSegundoPlano;
	$('#colecoes').replaceChildren(...Object.entries(ef.rag.colecoes).map(([n, alvos]) => el('li', {}, el('b', {}, n), ': ', alvos.join(', '))));
	$('#hooks').replaceChildren(...estado.hooks.map((h) => el('li', {}, h.hook, ' ', el('span', { class: `selo ${h.estado === 'instalado' ? 'ok' : 'neutro'}` }, h.estado))));

	// histórico
	$('#runs').replaceChildren(
		...(estado.runs.length
			? estado.runs.map((r) => {
					const det = r.erro || (r.nome ? `${r.nome}${r.enviados?.length ? ` → ${r.enviados.length} destino(s)` : ''}` : r.reanalisados != null ? `${r.reanalisados} ficheiro(s) no grafo` : r.chunks != null ? `${r.indexados} ficheiro(s), ${r.chunks} chunks` : '');
					return el(
						'tr',
						{},
						el('td', {}, fmtData(r.inicio)),
						el('td', {}, r.tipo),
						el('td', {}, el('span', { class: `selo ${SELO[r.estado] || 'neutro'}` }, NOME_ESTADO[r.estado] || r.estado), r.avisos?.length ? el('span', { class: 'selo aviso', title: r.avisos.join('\n') }, `${r.avisos.length} aviso(s)`) : null),
						el('td', {}, fmtDur(r.duracaoMs)),
						el('td', {}, det),
						el('td', {}, el('button', { type: 'button', class: 'sec', onclick: () => verLog(r) }, 'ver log')),
					);
				})
			: [el('tr', {}, el('td', { colSpan: 6, class: 'ajuda' }, 'Ainda não há execuções. Experimenta "Simular" no backup.'))]),
	);

	$('#json').value = JSON.stringify(cfg, null, 2);
}

function lerFormulario() {
	const b = cfg.backup;
	b.local = $('#b-local').value.trim() || '.';
	b.manter = Math.max(0, parseInt($('#b-manter').value || '0', 10));
	b.saltarSemAlteracoes = $('#b-saltar').checked;
	b.pararDocker = $('#b-docker').checked;
	garantir(b, 'preflight', estado.efetiva.backup.preflight).ativo = $('#b-preflight').checked;
	garantir(b, 'sync', estado.efetiva.backup.sync).ativo = $('#b-sync').checked;
	garantir(b, 'gitEspelho', estado.efetiva.backup.gitEspelho).ativo = $('#b-espelho').checked;
	const d = garantir(b, 'dumpBd', estado.efetiva.backup.dumpBd);
	d.ativo = $('#b-dump').checked;
	d.container = $('#b-container').value.trim();
	cfg.rag.ativo = $('#rag-ativo').checked;
	garantir(cfg, 'hooks', {}).ragEmSegundoPlano = $('#rag-fundo').checked;
}

// Antes de redesenhar, passa o formulário para cfg: senão uma caixa marcada e
// ainda não guardada voltava ao valor antigo.
function rerender() {
	lerFormulario();
	render();
}

async function carregar() {
	try {
		estado = await api('GET', '/api/estado');
		cfg = structuredClone(estado.config);
		render();
	} catch (e) {
		aviso(e.message, true);
	}
}

async function guardar(raw = null) {
	if (!raw) lerFormulario();
	await api('PUT', '/api/config', raw || cfg);
}

async function comBotao(btn, fn) {
	btn.disabled = true;
	try {
		await fn();
	} catch (e) {
		aviso(e.message, true);
	} finally {
		btn.disabled = false;
	}
}

async function verLog(r) {
	try {
		const { linhas } = await api('GET', `/api/log?id=${encodeURIComponent(r.id)}`);
		$('#logTitulo').textContent = `${r.tipo} · ${fmtData(r.inicio)}`;
		$('#logTexto').textContent = linhas.join('\n');
		$('#dlgLog').showModal();
	} catch (e) {
		aviso(e.message, true);
	}
}

// ------------------------------------------------------------------ eventos
$('#recarregar').addEventListener('click', carregar);
$('#fecharLog').addEventListener('click', () => $('#dlgLog').close());
$('#addDestino').addEventListener('click', () => {
	const v = $('#novoDestino').value.trim();
	if (!v) return;
	cfg.backup.destinos.push(v);
	$('#novoDestino').value = '';
	rerender();
});
$('#addItem').addEventListener('click', () => {
	lerFormulario();
	cfg.backup.itens.push({ origem: '' });
	render();
});
$('#guardar1').addEventListener('click', (e) =>
	comBotao(e.target, async () => {
		await guardar();
		aviso('Configuração guardada.');
		await carregar();
	}),
);
$('#aplicarAgenda').addEventListener('click', (e) =>
	comBotao(e.target, async () => {
		await guardar();
		const { resultado } = await api('POST', '/api/agendar', {});
		const falhas = resultado.filter((r) => !r.ok);
		if (falhas.length) aviso(`Algumas tarefas falharam: ${falhas.map((f) => `${f.tarefa}: ${f.erro}`).join(' | ')}`, true);
		else aviso(`Agendamento aplicado: ${resultado.filter((r) => r.acao === 'criar').length} tarefa(s) ativa(s).`);
		await carregar();
	}),
);
$('#guardarJson').addEventListener('click', (e) =>
	comBotao(e.target, async () => {
		let raw;
		try {
			raw = JSON.parse($('#json').value);
		} catch (err) {
			throw new Error(`JSON inválido: ${err.message}`);
		}
		await guardar(raw);
		aviso('Configuração guardada.');
		await carregar();
	}),
);
document.querySelectorAll('[data-acao]').forEach((b) =>
	b.addEventListener('click', () =>
		comBotao(b, async () => {
			await api('POST', '/api/acao', { acao: b.dataset.acao });
			aviso(`"${b.textContent}" a correr em segundo plano — o resultado aparece no histórico.`);
			setTimeout(carregar, 2500);
		}),
	),
);
document.querySelectorAll('[data-hooks]').forEach((b) =>
	b.addEventListener('click', () =>
		comBotao(b, async () => {
			const r = await api('POST', '/api/hooks', { acao: b.dataset.hooks });
			aviso(r.linhas.at(-1) || 'feito');
			await carregar();
		}),
	),
);
document.querySelector('[data-acao-doctor]').addEventListener('click', (e) =>
	comBotao(e.target, async () => {
		const { verificacoes } = await api('POST', '/api/doctor', {});
		const ul = $('#doctor');
		ul.replaceChildren(...verificacoes.map((c) => el('li', {}, el('span', { class: `selo ${c.ok ? 'ok' : c.aviso ? 'aviso' : 'erro'}` }, c.ok ? 'ok' : c.aviso ? 'aviso' : 'erro'), ' ', el('b', {}, c.nome), ': ', c.detalhe)));
		ul.hidden = false;
	}),
);

if (!token) aviso('Abre a página pelo endereço completo que o comando "faststunt ui" mostrou (traz o código de acesso).', true);
else carregar();
setInterval(() => {
	if (!document.hidden && !$('#dlgLog').open && document.activeElement?.tagName !== 'INPUT') {
		// só o histórico e o resumo: não apaga o que estás a editar
		api('GET', '/api/estado')
			.then((s) => {
				estado.runs = s.runs;
				estado.backup = s.backup;
				estado.grafo = s.grafo;
				estado.tarefas = s.tarefas;
				estado.hooks = s.hooks;
				rerender(); // guarda primeiro o que está no formulário (não se perde nada por gravar)
			})
			.catch(() => {});
	}
}, 15000);
