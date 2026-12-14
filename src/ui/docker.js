// Página "Docker": motor, serviços do compose, ações, registo, terminal, comandos
// rápidos, consola livre (se ligada no ficheiro) e a configuração da pasta.
// Tudo por textContent (el()).

const $ = (s, r = document) => r.querySelector(s);

let ctx = null;
let dados = null;
let relogio = null; // só em transições (Docker Desktop a abrir, contentor a arrancar), nunca em repouso
let ligado = false;
let largar = null; // desliga dos avisos ao sair da página
let consolaServico = '';
let consolaTexto = '';
let verPasta = null; // resultado da última verificação da pasta escrita
let tempoPasta = null;

const ESTADOS = {
	running: ['ok', 'A correr'],
	restarting: ['aviso', 'A reiniciar'],
	paused: ['aviso', 'Em pausa'],
	created: ['', 'Criado, parado'],
	exited: ['', 'Parado'],
	dead: ['erro', 'Com erro'],
	'por criar': ['', 'Ainda não criado'],
};

function etiqueta(s) {
	const { el, icone } = ctx;
	const [cls, txt] = ESTADOS[s.estado] || ['', s.estado || '—'];
	if (s.estado === 'running' && s.saude && s.saude !== 'healthy')
		return el('span', { class: `etq ${s.saude === 'starting' ? 'info' : 'aviso'}`, title: s.estadoTxt }, icone(s.saude === 'starting' ? 'info' : 'dica'), s.saude === 'starting' ? 'A arrancar' : 'A correr, a precisar de atenção');
	return el('span', { class: `etq ${cls}`, title: s.estadoTxt }, cls === 'ok' ? icone('ok') : null, txt, s.estado === 'running' && s.saude === 'healthy' ? ' · saudável' : '');
}

const emCursoDe = (prefixo) => (dados?.emCurso || []).find((e) => e.chave.startsWith(prefixo));
const acaoEmCurso = () => emCursoDe('acao');

// ------------------------------------------------------------------ ações
async function pedir(rota, corpo, msg) {
	try {
		const r = await ctx.api('POST', rota, corpo);
		if (msg) ctx.toast(msg, 'info', 2500);
		await carregar();
		return r;
	} catch (e) {
		ctx.toast(e.message, 'erro');
		return null;
	}
}

const NOMES = { arrancar: 'Arrancar', parar: 'Parar', reiniciar: 'Reiniciar', reconstruir: 'Reconstruir' };

async function acao(nome, servico) {
	const alvo = servico || 'todos os serviços';
	if (!servico && (nome === 'parar' || nome === 'reconstruir')) {
		const palavra = nome;
		const det = nome === 'parar' ? 'Os dados ficam guardados: só param os contentores (docker compose stop).' : 'Volta a construir as imagens e recria os contentores (docker compose up -d --build). Pode demorar vários minutos; os volumes ficam como estão.';
		const r = await ctx.pedirTexto(`${NOMES[nome]} ${alvo}? Para confirmar, escreve: ${palavra}`, '', det);
		if (r === null) return;
		if (r !== palavra) return ctx.toast('Não fiz nada: a confirmação não coincide.', 'info');
	}
	const r = await pedir('dockerAcao', { acao: nome, servico }, `${NOMES[nome]} ${alvo}…`);
	if (r) ctx.verLog({ id: r.runId, tipo: 'docker-acao', nome: `${NOMES[nome]} ${alvo}`, inicio: r.inicio }, true);
}

async function registo(s) {
	try {
		const r = await ctx.api('GET', 'dockerRegisto', undefined, { servico: s.servico, linhas: 300 });
		$('#logTitulo').textContent = `Registo de ${s.servico} · últimas 300 linhas`;
		const pre = $('#logTexto');
		pre.textContent = r.linhas.join('\n') || '(sem linhas)';
		if (!$('#dlgLog').open) $('#dlgLog').showModal();
		pre.scrollTop = pre.scrollHeight;
	} catch (e) {
		ctx.toast(e.message, 'erro');
	}
}

async function terminal(s) {
	const r = await pedir('dockerTerminal', { servico: s.servico });
	if (!r) return;
	if (r.aberto) ctx.toast(`Terminal aberto dentro de ${s.servico}.`, 'ok', 3000);
	else {
		await navigator.clipboard?.writeText(r.comando).catch(() => {});
		ctx.toast(`Neste sistema não abro janelas. Copiei o comando: ${r.comando}`, 'info', 10000);
	}
}

