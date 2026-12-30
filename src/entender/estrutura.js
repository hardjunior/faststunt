// Estrutura do modo "Entender": camadas, domínios de negócio, complexidade e a
// ordem do tour. Tudo determinístico, a partir do grafo do Mapa (dadosMapa):
// não precisa de IA nem de rede. Os textos escritos pela IA vêm à parte (textos.js).

/** As camadas de um projeto MVC, de cima (onde o pedido entra) para baixo (onde os dados ficam). */
export const CAMADAS = [
	{ id: 'rotas', nome: 'Rotas', tipos: ['rota'], linha: 0, papel: 'Os endereços do site. Cada pedido do browser ou de um cron entra por aqui e é entregue a um controller.' },
	{ id: 'controllers', nome: 'Controllers', tipos: ['controller'], linha: 1, papel: 'Recebem o pedido, verificam quem pede e o que vem, e decidem o que mostrar ou gravar.' },
	{ id: 'views', nome: 'Ecrãs', tipos: ['view'], linha: 1, papel: 'Os modelos das páginas (HTML) que a pessoa vê. Cada controller escolhe o seu.' },
	{ id: 'servicos', nome: 'Serviços', tipos: ['service'], linha: 2, papel: 'As regras de negócio que não cabem num só controller e são partilhadas com crons e outros ecrãs.' },
	{ id: 'suporte', nome: 'Suporte', tipos: ['classe', 'helper', 'interface', 'trait', 'enum'], linha: 2, papel: 'As peças comuns a tudo: ligação à base de dados, sessão, registo de erros, e-mail e utilitários.' },
	{ id: 'models', nome: 'Models', tipos: ['model'], linha: 3, papel: 'Cada model representa uma tabela: sabe ler, validar e gravar os seus dados.' },
	{ id: 'tabelas', nome: 'Tabelas da BD', tipos: ['tabela'], linha: 4, papel: 'Onde os dados ficam guardados. Cada tabela é lida e escrita através de um model.' },
	{ id: 'migracoes', nome: 'Migrações', tipos: ['migracao'], linha: 5, papel: 'O histórico das alterações à estrutura da base de dados, aplicado pela consola.' },
	{ id: 'testes', nome: 'Testes', tipos: ['teste'], linha: 5, papel: 'Verificações automáticas que confirmam que as regras continuam certas.' },
];

const CAMADA_DE_TIPO = new Map(CAMADAS.flatMap((c) => c.tipos.map((t) => [t, c.id])));
/** Tipos que a IA explica um a um (os restantes têm texto feito a partir do grafo). */
export const TIPOS_IA = new Set(['controller', 'service', 'model', 'classe', 'helper', 'interface', 'trait', 'enum']);

export const camadaDe = (tipo) => CAMADA_DE_TIPO.get(tipo) || 'suporte';

/** O Mapa põe tudo o que está numa pasta Database/ nas migrações; só o que está em Migrations/ o é. */
export const tipoEntender = (n) => (n.t === 'migracao' && n.f && !/\/Migrations?\//i.test('/' + n.f) ? 'classe' : n.t);

export const slug = (s) =>
	String(s)
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '') || 'x';

/** simples | moderada | complexa, a partir do tamanho, do n.º de métodos e das ligações. */
export function complexidade({ linhas = 0, metodos = 0, ligacoes = 0 } = {}) {
	if (linhas > 600 || metodos > 25 || ligacoes > 25) return 'complexa';
	if (linhas < 150 && metodos < 8 && ligacoes < 8) return 'simples';
	return 'moderada';
}

function compilar(regras) {
	const out = [];
	for (const r of regras || []) {
		if (!r || typeof r.nome !== 'string' || typeof r.padrao !== 'string') continue;
		try {
			out.push({ nome: r.nome, rx: new RegExp(r.padrao, 'i'), resumo: typeof r.resumo === 'string' ? r.resumo : '' });
		} catch {
			/* padrão inválido: ignora */
		}
	}
	return out;
}

