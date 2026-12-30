// Página "Diagramas", raias: o percurso de um pedido, do endereço até aos dados,
// passo a passo e por quem trata de cada um (proteção, controller, serviço, model…).
// Tudo sai do grafo (quem chama quem, em que linha) e dos ficheiros PHP. Os sinais
// são pistas a confirmar no código, nunca falhas provadas.
import fs from 'node:fs';
import path from 'node:path';
import { buildCodeMask, lineIndex, lineOf } from '../php/lexer.js';

export const RAIAS = [
	['utilizador', 'Utilizador'],
	['protecao', 'Proteção'],
	['controller', 'Controller'],
	['servico', 'Serviço e apoio'],
	['model', 'Model'],
	['tabela', 'Tabela'],
	['resposta', 'Resposta'],
];

export const OPCOES = {
	sessao: ['checkAuth', 'apiAuth'], // confirmam quem é
	nivel: ['checkEdicao', 'checkMenuPermissao'], // confirmam o que pode fazer
	csrf: ['csrf_verify'], // confirmam que o pedido veio da própria página
	resposta: ['echoJson', 'redirect'],
	transacao: ['beginTransaction', 'emTransacao'],
	registos: [], // models que só guardam registos (auditoria, erros): não contam como gravação
	noCodigo: {}, // a mesma verificação escrita à mão no método: { nivel: regex, csrf: regex }
	semSessao: [], // ficheiros de rotas que são públicos de propósito
};

const PROF_MAX = 4;
const PASSOS_MAX = 400;
const min = (xs) => new Set((xs || []).map((x) => String(x).toLowerCase()));
const GRAVA = new Set(['save', 'destroy']);
const LE = new Set(['find', 'findbyid', 'fetch', 'count', 'findbycode']);

/** Middlewares em vigor em cada linha de um ficheiro de rotas: [{ linha, nomes }]. tenant() recomeça do zero. */
export function middlewares(src) {
	src = src.replace(/\r\n?/g, '\n');
	const mask = buildCodeMask(src);
	const linhas = lineIndex(src);
	const out = [];
	for (const m of src.matchAll(/->\s*(?:middleware\s*\(\s*(\[[^\]]*\]|null)|tenant\s*\()/g)) {
		if (!mask[m.index]) continue;
		out.push({ linha: lineOf(linhas, m.index), nomes: [...(m[1] || '').matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1].split(/[:\\]/).pop()) });
	}
	return out;
}
const emVigor = (lista, linha) => lista.filter((x) => x.linha <= linha).at(-1)?.nomes || [];