async function comando(c) {
	if (c.confirmar) {
		const palavra = c.confirmar === true ? 'sim' : String(c.confirmar);
		const r = await ctx.pedirTexto(`«${c.nome}» vai alterar o projeto. Para confirmar, escreve: ${palavra}`, '', `docker compose exec -T ${c.pasta ? `-w ${c.pasta} ` : ''}${c.servico} ${c.comando}`);
		if (r === null) return;
		if (r !== palavra) return ctx.toast('Não corri: a confirmação não coincide.', 'info');
	}
	const r = await pedir('dockerComando', { id: c.id }, `${c.nome} a correr.`);
	if (r) ctx.verLog({ id: r.runId, tipo: 'docker-comando', nome: c.nome, inicio: r.inicio }, true);
}

async function correrConsola() {
	const r = await pedir('dockerConsola', { servico: consolaServico, comando: consolaTexto });
	if (r) ctx.verLog({ id: r.runId, tipo: 'docker-consola', nome: `Consola ${consolaServico}`, inicio: r.inicio }, true);
}

// ------------------------------------------------------------------ desenho
function motor() {
	const { el, icone } = ctx;
	const m = dados.motor;
	const p = dados.pasta;
	const box = $('#dk-motor');
	const linhas = [];
	if (m.ok) linhas.push(el('p', {}, el('span', { class: 'etq ok' }, icone('ok'), 'Motor a correr'), ` Docker ${m.versao}`));
	else
		linhas.push(
			el('p', {}, el('span', { class: 'etq aviso' }, icone('dica'), m.erro)),
			dados.desktop?.existe
				? el('div', { class: 'dk-linha' }, el('button', { type: 'button', class: 'bt primario', id: 'dk-desktop', onclick: abrirDesktop }, icone('correr'), 'Abrir o Docker Desktop'), el('small', { class: 'sub' }, 'Depois de abrir, a página acompanha até o motor responder.'))
				: el('p', { class: 'sub' }, dados.desktop ? `Não encontrei o Docker Desktop em ${dados.desktop.caminho}. Abre-o à mão ou indica o caminho em "docker.desktop" no ficheiro de configuração.` : 'Arranca o Docker e esta página atualiza-se sozinha.'),
		);
	linhas.push(
		el('p', { class: 'sub dk-pasta' }, icone('caminho'), p.ok ? `${p.pasta} · ${p.ficheiro}` : `${p.pasta} — ${p.erro}. Escolhe a pasta certa em «Configuração», mais abaixo.`),
	);
	if (dados.erro) linhas.push(el('p', { class: 'etq aviso' }, icone('dica'), dados.erro));
	box.replaceChildren(el('div', { class: 'cartao-cab' }, el('h2', {}, 'Motor e pasta')), linhas);
	const pode = m.ok && p.ok;
	document.querySelectorAll('#dk-acoes [data-dk]').forEach((b) => (b.disabled = !pode || !!acaoEmCurso()));
}

let esperaDesktop = 0;
async function abrirDesktop() {
	const r = await pedir('dockerDesktop', {}, 'A abrir o Docker Desktop… pode levar um minuto.');
	if (r) esperaDesktop = Date.now() + 180000; // durante 3 min, atualiza mais depressa
}

function portas(s) {
	const { el } = ctx;
	if (!s.portas.length) return el('span', { class: 'sub' }, '—');
	return s.portas.map((p) => {
		const local = ['0.0.0.0', '127.0.0.1', '::', ''].includes(p.endereco);
		const web = local && p.protocolo === 'tcp' && ![3306, 5432, 6379, 1025, 9003, 27017].includes(p.publicada);
		const txt = `${p.publicada}→${p.alvo}`;
		return web ? el('a', { href: `${p.publicada === 443 ? 'https' : 'http'}://localhost${[80, 443].includes(p.publicada) ? '' : ':' + p.publicada}/`, target: '_blank', rel: 'noopener noreferrer', class: 'dk-porta', title: 'Abrir no browser' }, txt) : el('span', { class: 'dk-porta' }, txt);
	});
}