const bonito = (seg) => {
	const s = String(seg).replace(/^\//, '');
	return s ? s[0].toUpperCase() + s.slice(1) : 'Início';
};

/**
 * Atribui um domínio de negócio a cada nó.
 *  1. regras do config (entender.dominios: [{ nome, padrao }]) pelo nome do nó (e pelo caminho, nas rotas);
 *  2. sem regras: os grupos de rotas com pelo menos `minRotas` endereços são domínios;
 *  3. cada controller vai para o domínio das rotas que o chamam;
 *  4. o resto herda dos vizinhos (votação pelo peso das ligações), sem passar pelas "pontes";
 *  5. o que sobra: "Base comum" se for uma ponte, "Outros" se não.
 * Devolve Map id -> nome do domínio.
 */
export function atribuirDominios(mapa, { regras = [], hub = 25, minRotas = 8, ignorar = new Set(['migracao', 'teste']) } = {}) {
	const rx = compilar(regras);
	const dom = new Map();
	const nos = mapa.nos.filter((n) => !ignorar.has(tipoEntender(n)));
	const ids = new Set(nos.map((n) => n.id));
	const viz = new Map();
	for (const l of mapa.ligacoes) {
		if (!ids.has(l.s) || !ids.has(l.t)) continue;
		for (const [a, b] of [[l.s, l.t], [l.t, l.s]]) {
			if (!viz.has(a)) viz.set(a, []);
			viz.get(a).push([b, l.w, l.k]);
		}
	}
	const grau = (id) => (viz.get(id) || []).length;
	const ponte = (id) => grau(id) >= hub;

	for (const n of nos) {
		const alvo = n.t === 'rota' ? `${n.n.replace(/^rotas\s+/, '')} ${n.n}` : n.n;
		const r = rx.find((x) => x.rx.test(alvo));
		if (r) dom.set(n.id, r.nome);
	}
	if (!rx.length) for (const n of nos) if (n.t === 'rota' && (n.q || 0) >= minRotas) dom.set(n.id, bonito(n.n.replace(/^rotas\s+/, '')));

	// controllers pelas rotas que os chamam
	for (const n of nos) {
		if (n.t !== 'controller' || dom.has(n.id)) continue;
		const conta = new Map();
		for (const [v, w, k] of viz.get(n.id) || []) if (k === 'rota' && dom.has(v)) conta.set(dom.get(v), (conta.get(dom.get(v)) || 0) + w);
		const melhor = [...conta].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
		if (melhor) dom.set(n.id, melhor[0]);
	}

	// propagação pelos vizinhos (determinística: ordem alfabética)
	const ordem = [...nos].sort((a, b) => (a.id < b.id ? -1 : 1));
	for (let it = 0; it < 6; it++) {
		let mudou = 0;
		for (const n of ordem) {
			if (dom.has(n.id) || ponte(n.id)) continue;
			const conta = new Map();
			for (const [v, w, k] of viz.get(n.id) || []) {
				if (!dom.has(v) || ponte(v) || k === 'extends' || k === 'implements') continue;
				conta.set(dom.get(v), (conta.get(dom.get(v)) || 0) + w);
			}
			const melhor = [...conta].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
			if (melhor) {
				dom.set(n.id, melhor[0]);
				mudou++;
			}
		}
		if (!mudou) break;
	}
	for (const n of nos) if (!dom.has(n.id)) dom.set(n.id, ponte(n.id) || grau(n.id) >= 6 ? 'Base comum' : 'Outros');
	return dom;
}

/**
 * Monta a estrutura completa.
 * @param mapa       resultado de dadosMapa()
 * @param tamanhos   Map id -> { linhas, metodos } (das classes)
 * @param opcoes     { regras, hub, ocultar: tipos que não entram nos domínios nem no tour }
 */
export function montarEstrutura(mapa, tamanhos = new Map(), { regras = [], hub = 25, ocultar = ['migracao', 'teste'] } = {}) {
	const ignorar = new Set(ocultar);
	const dom = atribuirDominios(mapa, { regras, hub, ignorar });
	const rx = compilar(regras);
	const grau = new Map();
	for (const l of mapa.ligacoes) for (const x of [l.s, l.t]) grau.set(x, (grau.get(x) || 0) + 1);

	const nos = mapa.nos.map((n) => {
		const tam = tamanhos.get(n.id) || {};
		const tipo = tipoEntender(n);
		const o = {
			id: n.id,
			nome: n.n,
			tipo,
			camada: camadaDe(tipo),
			dominio: dom.get(n.id) || null,
			pasta: n.p || '',
			ficheiro: n.f || null,
			linha: n.l || null,
			ligacoes: grau.get(n.id) || 0,
		};
		if (n.q) o.rotas = n.q;
		if (tam.linhas) o.linhas = tam.linhas;
		if (tam.metodos) o.metodos = tam.metodos;
		if (n.a) o.avisos = n.a;
		if (n.f || n.t === 'rota') o.complexidade = complexidade({ linhas: tam.linhas, metodos: tam.metodos ?? n.q, ligacoes: o.ligacoes });
		return o;
	});
	const porId = new Map(nos.map((n) => [n.id, n]));

	// camadas: contagens, complexidade dominante, ligações entre camadas
	const camadas = CAMADAS.map((c) => {
		const membros = nos.filter((n) => n.camada === c.id);
		const conta = { simples: 0, moderada: 0, complexa: 0 };
		for (const m of membros) if (m.complexidade) conta[m.complexidade]++;
		const total = conta.simples + conta.moderada + conta.complexa;
		const cx = !total ? null : conta.complexa / total > 0.15 ? 'complexa' : conta.simples / total > 0.6 ? 'simples' : 'moderada';
		return { id: 'camada:' + c.id, chave: c.id, nome: c.nome, papel: c.papel, linha: c.linha, total: membros.length, complexidade: cx, oculta: c.tipos.every((t) => ignorar.has(t)) };
	}).filter((c) => c.total);

	const entre = new Map();
	for (const l of mapa.ligacoes) {
		const a = porId.get(l.s);
		const b = porId.get(l.t);
		if (!a || !b || a.camada === b.camada) continue;
		const k = a.camada + '>' + b.camada;
		entre.set(k, (entre.get(k) || 0) + l.w);
	}
	const ligacoesCamadas = [...entre].map(([k, w]) => {
		const [s, t] = k.split('>');
		return { s: 'camada:' + s, t: 'camada:' + t, w };
	});

	// domínios: membros por camada, tabelas, ligações entre domínios
	const porDom = new Map();
	for (const n of nos) {
		if (!n.dominio) continue;
		if (!porDom.has(n.dominio)) porDom.set(n.dominio, []);
		porDom.get(n.dominio).push(n);
	}
	const entreDom = new Map();
	for (const l of mapa.ligacoes) {
		const a = porId.get(l.s);
		const b = porId.get(l.t);
		if (!a?.dominio || !b?.dominio || a.dominio === b.dominio) continue;
		const k = a.dominio + '\u0000' + b.dominio;
		entreDom.set(k, (entreDom.get(k) || 0) + l.w);
	}
	const dominios = [...porDom]
		.map(([nome, membros]) => {
			const camadasConta = {};
			for (const m of membros) camadasConta[m.camada] = (camadasConta[m.camada] || 0) + 1;
			const principais = [...membros]
				.filter((m) => m.tipo !== 'rota' && m.tipo !== 'view' && m.tipo !== 'tabela')
				.sort((a, b) => b.ligacoes - a.ligacoes || (a.nome < b.nome ? -1 : 1))
				.slice(0, 6)
				.map((m) => m.id);
			const regra = rx.find((r) => r.nome === nome);
			return {
				id: 'dominio:' + slug(nome),
				nome,
				total: membros.length,
				camadas: camadasConta,
				tabelas: membros.filter((m) => m.tipo === 'tabela').map((m) => m.nome).sort(),
				principais,
				rotas: membros.filter((m) => m.tipo === 'rota').reduce((s, m) => s + (m.rotas || 0), 0),
				...(regra?.resumo ? { resumoConfig: regra.resumo } : {}),
			};
		})
		.sort((a, b) => (a.nome === 'Outros') - (b.nome === 'Outros') || (a.nome === 'Base comum') - (b.nome === 'Base comum') || b.total - a.total);
	const idDom = new Map(dominios.map((d) => [d.nome, d.id]));
	const ligacoesDominios = [...entreDom]
		.map(([k, w]) => {
			const [s, t] = k.split('\u0000');
			return { s: idDom.get(s), t: idDom.get(t), w };
		})
		.filter((l) => l.s && l.t);

	return { nos, camadas, ligacoesCamadas, dominios, ligacoesDominios, tour: ordemTour(camadas, dominios, nos) };
}

/**
 * A ordem do tour (sem textos): primeiro a visão geral e o caminho de um pedido,
 * depois a base comum, depois os domínios do maior para o menor, e no fim a BD e a consola.
 */
export function ordemTour(camadas, dominios, nos, maxDominios = 10) {
	const passos = [{ id: 'passo:visao', titulo: 'Visão geral do projeto', foco: camadas.filter((c) => !c.oculta).map((c) => c.id) }];
	const ex = nos.find((n) => n.tipo === 'controller' && n.dominio && n.dominio !== 'Outros' && n.dominio !== 'Base comum');
	passos.push({ id: 'passo:pedido', titulo: 'O caminho de um pedido', foco: ['camada:rotas', 'camada:controllers', 'camada:views', 'camada:models', 'camada:tabelas'].filter((id) => camadas.some((c) => c.id === id)), exemplo: ex?.id || null });
	const base = dominios.find((d) => d.nome === 'Base comum');
	if (base) passos.push({ id: 'passo:' + base.id, titulo: 'A base comum', dominio: base.id, foco: base.principais });
	for (const d of dominios.filter((x) => x.nome !== 'Base comum' && x.nome !== 'Outros').slice(0, maxDominios)) passos.push({ id: 'passo:' + d.id, titulo: d.nome, dominio: d.id, foco: d.principais });
	if (camadas.some((c) => c.chave === 'tabelas')) passos.push({ id: 'passo:dados', titulo: 'Onde ficam os dados', foco: ['camada:models', 'camada:tabelas', 'camada:migracoes'].filter((id) => camadas.some((c) => c.id === id)) });
	return passos;
}
