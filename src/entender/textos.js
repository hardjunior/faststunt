// Textos do modo "Entender": o que se sabe sem IA (docblocks, ligações) e os
// pedidos ao Ollama local para as explicações em linguagem simples.
// Nada aqui escreve no projeto: lê ficheiros e devolve texto.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildCodeMask, findMethods } from '../php/lexer.js';

/** Sobe quando os pedidos mudam de forma: os textos antigos são escritos de novo. */
export const VERSAO_PEDIDO = '3';

export const impressao = (...partes) => crypto.createHash('sha1').update(partes.join('\u0000')).digest('hex').slice(0, 16);

const NOME_TIPO = { controller: 'controller', service: 'serviço', model: 'model', classe: 'classe', helper: 'utilitário', interface: 'interface', trait: 'trait', enum: 'enum', tabela: 'tabela', view: 'ecrã', rota: 'grupo de rotas', migracao: 'migração', teste: 'teste' };
export const nomeTipo = (t) => NOME_TIPO[t] || t;

/** Texto de um docblock sem os marcadores nem as anotações (@param, @tabela...). */
export function limparDoc(doc) {
	return String(doc || '')
		.replace(/^\/\*\*|\*\/$/g, '')
		.split('\n')
		.map((l) => l.replace(/^\s*\*\s?/, '').trim())
		.filter((l) => l && !l.startsWith('@'))
		.join(' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Docblock da classe e lista de métodos (nome + 1.ª linha do docblock), a partir do ficheiro. */
export function lerClasse(ficheiro, nome) {
	let src;
	try {
		src = fs.readFileSync(ficheiro, 'utf-8').replace(/\r\n?/g, '\n');
	} catch {
		return null;
	}
	const mask = buildCodeMask(src);
	const decl = new RegExp(`^\\s*(?:abstract\\s+|final\\s+|readonly\\s+)*(?:class|interface|trait|enum)\\s+${nome}\\b`, 'm').exec(src);
	let doc = '';
	if (decl) {
		const antes = src.slice(0, decl.index);
		const fim = antes.lastIndexOf('*/');
		const ini = antes.lastIndexOf('/**');
		if (ini !== -1 && fim > ini && antes.slice(fim + 2).trim() === '') doc = limparDoc(antes.slice(ini, fim + 2));
	}
	// docblock que só repete o nome da classe (ou quase vazio) não explica nada
	doc = doc
		.replace(/^(my)?class\s+\w+\s*[-—–:.]?\s*/i, '')
		.replace(new RegExp(`^${nome}\\s*[-—–:.]\\s*`, 'i'), '')
		.trim();
	if (doc.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() === nome.toLowerCase() || doc.length < 12) doc = '';
	const metodos = findMethods(src, mask).map((m) => {
		const d = m.start < m.sigStart ? limparDoc(src.slice(m.start, m.sigStart)) : '';
		const vis = /\b(private|protected)\b/.exec(m.sig)?.[1] || 'public';
		return { nome: m.name, vis, doc: d.split(/(?<=[.!?])\s/)[0].slice(0, 140), linhas: m.eline - m.sline + 1 };
	});
	return { doc, metodos, linhas: src.split('\n').length };
}

/** Primeira(s) frase(s) de um texto, até `max` caracteres. */
export function frases(texto, n = 2, max = 320) {
	const partes = String(texto || '')
		.replace(/\s+/g, ' ')
		.trim()
		.split(/(?<=[.!?])\s+/)
		.filter(Boolean)
		.slice(0, n);
	let s = partes.join(' ');
	if (s.length > max) s = s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
	return s;
}

const lista = (xs, n = 6) => {
	const u = [...new Set(xs)].filter(Boolean);
	if (!u.length) return '';
	const a = u.slice(0, n);
	const resto = u.length - a.length;
	const base = a.length > 1 ? a.slice(0, -1).join(', ') + ' e ' + a.at(-1) : a[0];
	return resto > 0 ? `${a.join(', ')} e mais ${resto}` : base;
};

/**
 * Texto feito só a partir do grafo (sem IA), para cada tipo de nó.
 * viz = { usadoPor: [{nome,tipo}], usa: [{nome,tipo}] }
 */
export function textoBase(no, viz = { usadoPor: [], usa: [] }, info = null) {
	const por = (tipos) => viz.usadoPor.filter((x) => tipos.includes(x.tipo)).map((x) => x.nome);
	const usa = (tipos) => viz.usa.filter((x) => tipos.includes(x.tipo)).map((x) => x.nome);
	switch (no.tipo) {
		case 'tabela': {
			const m = por(['model']);
			const outros = por(['controller', 'service', 'classe']);
			return `Tabela da base de dados ${no.nome}.` + (m.length ? ` É lida e gravada através de ${lista(m)}.` : outros.length ? ` É usada diretamente por ${lista(outros)}.` : ' Nenhuma classe do código indexado a usa.');
		}
		case 'view': {
			const c = por(['controller', 'service', 'classe']);
			return `Ecrã ${no.nome}.` + (c.length ? ` É mostrado por ${lista(c)}.` : '') + (no.avisos?.length ? ' O ficheiro do ecrã não foi encontrado.' : '');
		}
		case 'rota': {
			const c = usa(['controller']);
			return `${no.rotas || 0} endereço(s) que começam por ${no.nome.replace(/^rotas\s+/, '')}.` + (c.length ? ` São tratados por ${lista(c)}.` : '');
		}
		case 'migracao':
			return `Migração ${no.nome}: uma alteração à estrutura da base de dados, aplicada pela consola.`;
		case 'teste':
			return `Teste ${no.nome}: confirma automaticamente que o comportamento esperado se mantém.`;
		default: {
			const doc = info?.doc ? frases(info.doc, 2) : '';
			const pub = info?.metodos?.filter((m) => m.vis === 'public' && !m.nome.startsWith('__')).length ?? 0;
			const quem = viz.usadoPor.map((x) => x.nome);
			let s = doc || `${nomeTipo(no.tipo)[0].toUpperCase() + nomeTipo(no.tipo).slice(1)} ${no.nome}.`;
			if (pub) s += ` Tem ${pub} método(s) públicos.`;
			if (quem.length) s += ` É usado por ${lista(quem, 4)}.`;
			return s;
		}
	}
}

const REGRAS_ESCRITA = 'Escreve em português de Portugal: "gestão" (não "gerenciamento"), "equipa", "ecrã", "ficheiro", "utilizador", "registo". Frases curtas e simples, para quem chega agora ao projeto. Usa só o que está nos dados abaixo: não inventes o tipo de empresa, clientes nem funcionalidades. Texto corrido, sem listas, sem negrito e sem introdução ("Aqui está…"). Nunca uses "você": escreve no imperativo ("abre", "começa por"). Não repitas listas de métodos.';

// O modelo pequeno escapa-se para o português do Brasil: troca-se o mais comum.
const PT_PT = [
	[/\bgerenciamento\b/gi, 'gestão'],
	[/\bgerenciar\b/gi, 'gerir'],
	[/\bgerencia\b/gi, 'gere'],
	[/\bgerenciam\b/gi, 'gerem'],
	[/\bequipe(s?)\b/gi, 'equipa$1'],
	[/\busuários?\b/gi, (m) => (m.endsWith('s') ? 'utilizadores' : 'utilizador')],
	[/\barquivos?\b/gi, (m) => (m.endsWith('s') ? 'ficheiros' : 'ficheiro')],
	[/\btelas?\b/gi, (m) => (m.endsWith('s') ? 'ecrãs' : 'ecrã')],
	[/\bregistros?\b/gi, (m) => (m.endsWith('s') ? 'registos' : 'registo')],
	[/\bcadastr(o|os|ar|ados?)\b/gi, (m) => (/os$/.test(m) ? 'registos' : /o$/.test(m) ? 'registo' : /ados?$/.test(m) ? 'registado' + (m.endsWith('s') ? 's' : '') : 'registar')],
	[/\b(ajudar|ajuda|permite|levar|guiar)\s+você\s+a\b/gi, (m) => m.replace(/\s+você/i, '')],
	[/\bvocê\s+(\S)/gi, '$1'], // leva a letra seguinte, que herda a maiúscula de «Você»
	[/\bcontrole\b/gi, 'controlo'],
	[/\bAlém disso, ela\b/g, 'Além disso,'],
	[/(^|[.!?]\s+)Ela\s/g, '$1A classe '],
];
const manterMaiuscula = (orig, novo) => (orig[0] === orig[0].toUpperCase() && orig[0] !== orig[0].toLowerCase() ? novo[0].toUpperCase() + novo.slice(1) : novo);
export function ptPt(texto) {
	let t = String(texto || '');
	for (const [rx, sub] of PT_PT) t = t.replace(rx, (m, ...g) => manterMaiuscula(m, typeof sub === 'function' ? sub(m) : sub.replace('$1', g[0] ?? '')));
	return t;
}

/** Pedido ao modelo para uma classe. Devolve { prompt, entrada } (a entrada decide se é preciso refazer). */
export function pedidoClasse(no, info, viz) {
	const pub = (info?.metodos || []).filter((m) => m.vis === 'public' && !m.nome.startsWith('__'));
	const met = pub
		.slice(0, 25)
		.map((m) => (m.doc ? `${m.nome} (${m.doc})` : m.nome))
		.join('; ');
	const entrada = [
		`Classe PHP: ${no.nome} (tipo: ${nomeTipo(no.tipo)}, pasta: ${no.pasta}${no.dominio ? `, área: ${no.dominio}` : ''})`,
		info?.doc ? `Comentário do autor: ${frases(info.doc, 4, 600)}` : 'Comentário do autor: (nenhum)',
		met ? `Métodos públicos: ${met}` : '',
		viz.usadoPor.length ? `Usada por: ${viz.usadoPor.slice(0, 10).map((x) => `${x.nome} (${nomeTipo(x.tipo)})`).join(', ')}` : 'Usada por: (ninguém no código indexado)',
		viz.usa.length ? `Usa: ${viz.usa.slice(0, 12).map((x) => `${x.nome} (${nomeTipo(x.tipo)})`).join(', ')}` : '',
	]
		.filter(Boolean)
		.join('\n');
	const prompt = `${REGRAS_ESCRITA}\n\n${entrada}\n\nResponde APENAS com JSON: {"resumo": "2 ou 3 frases: para que serve esta classe e quando entra em ação", "etiquetas": ["palavra", "palavra", "palavra"], "conceito": "uma frase sobre uma ideia de programação que se vê aqui (ex.: herança, validação, transação), ou texto vazio"}\nNas etiquetas põe 3 a 5 palavras do negócio (ex.: "frota", "km diário").`;
	return { prompt, entrada };
}

export function pedidoDominio(dom, membros) {
	const linhas = membros.slice(0, 18).map((m) => `- ${m.nome} (${nomeTipo(m.tipo)}): ${frases(m.resumo, 1, 160)}`);
	const entrada = [`Área do negócio: ${dom.nome}`, dom.resumoConfig ? `Descrição dada pela equipa: ${dom.resumoConfig}` : '', `Peças (${dom.total} no total):`, ...linhas, dom.tabelas.length ? `Tabelas: ${dom.tabelas.slice(0, 20).join(', ')}` : ''].filter(Boolean).join('\n');
	const prompt = `${REGRAS_ESCRITA}\n\n${entrada}\n\nResponde APENAS com JSON: {"resumo": "2 ou 3 frases: o que esta área faz para a empresa e como as peças se ligam", "etiquetas": ["palavra", "palavra", "palavra"]}\nNas etiquetas põe 3 a 5 palavras do negócio.`;
	return { prompt, entrada };
}

export function pedidoProjeto(projeto, dominios, descricao = '') {
	const entrada = [`Projeto: ${projeto}`, descricao ? `Descrição dada pela equipa: ${descricao}` : '', 'Áreas do negócio:', ...dominios.slice(0, 16).map((d) => `- ${d.nome} (${d.total} peças): ${frases(d.resumo, 1, 180)}`)].filter(Boolean).join('\n');
	const prompt = `${REGRAS_ESCRITA}\n\n${entrada}\n\nResponde APENAS com JSON: {"resumo": "3 ou 4 frases: o que é este sistema, para quem é, e as grandes áreas"}`;
	return { prompt, entrada };
}

export function pedidoPasso(passo, contexto) {
	const entrada = [`Passo do tour: ${passo.titulo}`, contexto].join('\n');
	const prompt = `${REGRAS_ESCRITA}\n\nEstás a guiar uma pessoa nova pelo código, um passo de cada vez.\n${entrada}\n\nResponde APENAS com JSON: {"texto": "3 a 5 frases: o que se vê neste passo, por onde começar a ler e como se liga ao resto"}`;
	return { prompt, entrada };
}

const GENERICAS = new Set(['php', 'classe', 'class', 'controller', 'controllers', 'model', 'models', 'service', 'services', 'serviço', 'código', 'code', 'mvc']);

/** Limpa o que o modelo devolveu: tamanhos, etiquetas repetidas ou genéricas, marcas de código. */
/** Etiquetas úteis: sem repetidas, genéricas, números soltos nem a instrução copiada ("3 a 5 palavras-chave"). */
export function filtrarEtiquetas(lista) {
	const vistas = new Set();
	return (Array.isArray(lista) ? lista : [])
		.map((e) => ptPt(String(e).toLowerCase().replace(/[`"#]/g, '').trim()))
		.filter((e) => e && e.length >= 3 && e.length <= 28 && !/^\d+$/.test(e) && !/palavra|etiqueta/.test(e) && !GENERICAS.has(e) && !vistas.has(e) && vistas.add(e))
		.slice(0, 5);
}

export function limparMarkdown(v) {
	return String(v ?? '')
		.replace(/`/g, '')
		.replace(/\*\*|__/g, '')
		.replace(/^\s*(aqui está|aqui estão|segue|seguem|este é|esta é)[^:\n]*:\s*/i, '')
		.replace(/^\s*aqui (está|estão)[^.!?\n]*[.!?]\s*/i, '')
		.replace(/(^|\n)\s*(\d+[.)]|[-*•])\s+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

export function limparResposta(obj) {
	const txt = (v, n, max) => frases(ptPt(limparMarkdown(v)), n, max);
	const out = {};
	if (obj?.resumo) out.resumo = txt(obj.resumo, 3, 460);
	if (obj?.texto) out.texto = txt(obj.texto, 5, 700);
	if (Array.isArray(obj?.etiquetas)) out.etiquetas = filtrarEtiquetas(obj.etiquetas);
	if (obj?.conceito) out.conceito = txt(obj.conceito, 1, 220);
	return out;
}

/** Um pedido ao Ollama (/api/generate, resposta em JSON). Lança erro com mensagem clara. */
export async function perguntarOllama(url, modelo, prompt, { timeoutMs = 180000, fetchFn = fetch } = {}) {
	const ac = new AbortController();
	const t = setTimeout(() => ac.abort(), timeoutMs);
	let res;
	try {
		res = await fetchFn(String(url).replace(/\/$/, '') + '/api/generate', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			// repeat_penalty: sem ele o modelo pequeno repete-se até ao limite e o JSON fica cortado
			body: JSON.stringify({ model: modelo, prompt, stream: false, format: 'json', keep_alive: '10m', options: { temperature: 0.2, num_predict: 420, repeat_penalty: 1.15 } }),
			signal: ac.signal,
		});
	} catch (e) {
		throw new Error(e.name === 'AbortError' ? `o Ollama não respondeu em ${Math.round(timeoutMs / 1000)} s` : `não consegui falar com o Ollama em ${url} (${e.message})`);
	} finally {
		clearTimeout(t);
	}
	if (!res.ok) {
		const corpo = await res.text().catch(() => '');
		throw new Error(res.status === 404 ? `o modelo "${modelo}" não está instalado no Ollama (ollama pull ${modelo})` : `Ollama respondeu HTTP ${res.status}: ${corpo.slice(0, 200)}`);
	}
	const j = await res.json();
	return lerRespostaJson(j.response);
}

/** JSON do modelo; se veio cortado (limite de tokens), aproveita o texto que já lá está. */
export function lerRespostaJson(texto) {
	const t = String(texto || '');
	try {
		return JSON.parse(t);
	} catch {
		/* cortado ou com lixo à volta */
	}
	const m = /\{[\s\S]*\}/.exec(t);
	if (m)
		try {
			return JSON.parse(m[0]);
		} catch {
			/* segue */
		}
	const campo = /"(texto|resumo)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(t);
	if (campo) {
		let v = campo[2].replace(/\\$/, '');
		try {
			v = JSON.parse(`"${v}"`);
		} catch {
			v = v.replace(/\\n/g, ' ').replace(/\\"/g, '"');
		}
		// texto cortado: fica até à última frase completa
		const fim = Math.max(v.lastIndexOf('. '), v.lastIndexOf('.\n'), v.endsWith('.') ? v.length - 1 : -1);
		if (fim > 40) v = v.slice(0, fim + 1);
		if (v.trim().length > 20) return { [campo[1]]: v };
	}
	throw new Error('o modelo não devolveu JSON');
}

/** Caminho absoluto do ficheiro de um nó. */
export const ficheiroDe = (ctx, no) => (no.ficheiro ? path.resolve(ctx.raiz, no.ficheiro) : null);