function servicos() {
	const { el, icone } = ctx;
	const box = $('#dk-servicos');
	const ss = dados.servicos;
	const emCurso = acaoEmCurso();
	const cab = el('div', { class: 'cartao-cab' }, el('div', {}, el('h2', {}, 'Serviços'), el('p', { class: 'sub' }, ss.length ? `${ss.filter((s) => s.estado === 'running').length} de ${ss.length} a correr${emCurso ? ` · ${emCurso.nome}…` : ''}` : '')));
	if (!dados.motor.ok || !dados.pasta.ok) return box.replaceChildren(cab, el('p', { class: 'vazio' }, 'Os serviços aparecem aqui quando o motor estiver a correr e a pasta tiver o docker-compose.yml.'));
	if (!ss.length) return box.replaceChildren(cab, el('p', { class: 'vazio' }, 'O compose desta pasta não tem serviços.'));
	const bt = (txt, ic, fn, extra = {}) => el('button', { type: 'button', class: 'bt pequeno fantasma', disabled: !!emCurso, onclick: fn, ...extra }, icone(ic), txt);
	box.replaceChildren(
		cab,
		el(
			'table',
			{ class: 'tabela dk-tabela' },
			el('thead', {}, el('tr', {}, el('th', {}, 'Serviço'), el('th', {}, 'Estado'), el('th', {}, 'Portas'), el('th', {}, ''))),
			el(
				'tbody',
				{},
				ss.map((s) => {
					const corre = s.estado === 'running';
					return el(
						'tr',
						{},
						el('td', {}, el('b', {}, s.servico), s.contentor && s.contentor !== s.servico ? el('small', { class: 'sub dk-contentor' }, s.contentor) : null),
						el('td', {}, etiqueta(s), s.estadoTxt ? el('small', { class: 'sub dk-contentor' }, s.estadoTxt) : null),
						el('td', {}, portas(s)),
						el(
							'td',
							{ class: 'dk-acoes-linha' },
							corre ? bt('Parar', 'parar', () => acao('parar', s.servico)) : bt('Arrancar', 'correr', () => acao('arrancar', s.servico)),
							corre && bt('Reiniciar', 'atualizar', () => acao('reiniciar', s.servico)),
							s.contentor && el('button', { type: 'button', class: 'bt pequeno fantasma', onclick: () => registo(s) }, icone('ver'), 'Registo'),
							corre && el('button', { type: 'button', class: 'bt pequeno fantasma', onclick: () => terminal(s), title: 'Abre uma janela de terminal dentro deste contentor' }, icone('codigo'), 'Terminal'),
						),
					);
				}),
			),
		),
	);
}

function comandos() {
	const { el, icone } = ctx;
	const box = $('#dk-comandos');
	box.hidden = !dados.comandos.length;
	if (!dados.comandos.length) return;
	const pode = dados.motor.ok && dados.pasta.ok;
	box.replaceChildren(
		el('div', { class: 'cartao-cab' }, el('div', {}, el('h2', {}, 'Comandos rápidos'), el('p', { class: 'sub' }, 'Os do dia a dia, definidos em "docker.comandos" no ficheiro de configuração.'))),
		el(
			'div',
			{ class: 'dk-comandos' },
			dados.comandos.map((c) => {
				const ec = emCursoDe(`comando:${c.id}`);
				return el(
					'div',
					{ class: 'dk-comando' },
					el('div', {}, el('b', {}, c.nome), c.descricao && el('small', { class: 'sub' }, c.descricao), el('code', { class: 'fer-cmd', title: c.comando }, `${c.servico}${c.pasta ? ':' + c.pasta : ''} $ ${c.comando}`)),
					ec
						? el('button', { type: 'button', class: 'bt pequeno', onclick: () => pedir('dockerParar', { chave: ec.chave }) }, icone('parar'), 'Parar')
						: el('button', { type: 'button', class: `bt pequeno ${c.confirmar ? 'perigo' : 'primario'}`, disabled: !pode, onclick: () => comando(c) }, icone('correr'), c.confirmar ? 'Correr…' : 'Correr'),
				);
			}),
		),
	);
}