/** Intervalos de linhas dentro de ciclos: [[de, ate]]. */
export function ciclos(src) {
	src = src.replace(/\r\n?/g, '\n');
	const mask = buildCodeMask(src);
	const linhas = lineIndex(src);
	const out = [];
	for (const m of src.matchAll(/\b(?:foreach|for|while)\s*\(/g)) {
		if (!mask[m.index]) continue;
		// salta a condição: o que lá está corre uma vez (foreach) e não conta
		let i = m.index + m[0].length - 1;
		for (let n = 0; i < src.length; i++) {
			if (!mask[i]) continue;
			if (src[i] === '(') n++;
			else if (src[i] === ')' && --n === 0) break;
		}
		let j = i + 1;
		while (j < src.length && /\s/.test(src[j])) j++;
		if (src[j] !== '{') continue;
		const abre = j;
		for (let n = 0; j < src.length; j++) {
			if (!mask[j]) continue;
			if (src[j] === '{') n++;
			else if (src[j] === '}' && --n === 0) break;
		}
		const [a, b] = [lineOf(linhas, abre), lineOf(linhas, j)];
		if (b > a + 1) out.push([a + 1, b - 1]);
	}
	return out;
}

/** Carrega do grafo o que é preciso para seguir percursos. ler(ficheiro) devolve o texto ou null. */
export function carregar(db, { ler, opcoes = {} } = {}) {
	const op = { ...OPCOES, ...opcoes };
	const json = (t) => {
		try {
			return JSON.parse(t || '{}');
		} catch {
			return {};
		}
	};
	const textos = new Map();
	const texto = (f) => {
		if (!textos.has(f)) textos.set(f, ler?.(f) ?? null);
		return textos.get(f);
	};
	const classes = new Map();
	for (const c of db.prepare("SELECT name, name_l, file, meta FROM symbols WHERE kind IN ('class','trait','interface')").all())
		if (!classes.has(c.name_l)) classes.set(c.name_l, { nome: c.name, ficheiro: c.file, pai: json(c.meta).parent?.split('\\').pop().toLowerCase() || null });
	const metodos = new Map();
	for (const m of db.prepare("SELECT name, name_l, cls, cls_l, file, sline, eline FROM symbols WHERE kind = 'method'").all()) {
		const k = m.name_l.includes('::') ? m.name_l : `${m.cls_l}::${m.name_l}`;
		if (!metodos.has(k)) metodos.set(k, { k, nome: m.name.split('::').pop(), classe: m.cls || m.name.split('::')[0], ficheiro: m.file, linha: m.sline, fim: m.eline });
	}
	const tabelas = new Map(db.prepare("SELECT name_l, meta FROM symbols WHERE kind = 'model'").all().map((x) => [x.name_l.replace(/^model:/, ''), json(x.meta).tabelas || []]));
	const saidas = new Map();
	for (const e of db.prepare("SELECT src_l, dst, dst_l, kind, line FROM edges WHERE kind IN ('calls','static','fn','view') ORDER BY line, rowid").all()) {
		if (!saidas.has(e.src_l)) saidas.set(e.src_l, []);
		saidas.get(e.src_l).push(e);
	}
	const mids = new Map();
	const rotas = db.prepare("SELECT name, file, sline, meta FROM symbols WHERE kind = 'rota'").all().map((r) => {
		const m = json(r.meta);
		if (!mids.has(r.file)) mids.set(r.file, middlewares(texto(r.file) || ''));
		return { id: `${m.verbo} ${m.caminho}`, nome: r.name.replace(/^rota:/, ''), verbo: m.verbo || '', caminho: m.caminho || '', handler: m.handler || '', ficheiro: r.file, linha: r.sline, antes: emVigor(mids.get(r.file), r.sline) };
	});
	// o mesmo endereço pode existir em dois contextos (público e privado)
	const ids = new Map();
	for (const r of rotas) ids.set(r.id, (ids.get(r.id) || 0) + 1);
	for (const r of rotas) if (ids.get(r.id) > 1) r.id += ` (${r.nome})`;
	const cic = new Map();
	return {
		rotas, classes, metodos, tabelas, saidas, texto, op,
		conj: { sessao: min(op.sessao), nivel: min(op.nivel), csrf: min(op.csrf), resposta: min(op.resposta), transacao: min(op.transacao), registos: min(op.registos) },
		ciclosDe(f) {
			if (!cic.has(f)) cic.set(f, ciclos(texto(f) || ''));
			return cic.get(f);
		},
	};
}

/** O método que responde a "Classe::metodo", subindo pelas classes-mãe. */
function resolver(g, k) {
	let [c, m] = k.split('::');
	for (let i = 0; c && i < 6; i++) {
		if (g.metodos.has(`${c}::${m}`)) return g.metodos.get(`${c}::${m}`);
		c = g.classes.get(c)?.pai;
	}
	return null;
}
const raiaDa = (g, c) => (g.tabelas.has(c) ? 'model' : /controller$/.test(c) ? 'controller' : 'servico');

/** O percurso de uma rota: { rota, passos, sinais, semClasse, cortado }. */
export function percurso(g, rota) {
	const passos = [];
	const protecao = { sessao: [], nivel: [], csrf: [] };
	const visto = new Set();
	const c = { semClasse: 0, cortado: false, transacao: false };
	const add = (p) => {
		// passos iguais seguidos juntam-se (×2, ×3…)
		const u = passos.at(-1);
		if (u && u.raia === p.raia && u.titulo === p.titulo && u.prof === p.prof && u.detalhe === p.detalhe) {
			u.vezes++;
			u.ciclo ||= p.ciclo;
			return u;
		}
		passos.push({ i: passos.length, vezes: 1, sinais: [], ...p });
		return passos.at(-1);
	};
	const guarda = (nome, extra) => {
		const n = nome.toLowerCase();
		const tipo = ['sessao', 'nivel', 'csrf'].find((t) => g.conj[t].has(n));
		if (!tipo) return false;
		if (!protecao[tipo].includes(nome)) protecao[tipo].push(nome);
		add({ raia: 'protecao', titulo: nome, detalhe: { sessao: 'confirma quem é', nivel: 'confirma se pode', csrf: 'confirma a origem' }[tipo], ...extra });
		return true;
	};

	add({ raia: 'utilizador', titulo: `${rota.verbo} ${rota.caminho}`, detalhe: rota.nome, prof: 0, ficheiro: rota.ficheiro, linha: rota.linha });
	for (const m of rota.antes) if (m && !guarda(m, { prof: 0, ficheiro: rota.ficheiro, linha: rota.linha, antes: true })) add({ raia: 'protecao', titulo: m, detalhe: 'antes de entrar', prof: 0, ficheiro: rota.ficheiro, linha: rota.linha });
	const ini = resolver(g, rota.handler.split('\\').pop().replace(/[:@]+/, '::').toLowerCase());
	if (!ini) {
		add({ raia: 'controller', titulo: rota.handler || '(função)', detalhe: 'não encontrado no código', prof: 0 });
		return { rota, passos, sinais: [], protecao, semClasse: 0, cortado: false };
	}

	const andar = (met, prof, noCiclo) => {
		visto.add(met.k);
		const ciclosF = g.ciclosDe(met.ficheiro);
		for (const e of g.saidas.get(met.k) || []) {
			if (passos.length >= PASSOS_MAX) return void (c.cortado = true);
			const onde = { prof, de: met.k, ficheiro: met.ficheiro, linha: e.line, ciclo: noCiclo || ciclosF.some(([a, b]) => e.line >= a && e.line <= b) };
			if (e.kind === 'view') {
				add({ raia: 'resposta', titulo: e.dst.replace(/^view:/, ''), detalhe: 'mostra o ecrã', ...onde });
				continue;
			}
			if (e.kind === 'fn') {
				if (g.conj.transacao.has(e.dst_l)) c.transacao = true;
				if (!guarda(e.dst, onde) && g.conj.resposta.has(e.dst_l)) add({ raia: 'resposta', titulo: e.dst, detalhe: 'responde ao pedido', ...onde });
				continue;
			}
			const [cl, me] = e.dst_l.split('::');
			const [Cl, Me] = e.dst.split('::');
			if (g.conj.transacao.has(me)) c.transacao = true;
			if (me === '__construct') continue;
			if (guarda(Me || '', onde)) continue;
			if (cl === '*') {
				c.semClasse++;
				// o save() de um model não leva argumentos; com argumentos é um ficheiro (Excel, imagem…)
				const comArgs = new RegExp(`->\\s*${me}\\s*\\(\\s*[^)\\s]`, 'i').test((g.texto(met.ficheiro) || '').split('\n')[e.line - 1] || '');
				if (GRAVA.has(me) && !comArgs) add({ raia: 'model', titulo: '?::' + Me, detalhe: 'grava, mas não se sabe em que model', grava: true, anonimo: true, ...onde });
				continue;
			}
			if (g.conj.resposta.has(me)) {
				add({ raia: 'resposta', titulo: Me, detalhe: 'responde ao pedido', ...onde });
				continue;
			}
			const alvo = resolver(g, e.dst_l);
			const raia = raiaDa(g, cl);
			const registo = g.conj.registos.has(cl);
			if (raia === 'model' && (GRAVA.has(me) || LE.has(me))) {
				// find()->fetch() são o mesmo passo
				const u = passos.at(-1);
				if (LE.has(me) && u?.raia === 'model' && u.cls === cl && u.le && u.prof === prof && u.linha === e.line) continue;
				add({ raia, titulo: Cl, detalhe: registo ? 'guarda um registo' : GRAVA.has(me) ? (me === 'destroy' ? 'apaga' : 'grava') : 'lê', cls: cl, tabelas: g.tabelas.get(cl), grava: GRAVA.has(me) && !registo, le: LE.has(me), registo, ...onde });
				continue;
			}
			if (!alvo) continue; // biblioteca ou classe do PHP
			const fora = alvo.classe.toLowerCase() !== met.classe.toLowerCase();
			const p = add({ raia: fora || raia !== 'controller' ? raia : 'controller', titulo: `${Cl}::${alvo.nome}`, detalhe: fora ? '' : 'na mesma classe', cls: cl, tabelas: raia === 'model' ? g.tabelas.get(cl) : undefined, registo, ficheiroAlvo: alvo.ficheiro, linhaAlvo: alvo.linha, outroController: fora && raia === 'controller' && alvo.classe.toLowerCase() !== 'controller', ...onde });
			if (!visto.has(alvo.k) && prof + 1 < PROF_MAX && !registo) andar(alvo, prof + 1, onde.ciclo);
			else if (visto.has(alvo.k)) p.repetido = true;
		}
	};
	const corpo = (g.texto(ini.ficheiro) || '').split('\n').slice(ini.linha - 1, ini.fim).join('\n');
	for (const [tipo, rx] of Object.entries(g.op.noCodigo || {})) if (protecao[tipo] && rx && new RegExp(rx, 'i').test(corpo)) protecao[tipo].push('escrita no método');
	const h = add({ raia: 'controller', titulo: `${ini.classe}::${ini.nome}`, detalhe: 'trata o pedido', prof: 0, ficheiro: ini.ficheiro, linha: ini.linha, inicio: true });
	andar(ini, 0, false);
	return { rota, passos, protecao, semClasse: c.semClasse, cortado: c.cortado, sinais: sinais(g, rota, ini, h, passos, protecao, c, corpo) };
}

function sinais(g, rota, ini, h, passos, protecao, c, corpo) {
	const out = [];
	const add = (tipo, grav, titulo, motivo, sugestao, ps) => {
		out.push({ tipo, grav, titulo, motivo, sugestao, passos: ps.map((p) => p.i) });
		for (const p of ps) if (!p.sinais.includes(tipo)) p.sinais.push(tipo);
	};
	const nomes = (ps) => [...new Set(ps.map((p) => p.titulo))].slice(0, 4).join(', ');
	// só contam as gravações do próprio método e das que ele chama diretamente: mais fundo, a causa já é outra
	const gravam = passos.filter((p) => p.grava && p.prof <= 1);
	const publica = (g.op.semSessao || []).some((f) => rota.ficheiro.endsWith(f));
	if (gravam.length && !publica) {
		if (!protecao.sessao.length) add('sem-sessao', 'alta', 'Grava sem confirmar quem é', `O percurso grava (${nomes(gravam)}) e não se vê nenhuma verificação de sessão, nem antes de entrar nem no código.`, 'Confirmar se é pública de propósito. Se não for, exigir sessão.', [h]);
		else if (rota.verbo !== 'GET' && !protecao.nivel.length && !protecao.csrf.length)
			add('so-sessao', 'media', 'Grava só com a sessão', `Qualquer pessoa com sessão chega à gravação (${nomes(gravam)}): não se vê verificação de nível nem de origem do pedido (CSRF).`, 'Confirmar no código se a permissão é vista de outra forma. Se não for, juntar a verificação de nível e o CSRF.', [h]);
	}
	const diretas = passos.filter((p) => p.grava && p.prof === 0);
	if (rota.verbo === 'GET' && diretas.length && !publica) add('get-grava', 'media', 'Um GET que grava', `Abrir este endereço altera dados (${nomes(diretas)}). O browser, um antivírus ou um atualizar da página podem repeti-lo sem querer.`, 'Passar a gravação para POST, ou confirmar que repetir não faz mal.', diretas);
	const ciclo = passos.filter((p) => p.ciclo && p.prof <= 1 && p.raia === 'model' && !p.registo && (p.le || p.grava));
	if (ciclo.length) add('ciclo', 'media', 'Base de dados dentro de um ciclo', `${nomes(ciclo)}: vai à base de dados uma vez por cada linha. Com muitas linhas fica lento.`, 'Ler tudo de uma vez antes do ciclo, ou gravar em bloco. Se forem sempre poucas linhas, pode ficar.', ciclo);
	const varias = new Set(gravam.filter((p) => !p.anonimo).map((p) => p.cls));
	if (varias.size > 1 && !c.transacao) add('sem-transacao', 'media', 'Grava em vários sítios sem transação', `Grava em ${[...varias].map((x) => g.classes.get(x)?.nome || x).join(', ')}. Se falhar a meio, uma parte fica gravada e a outra não.`, 'Confirmar se as gravações dependem umas das outras. Se sim, juntá-las numa transação.', gravam.filter((p) => !p.anonimo));
	if (/controller$/i.test(ini.classe) && /["'`]\s*(?:SELECT\s[\s\S]{1,400}?\sFROM\s|INSERT\s+INTO\s|UPDATE\s+\S+\s+SET\s|DELETE\s+FROM\s)/.test(corpo))
		add('sql', 'baixa', 'SQL escrito no controller', 'As consultas deviam estar no model: aqui não se reaproveitam nem se testam.', 'Mover a consulta para o model.', [h]);
	const outros = passos.filter((p) => p.outroController && p.prof === 0);
	if (outros.length) add('controller', 'baixa', 'Um controller que chama outro', `Chama ${nomes(outros)}. O que é comum aos dois devia estar num serviço.`, 'Quando se mexer aqui, passar a parte comum para um serviço.', outros);
	return out;
}

/** Todas as rotas com os seus sinais (sem os passos), para a lista. */
export function resumoRotas(g) {
	return g.rotas.map((r) => {
		const p = percurso(g, r);
		return { id: r.id, nome: r.nome, handler: r.handler.split('\\').pop(), passos: p.passos.length, sinais: p.sinais.map(({ tipo, grav }) => ({ tipo, grav })) };
	});
}

export const leitorTexto = (raiz) => (f) => {
	try {
		return fs.readFileSync(path.resolve(raiz, f), 'utf-8').replace(/\r\n?/g, '\n');
	} catch {
		return null;
	}
};

/** Markdown de um percurso e dos seus sinais, para uma conversa do projeto. */
export function passagemRaias(lista, { projeto = '', regras = [] } = {}) {
	const l = [`# Percursos a rever${projeto ? ' — ' + projeto : ''}`, '', 'Pistas tiradas do código, por confirmar: nenhuma é uma falha provada.', '', '## O pedido', '', 'Para cada ponto: abrir o código, dizer se é mesmo um problema, propor a alteração e esperar aprovação antes de mexer.', ''];
	if (regras.length) l.push('## Regras do projeto', '', ...regras.map((r) => `- ${r}`), '');
	for (const p of lista) {
		l.push(`## ${p.rota.id}`, '', `Tratado por \`${p.rota.handler}\` (rota em ${p.rota.ficheiro}:${p.rota.linha}).`, '');
		for (const s of p.sinais) l.push(`- **${s.titulo}** — ${s.motivo} ${s.sugestao}`, ...s.passos.slice(0, 6).map((i) => `  - ${p.passos[i].titulo} (${p.passos[i].ficheiro}:${p.passos[i].linha})`));
		l.push('');
	}
	return l.join('\n') + '\n';
}
