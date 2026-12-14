// Plano de commits a partir do que está por commitar e das conversas que lhe mexeram.
//
// Só PROPÕE: devolve grupos com ficheiros, motivo de cada ficheiro e uma mensagem
// sugerida. Quem faz `git add`/`git commit` é sempre a pessoa.
//
// Regras:
// - ficheiro mexido por UMA conversa -> grupo dessa conversa;
// - por VÁRIAS -> fica "a decidir" (nunca é posto num grupo às escondidas);
// - sem conversa -> junta-se ao grupo do mesmo domínio (nome parecido), senão
//   forma um grupo por domínio ou, em último caso, pela pasta;
// - dentro do grupo: migrations, models, services, controllers, rotas, views, assets, testes;
// - entre grupos: quem usa uma classe de outro grupo vem depois dele (grafo do código).

const SUFIXOS = /(filecontroller|controller|servicetest|service|test|repository|helper|model|migration|seeder|seed)$/;
const MIN_PREFIXO = 6;

/** Camada de um ficheiro, para ordenar (menor = primeiro). */
export function camada(caminho) {
	const c = caminho.toLowerCase();
	if (/\/migrations?\//.test(c) || /\/seeds?\//.test(c)) return 0;
	if (/\/models?\//.test(c)) return 1;
	if (/\/(services?|helpers?|support|domain)\//.test(c)) return 2;
	if (/\/controllers?\//.test(c)) return 3;
	if (/\/routes?\//.test(c) || /rotas?\.php$/.test(c)) return 4;
	if (/\/views?\//.test(c) || /\.(blade\.php|vue|twig)$/.test(c)) return 5;
	if (/\.(js|mjs|css|scss|png|jpe?g|svg|gif|webp|woff2?|ttf)$/.test(c)) return 6;
	if (/(^|\/)tests?\//.test(c)) return 7;
	if (/(^|\/)tools?\//.test(c)) return 8;
	return 9;
}

const semAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const palavras = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim();

/**
 * Domínio de um ficheiro: { chave, nome }. A chave compara-se por prefixo
 * ("mapavoltaplaneamento" e "mapavolta" partilham "mapavolta").
 */
export function dominio(caminho) {
	const partes = caminho.replace(/\/$/, '').split('/');
	let base = partes.at(-1).replace(/\.(blade\.php|[a-z0-9]+)$/i, '');
	const iView = partes.findIndex((p) => /^views?$/i.test(p));
	if (iView >= 0 && iView < partes.length - 1) base = partes[iView + 1].replace(/\.php$/i, '');
	else if (/^models?$/i.test(partes.at(-3) || '') && partes.length >= 3) base = partes.at(-2); // Models/MapaVolta/X.php
	base = base.replace(/^\d{4}_\d{2}_\d{2}_\d{6}_/, ''); // migrations datadas
	// "sgotpt_general/SgotptGeneralKmdiarioChaves" -> "KmdiarioChaves" (o nome repete a pasta)
	const pastaNorm = (partes.at(-2) || '').toLowerCase().replace(/[^a-z0-9]/g, '');
	if (pastaNorm.length >= 4 && base.toLowerCase().startsWith(pastaNorm) && base.length > pastaNorm.length + 2) base = base.slice(pastaNorm.length);
	const nomeLimpo = base.replace(/(FileController|Controller|ServiceTest|Service|Test|Repository|Helper|Migration|Seeder)$/, '') || base;
	const chave = semAcentos(nomeLimpo).toLowerCase().replace(/[^a-z0-9]/g, '').replace(SUFIXOS, '');
	return { chave, nome: palavras(nomeLimpo) };
}

const prefixoComum = (a, b) => {
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	return i;
};

/**
 * Nome do domínio de um grupo: a chave que é prefixo de mais ficheiros (a mais curta em empate).
 * `nomes` dá a grafia com maiúsculas (MapaVolta -> "Mapa Volta") quando o ficheiro só a tem em minúsculas.
 */
function nomeDominio(fichs, nomes) {
	const doms = fichs.map((f) => dominio(f.caminho)).filter((d) => d.chave.length >= 3);
	let melhor = null;
	for (const d of doms) {
		const n = doms.filter((x) => x.chave.startsWith(d.chave)).length;
		if (!melhor || n > melhor.n || (n === melhor.n && d.chave.length < melhor.d.chave.length)) melhor = { d, n };
	}
	if (!melhor) return null;
	return /[A-Z]/.test(melhor.d.nome) ? melhor.d.nome : nomes.get(melhor.d.chave) || melhor.d.nome;
}

const PALAVRAS_FIX = /\b(erro|errad|falh|bug|corrig|partid|n[aã]o (funciona|abre|aparece|grava|carrega|mostra)|deixou de|exception|500|em branco|vazi[oa]|duplicad|mismatch|conflit|incompat)/i;

/** Mensagem no estilo do projeto: "Fix Domínio - resumo" (sem acentos, como o histórico). */
export function mensagem(dom, titulo, nFich) {
	const tipo = titulo && PALAVRAS_FIX.test(titulo) ? 'Fix' : 'Feat';
	let resumo = (titulo || `ajustes em ${nFich} ficheiro${nFich === 1 ? '' : 's'}`).trim().replace(/[.!?;:\s]+$/, '');
	resumo = resumo.charAt(0).toLowerCase() + resumo.slice(1);
	const txt = dom ? `${tipo} ${dom} - ${resumo}` : `${tipo} - ${resumo}`;
	return semAcentos(txt).replace(/["`$]/g, "'").slice(0, 120);
}

/**
 * @param {object} dados  resultado de cruzar() (ficheiros com .sessoes e lista .sessoes)
 * @param {Map<string, Set<string>>} [deps]  caminho -> caminhos (do repo) de que depende
 * @param {{ juntarPorDominio?: boolean }} [opcoes]  false: um ficheiro sem conversa nunca entra
 *   no grupo de uma conversa (vista «Por conversa» da página: cada conversa só com o que fez)
 * @returns {{ grupos: object[], decidir: object[], staged: number }}
 */
export function planoCommits(dados, deps = new Map(), { juntarPorDominio = true } = {}) {
	const porChave = new Map((dados.sessoes || []).map((s) => [s.chave, s]));
	const grupos = new Map(); // id -> grupo
	const decidir = [];
	const semDono = [];
	const novoGrupo = (id, extra) => {
		if (!grupos.has(id)) grupos.set(id, { id, ficheiros: [], ...extra });
		return grupos.get(id);
	};
	const item = (f, motivo, extra = {}) => ({ caminho: f.caminho, motivo, estado: f.conflito ? 'conflito' : f.novo ? 'novo' : f.staged ? 'staged' : 'modificado', mais: f.mais || 0, menos: f.menos || 0, ...extra });

	for (const f of dados.ficheiros || []) {
		if (f.conflito) {
			decidir.push(item(f, 'em conflito: resolve antes de commitar', { opcoes: [] }));
			continue;
		}
		if (f.sessoes?.length === 1) {
			const s = porChave.get(f.sessoes[0].chave);
			novoGrupo(`s:${f.sessoes[0].chave}`, { sessao: f.sessoes[0].chave, titulo: s?.titulo || null, fonte: s?.fonte || null }).ficheiros.push(item(f, 'editado nesta conversa'));
		} else if (f.sessoes?.length > 1) {
			decidir.push(item(f, `editado por ${f.sessoes.length} conversas`, { opcoes: f.sessoes.map((x) => `s:${x.chave}`) }));
		} else semDono.push(f);
	}

	// sem conversa: mesmo domínio que um grupo de conversa?
	const resto = [];
	for (const f of semDono) {
		const d = dominio(f.caminho);
		let melhor = null;
		if (juntarPorDominio && d.chave.length >= MIN_PREFIXO) {
			for (const g of grupos.values()) {
				for (const x of g.ficheiros) {
					const p = prefixoComum(d.chave, dominio(x.caminho).chave);
					if (p >= MIN_PREFIXO && (!melhor || p > melhor.p)) melhor = { p, g, x };
				}
			}
		}
		if (melhor) melhor.g.ficheiros.push(item(f, `sem conversa; mesmo domínio que ${melhor.x.caminho.split('/').pop()}`));
		else resto.push(f);
	}
	// entre si, por domínio; os que sobram, pela pasta
	const usados = new Set();
	for (const f of resto) {
		if (usados.has(f)) continue;
		const d = dominio(f.caminho);
		const juntos = d.chave.length >= MIN_PREFIXO ? resto.filter((o) => !usados.has(o) && prefixoComum(d.chave, dominio(o.caminho).chave) >= MIN_PREFIXO) : [f];
		if (juntos.length > 1) {
			const g = novoGrupo(`d:${d.chave}`, {});
			for (const o of juntos) {
				usados.add(o);
				g.ficheiros.push(item(o, 'sem conversa; mesmo domínio'));
			}
		}
	}
	for (const f of resto) {
		if (usados.has(f)) continue;
		const partes = f.caminho.replace(/\/$/, '').split('/');
		const pasta = partes.length > 1 ? partes.slice(0, Math.min(3, partes.length - 1)).join('/') : '(raiz)';
		novoGrupo(`p:${pasta}`, { pasta }).ficheiros.push(item(f, 'sem conversa; mesma pasta'));
	}

	// ordem dentro de cada grupo e nome/mensagem
	const lista = [...grupos.values()];
	const nomes = new Map(); // chave -> grafia com maiúsculas, de qualquer ficheiro por commitar
	for (const f of dados.ficheiros || []) {
		const d = dominio(f.caminho);
		if (/[A-Z]/.test(d.nome) && !nomes.has(d.chave)) nomes.set(d.chave, d.nome);
	}
	for (const g of lista) {
		g.ficheiros.sort((a, b) => camada(a.caminho) - camada(b.caminho) || a.caminho.localeCompare(b.caminho));
		if (g.pasta) {
			// grupo por pasta: com um ficheiro, o nome dele; com vários, o nome da pasta
			const ultima = g.pasta === '(raiz)' ? 'Raiz' : palavras(g.pasta.split('/').pop());
			g.dominio = g.ficheiros.length === 1 && g.pasta !== '(raiz)' ? nomeDominio(g.ficheiros, nomes) || ultima : ultima;
		} else g.dominio = nomeDominio(g.ficheiros, nomes);
		g.mensagem = mensagem(g.dominio, g.titulo, g.ficheiros.length);
		g.camada = Math.min(...g.ficheiros.map((f) => camada(f.caminho)));
		g.depende = [];
	}
	// dependências entre grupos (quem usa uma classe de outro grupo vem depois)
	const grupoDe = new Map();
	for (const g of lista) for (const f of g.ficheiros) grupoDe.set(f.caminho, g);
	for (const g of lista) {
		const d = new Set();
		for (const f of g.ficheiros) for (const alvo of deps.get(f.caminho) || []) {
			const h = grupoDe.get(alvo);
			if (h && h !== g) d.add(h.id);
		}
		g.depende = [...d];
	}
	const ordenados = [];
	const feito = new Set();
	const pendentes = lista.sort((a, b) => a.camada - b.camada || b.ficheiros.length - a.ficheiros.length);
	while (ordenados.length < pendentes.length) {
		// o primeiro cujas dependências já estão feitas; num ciclo, o primeiro que falta
		const prox = pendentes.find((g) => !feito.has(g.id) && g.depende.every((x) => feito.has(x))) || pendentes.find((g) => !feito.has(g.id));
		feito.add(prox.id);
		ordenados.push(prox);
	}
	return { grupos: ordenados, decidir, staged: (dados.ficheiros || []).filter((f) => f.staged).length };
}

/**
 * Dependências entre ficheiros do repositório a partir do grafo:
 * A depende de B se A usa (new/static/extends/implements/calls) uma classe definida em B.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {(rel: string) => string|null} paraRepo  converte o caminho do grafo no caminho do repo
 * @param {string[]} caminhos  caminhos (do repo) por commitar
 */
export function dependenciasDoGrafo(db, paraRepo, caminhos) {
	const alvo = new Set(caminhos);
	const classeEm = new Map(); // nome da classe (minúsculas) -> caminho do repo
	for (const s of db.prepare("SELECT file, name_l FROM symbols WHERE kind IN ('class','model')").all()) {
		const r = paraRepo(s.file);
		if (r && alvo.has(r)) classeEm.set(s.name_l, r);
	}
	const deps = new Map();
	if (!classeEm.size) return deps;
	for (const e of db.prepare("SELECT file, dst_l FROM edges WHERE kind IN ('new','static','extends','implements','calls','usa')").all()) {
		const de = paraRepo(e.file);
		if (!de || !alvo.has(de)) continue;
		const para = classeEm.get(e.dst_l.split('::')[0]);
		if (!para || para === de) continue;
		if (!deps.has(de)) deps.set(de, new Set());
		deps.get(de).add(para);
	}
	return deps;
}