function consola() {
	const { el, icone } = ctx;
	const box = $('#dk-consola');
	const cab = el('div', { class: 'cartao-cab' }, el('div', {}, el('h2', {}, 'Consola'), el('p', { class: 'sub' }, 'Para comandos interativos (bash, mysql), usa «Terminal» na linha do serviço.')));
	if (!dados.consolaLivre) {
		box.replaceChildren(cab, el('p', { class: 'vazio' }, 'A consola livre está desligada. Se quiseres escrever comandos aqui, põe "docker.consolaLivre": true no ficheiro de configuração. Os comandos rápidos e o Terminal já cobrem a maior parte do dia a dia.'));
		return;
	}
	if (document.activeElement && box.contains(document.activeElement)) return; // não redesenha debaixo do cursor
	const corre = dados.servicos.filter((s) => s.estado === 'running');
	if (!corre.some((s) => s.servico === consolaServico)) consolaServico = corre[0]?.servico || '';
	const ec = emCursoDe(`consola:${consolaServico}`);
	const sel = el('select', { 'aria-label': 'Serviço', onchange: (e) => ((consolaServico = e.target.value), consola()) }, corre.map((s) => el('option', { value: s.servico }, s.servico)));
	sel.value = consolaServico;
	const inp = el('input', { type: 'text', value: consolaTexto, maxLength: 2000, placeholder: 'ex.: php -v', 'aria-label': 'Comando', oninput: (e) => (consolaTexto = e.target.value), onkeydown: (e) => e.key === 'Enter' && consolaTexto.trim() && correrConsola() });
	box.replaceChildren(
		cab,
		corre.length
			? el(
					'div',
					{ class: 'dk-consola' },
					el('label', { class: 'fer-campo' }, el('span', {}, 'Serviço'), sel),
					el('label', { class: 'fer-campo dk-consola-cmd' }, el('span', {}, 'Comando (corre dentro do contentor, com sh)'), inp),
					ec
						? el('button', { type: 'button', class: 'bt', onclick: () => pedir('dockerParar', { chave: ec.chave }) }, icone('parar'), 'Parar')
						: el('button', { type: 'button', class: 'bt primario', onclick: () => consolaTexto.trim() && correrConsola() }, icone('correr'), 'Correr'),
				)
			: el('p', { class: 'vazio' }, 'Arranca um serviço para lhe poderes mandar comandos.'),
	);
}

function config() {
	const { el, icone, obter, definir } = ctx;
	const box = $('#dk-config');
	if (document.activeElement && box.contains(document.activeElement)) return;
	const pasta = obter('docker.pasta') || '';
	const ligs = obter('docker.ligacoes') || [];
	const vp = verPasta;
	// só se grava o que a pessoa mudou (definir cria "docker" no config se faltar)
	const mudarLigs = (fn, redesenhar = true) => {
		const l = structuredClone(obter('docker.ligacoes') || []);
		fn(l);
		definir('docker.ligacoes', l);
		if (redesenhar) config();
	};
	box.replaceChildren(
		el('div', { class: 'cartao-cab' }, el('div', {}, el('h2', {}, 'Configuração'), el('p', { class: 'sub' }, 'Grava com «Guardar» na barra de baixo. Comandos rápidos, consola, terminal e Docker Desktop mudam-se no ficheiro.'))),
		el(
			'div',
			{ class: 'dk-config' },
			el(
				'label',
				{ class: 'fer-campo dk-config-pasta' },
				el('span', {}, 'Pasta do docker-compose.yml'),
				el('input', {
					type: 'text',
					value: pasta,
					placeholder: `${obter('backup.composeDir') || 'docker'} (a mesma do backup)`,
					oninput: (e) => {
						definir('docker.pasta', e.target.value.trim());
						clearTimeout(tempoPasta);
						tempoPasta = setTimeout(async () => {
							try {
								verPasta = await ctx.api('GET', 'dockerPasta', undefined, { pasta: e.target.value.trim() });
							} catch (err) {
								verPasta = { ok: false, erro: err.message };
							}
							const m = $('#dk-pasta-msg');
							if (m) m.replaceChildren(msgPasta(verPasta));
						}, 400);
					},
				}),
				el('small', { id: 'dk-pasta-msg' }, vp ? msgPasta(vp) : 'Relativa à pasta do faststunt.config.json, ou um caminho completo.'),
			),
			el(
				'label',
				{ class: 'interruptor' },
				el('input', { type: 'checkbox', checked: !!obter('docker.arrancarNoInicio'), onchange: (e) => definir('docker.arrancarNoInicio', e.target.checked) }),
				el('span'),
				'Arrancar o Docker no arranque do dia (faststunt start abre o Docker Desktop, se preciso, e arranca os serviços)',
			),
			el('h3', {}, 'Ligações'),
			ligs.length ? null : el('p', { class: 'sub' }, 'Atalhos para o site, o phpMyAdmin, o Mailpit… Aparecem no cartão «Motor e pasta».'),
			ligs.map((l, i) =>
				el(
					'div',
					{ class: 'dk-ligacao' },
					el('input', { type: 'text', value: l.nome || '', placeholder: 'nome', 'aria-label': 'Nome da ligação', oninput: (e) => mudarLigs((x) => (x[i].nome = e.target.value), false) }),
					el('input', { type: 'text', inputMode: 'url', value: l.url || '', placeholder: 'http://localhost:8080', 'aria-label': 'Endereço da ligação', oninput: (e) => mudarLigs((x) => (x[i].url = e.target.value.trim()), false) }),
					el('button', { type: 'button', class: 'bt pequeno fantasma', title: 'Tirar esta ligação', onclick: () => mudarLigs((x) => x.splice(i, 1)) }, icone('lixo')),
				),
			),
			el('div', {}, el('button', { type: 'button', class: 'bt pequeno', onclick: () => mudarLigs((x) => x.push({ nome: '', url: '' })) }, icone('mais'), 'Acrescentar ligação')),
		),
	);
}

function msgPasta(v) {
	const { el, icone } = ctx;
	return v.ok ? el('span', { class: 'dk-ok' }, icone('ok'), ` Encontrei ${v.ficheiro} em ${v.pasta}`) : el('span', { class: 'dk-aviso' }, icone('dica'), ` ${v.erro}${v.pasta ? ` (${v.pasta})` : ''}`);
}

function ligacoes() {
	const { el, icone } = ctx;
	if (!dados.ligacoes.length) return;
	$('#dk-motor').append(
		el(
			'div',
			{ class: 'dk-ligacoes' },
			dados.ligacoes.map((l) => el('a', { class: 'bt pequeno', href: l.url, target: '_blank', rel: 'noopener noreferrer' }, icone('seta'), l.nome || l.url)),
		),
	);
}

// ------------------------------------------------------------------ ao vivo + gasto
const MB = (n) => (n == null ? '—' : ctx.fmtBytes(n));
const duracao = (ms) => {
	const m = Math.round(ms / 60000);
	return m < 1 ? 'menos de 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** Linha pequena (uma série): pontos com dica ao passar o rato. */
function linha(amostras, campo, fmt) {
	const ns = 'http://www.w3.org/2000/svg';
	const pts = amostras.filter((a) => a[campo] != null);
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 120 32');
	svg.setAttribute('class', 'dk-linha-svg');
	svg.setAttribute('role', 'img');
	if (pts.length < 2) {
		svg.setAttribute('aria-label', 'Ainda sem amostras suficientes');
		return svg;
	}
	const vs = pts.map((a) => a[campo]);
	const min = Math.min(...vs);
	const max = Math.max(...vs);
	const t0 = pts[0].t;
	const t1 = pts[pts.length - 1].t;
	const x = (t) => 2 + ((t - t0) / Math.max(1, t1 - t0)) * 116;
	const y = (v) => 28 - ((v - min) / Math.max(1, max - min)) * 24;
	svg.setAttribute('aria-label', `De ${fmt(min)} a ${fmt(max)} nos últimos ${duracao(t1 - t0)}`);
	const path = document.createElementNS(ns, 'path');
	path.setAttribute('d', pts.map((a, i) => `${i ? 'L' : 'M'}${x(a.t).toFixed(1)},${y(a[campo]).toFixed(1)}`).join(''));
	svg.append(path);
	for (const a of pts) {
		const c = document.createElementNS(ns, 'circle');
		c.setAttribute('cx', x(a.t).toFixed(1));
		c.setAttribute('cy', y(a[campo]).toFixed(1));
		c.setAttribute('r', '4');
		const tt = document.createElementNS(ns, 'title');
		tt.textContent = `${new Date(a.t).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · ${fmt(a[campo])}`;
		c.append(tt);
		svg.append(c);
	}
	return svg;
}

function vivoCartao() {
	const { el, icone } = ctx;
	const v = dados?.vivo || { ligado: false };
	const box = $('#dk-vivo');
	const pode = dados?.motor?.ok && dados?.pasta?.ok;
	const interruptor = el(
		'label',
		{ class: 'dk-interruptor' },
		el('input', { type: 'checkbox', 'aria-label': 'Acompanhar o Docker ao vivo', checked: v.ligado, disabled: !pode && !v.ligado, onchange: (e) => mudarVivo(e.target.checked) }),
		el('span', {}, v.ligado ? 'Ligado' : 'Desligado'),
	);
	const filhos = [
		el('div', { class: 'cartao-cab' }, el('h2', {}, 'Acompanhar ao vivo'), interruptor),
		el(
			'p',
			{ class: 'sub' },
			v.ligado
				? 'A página atualiza no momento em que um contentor arranca, pára ou muda de saúde. Desliga quando acabares; se te esqueceres, desliga-se sozinho 15 minutos depois de fechares o painel.'
				: 'Mantém um processo aberto ("docker events"). Liga quando estiveres a acompanhar contentores, desliga quando acabares. Desligado, a página atualiza quando a abres, quando voltas a ela e depois de cada ação feita aqui.',
		),
	];
	if (v.ligado) {
		const u = v.amostras.at(-1) || {};
		const tile = (titulo, valor, extra) => el('div', { class: 'dk-gasto' }, el('small', {}, titulo), el('strong', {}, valor), extra || null);
		filhos.push(
			el('div', { class: 'dk-gastos' },
				tile('Processo docker events', MB(v.memDocker), linha(v.amostras, 'docker', MB)),
				tile('Painel do faststunt', MB(u.painel), linha(v.amostras, 'painel', MB)),
				tile('CPU do painel', u.cpu == null ? '—' : `${String(u.cpu).replace('.', ',')} %`, linha(v.amostras, 'cpu', (n) => `${String(n).replace('.', ',')} %`)),
				tile('Eventos recebidos', String(v.eventos), el('small', { class: 'sub' }, `ligado há ${duracao(Date.now() - new Date(v.desde).getTime())}`)),
			),
			el('p', { class: 'sub' }, icone('info'), ' A memória do docker events é medida a cada 30 s; a do painel e o CPU a cada 10 s. As linhas mostram os últimos 10 minutos.'),
		);
	} else if (v.resumo) {
		const r = v.resumo;
		filhos.push(el('p', { class: 'sub' }, icone('historico'), ` Da última vez esteve ligado ${duracao(r.duracaoMs)}, chegou a ${MB(r.memDockerMax)} e recebeu ${r.eventos} evento${r.eventos === 1 ? '' : 's'} (${r.motivo}).`));
	}
	box.replaceChildren(filhos);
}

async function mudarVivo(ligar) {
	try {
		const v = await ctx.api('POST', 'dockerVivo', { ligar });
		dados.vivo = v;
		vivoCartao();
		if (!ligar && v.resumo) ctx.toast(`Acompanhamento desligado: ${duracao(v.resumo.duracaoMs)}, ${v.resumo.eventos} eventos, até ${MB(v.resumo.memDockerMax)}.`, 'info', 6000);
	} catch (e) {
		ctx.toast(e.message, 'erro');
		vivoCartao();
	}
}

function desenhar() {
	motor();
	ligacoes();
	vivoCartao();
	servicos();
	comandos();
	consola();
	config();
}

let aCarregar = false;
async function carregar(fresco = false) {
	if (aCarregar) return;
	aCarregar = true;
	try {
		dados = await ctx.api('GET', 'docker', undefined, fresco ? { fresco: 1 } : undefined);
		desenhar();
	} catch (e) {
		ctx.toast(`Não consegui ler o estado do Docker: ${e.message}`, 'erro');
	} finally {
		aCarregar = false;
	}
	transicao();
}

/**
 * Sem relógio em repouso. Só enquanto algo está a mudar e ninguém avisa (o Docker
 * Desktop a abrir, um contentor em "a arrancar" com o acompanhamento desligado)
 * volta a perguntar de 5 em 5 s, e no máximo durante 3 minutos.
 */
let transicaoAte = 0;
function transicao() {
	clearTimeout(relogio);
	relogio = null;
	if ($('[data-vista="docker"]').hidden) return;
	const aMudar = Date.now() < esperaDesktop || (!dados?.vivo?.ligado && dados?.servicos?.some((s) => s.saude === 'starting' || s.estado === 'restarting'));
	if (!aMudar) return void (transicaoAte = 0);
	transicaoAte ||= Date.now() + 180000;
	if (Date.now() > transicaoAte) return;
	relogio = setTimeout(() => !document.hidden && carregar(Date.now() < esperaDesktop), 5000);
}

export function abrir(c) {
	ctx = c;
	if (!ligado) {
		ligado = true;
		document.querySelectorAll('#dk-acoes [data-dk]').forEach((b) => b.addEventListener('click', () => acao(b.dataset.dk)));
	}
	largar?.();
	largar = ctx.aoAviso((a) => {
		if (a.tipo === 'docker-vivo') {
			if (!dados) return;
			dados.vivo = a.dados;
			return vivoCartao();
		}
		if (a.tipo === 'docker') return carregar();
		if (a.tipo === 'visivel' || a.tipo === 'religado') return carregar(true);
	});
	carregar(true);
}

export function pausar() {
	largar?.();
	largar = null;
	clearTimeout(relogio);
	relogio = null;
}
