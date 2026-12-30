// Segue o que vem no pedido (endereço, formulário, cookies) por dentro do código PHP,
// até aos sítios onde é perigoso chegar sem limpeza: SQL, comandos, ficheiros, HTML,
// redirecionamentos e pedidos a outros servidores.
//
// É uma leitura do texto, não uma execução: na dúvida cala-se (uma verificação que
// reconhece limpa o valor). O que devolve são pistas a confirmar.

const PEDIDO = new Set(['$_GET', '$_POST', '$_REQUEST', '$_COOKIE', '$_FILES']);
const SERVIDOR = /^(HTTP_|REQUEST_URI|QUERY_STRING|PHP_SELF|PATH_INFO|ORIG_PATH_INFO)/;
// funções que devolvem o que recebem, mais ou menos na mesma: a sujidade passa
const PASSA = new Set('trim ltrim rtrim strtolower strtoupper ucfirst ucwords mb_strtolower mb_strtoupper mb_substr substr str_replace str_ireplace urldecode rawurldecode base64_decode json_decode sprintf vsprintf implode join explode array_map array_filter array_values array_merge array_unique array_keys reset end current array_shift array_pop strval stripslashes filter_var_array filter_input_array html_entity_decode nl2br str_pad strrev iconv mb_convert_encoding utf8_decode utf8_encode compact array_column strtr'.split(' '));
const VALIDA = new Set('in_array is_numeric is_int ctype_digit ctype_alnum ctype_alpha ctype_xdigit array_key_exists preg_match checkdate method_exists'.split(' '));
const FICHEIROS = new Set('file_get_contents readfile fopen file unlink file_put_contents copy rename rmdir scandir opendir highlight_file show_source parse_ini_file simplexml_load_file'.split(' '));
const COMANDOS = new Set('exec shell_exec system passthru popen proc_open pcntl_exec'.split(' '));
// nomes que também são de bibliotecas: só pelo nome não se sabe quem é chamado
const COMUNS = new Set('execute query prepare fetch find save get set add update delete insert create send run load open close read write format render view'.split(' '));
const CONSULTAS = new Set('query exec prepare find raw whereraw queryraw executequery execute_query multi_query'.split(' '));

// ------------------------------------------------------------------ tokens
const OPS = ['<<<', '?->', '===', '!==', '<=>', '**=', '...', '??=', '->', '::', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '.=', '+=', '-=', '*=', '/=', '++', '--'];
/** t: v variável · s texto · i nome · n número · o sinal · h HTML fora do PHP */
export function tokens(src) {
	const out = [];
	let i = 0;
	let l = 1;
	const n = src.length;
	const add = (t, v, extra) => out.push({ t, v, l, ...extra });
	const conta = (txt) => {
		for (let k = 0; k < txt.length; k++) if (txt.charCodeAt(k) === 10) l++;
	};
	const html = () => {
		const f = src.slice(i).search(/<\?(?:php\b|=)/i);
		const fim = f < 0 ? n : i + f;
		add('h', '');
		conta(src.slice(i, fim));
		i = fim;
		if (i >= n) return;
		if (src.startsWith('<?=', i)) add('i', 'echo', { curto: true }), (i += 3);
		else i += 5;
	};
	html();
	while (i < n) {
		const c = src[i];
		if (c === '\n') l++, i++;
		else if (c === ' ' || c === '\t' || c === '\r') i++;
		else if (c === '?' && src[i + 1] === '>') add('o', ';'), (i += 2), html();
		else if ((c === '/' && src[i + 1] === '/') || (c === '#' && src[i + 1] !== '[')) {
			while (i < n && src[i] !== '\n' && !(src[i] === '?' && src[i + 1] === '>')) i++;
		} else if (c === '/' && src[i + 1] === '*') {
			let f = src.indexOf('*/', i + 2);
			if (f < 0) f = n;
			conta(src.slice(i, f));
			i = f + 2;
		} else if (c === "'" || c === '"' || c === '`') {
			let k = i + 1;
			while (k < n && src[k] !== c) k += src[k] === '\\' ? 2 : 1;
			const v = src.slice(i + 1, k);
			add('s', v, { vars: c === "'" ? [] : interpoladas(v), aspa: c });
			conta(v);
			i = k + 1;
		} else if (src.startsWith('<<<', i) && /^<<<[ \t]*["']?[A-Za-z_]/.test(src.slice(i, i + 40))) {
			const m = /^<<<[ \t]*(["']?)([A-Za-z_]\w*)\1[^\n]*\n/.exec(src.slice(i, i + 300));
			if (!m) {
				i += 3;
				continue;
			}
			const resto = src.slice(i + m[0].length);
			const f = new RegExp(`(^|\\n)[ \\t]*${m[2]}(?![A-Za-z0-9_])`).exec(resto);
			const corpo = f ? resto.slice(0, f.index) : resto;
			add('s', corpo, { vars: m[1] === "'" ? [] : interpoladas(corpo), aspa: '<' });
			const tudo = m[0].length + (f ? f.index + f[0].length : resto.length);
			conta(src.slice(i, i + tudo));
			i += tudo;
		} else if (c === '$' && /[A-Za-z_]/.test(src[i + 1] || '')) {
			const m = /^\$\w+/.exec(src.slice(i, i + 80))[0];
			add('v', m);
			i += m.length;
		} else if (/[A-Za-z_\\]/.test(c)) {
			const m = /^[\w\\]+/.exec(src.slice(i, i + 200))[0];
			add('i', m);
			i += m.length;
		} else if (/\d/.test(c)) {
			const m = /^[\d.]+/.exec(src.slice(i, i + 40))[0];
			add('n', m);
			i += m.length;
		} else {
			const op = OPS.find((o) => src.startsWith(o, i)) || c;
			add('o', op);
			i += op.length;
		}
	}
	return out;
}
/** Caminhos das variáveis dentro de um texto: "{$a->b}" → $a->b ; "$x[y]" → $x[y]. Um cast não cabe aqui. */
function interpoladas(v) {
	return [...v.matchAll(/(?<!\\)\$([A-Za-z_]\w*)((?:->\w+|\[['"]?\w+['"]?\])*)/g)].map((m) => ('$' + m[1] + m[2]).replace(/\[['"]?(\w+)['"]?\]/g, '->$1'));
}

/** Par de cada parêntese, chaveta e parêntese reto. */
function pares(ts) {
	const par = new Int32Array(ts.length).fill(-1);
	const pilha = [];
	for (let i = 0; i < ts.length; i++) {
		if (ts[i].t !== 'o') continue;
		const v = ts[i].v;
		if (v === '(' || v === '[' || v === '{') pilha.push(i);
		else if (v === ')' || v === ']' || v === '}') {
			const a = pilha.pop();
			if (a !== undefined) (par[a] = i), (par[i] = a);
		}
	}
	return par;
}

/** Funções e métodos de um ficheiro: { classe, nome, params: [{ nome, seguro }], ini, fim }. O que sobra é o «(ficheiro)». */
export function funcoes(ts, par) {
	const out = [];
	let classe = '';
	let fimClasse = -1;
	for (let i = 0; i < ts.length; i++) {
		if (ts[i].t !== 'i') continue;
		const v = ts[i].v.toLowerCase();
		if (i > fimClasse) classe = '';
		if ((v === 'class' || v === 'trait') && ts[i + 1]?.t === 'i' && ts[i - 1]?.v !== '::') {
			let k = i + 1;
			while (k < ts.length && ts[k].v !== '{') k++;
			classe = ts[i + 1].v;
			fimClasse = par[k] ?? ts.length;
		}
		if (v !== 'function') continue;
		const nome = ts[i + 1]?.v === '&' ? ts[i + 2] : ts[i + 1];
		if (nome?.t !== 'i') continue; // função anónima: conta como parte de quem a contém
		const a = ts.indexOf(ts.slice(i, i + 4).find((x) => x.v === '('), i);
		const f = par[a];
		if (a < 0 || f < 0) continue;
		const params = [];
		for (let k = a + 1; k < f; k++) {
			if (ts[k].t !== 'v') continue;
			let j = k - 1;
			while (j > a && ts[j].v !== ',') j--;
			const tipo = ts.slice(j + 1, k).map((x) => x.v.toLowerCase());
			params.push({ nome: ts[k].v, classe: ts[k - 1].t === 'i' ? ts[k - 1].v.split('\\').pop() : null, seguro: tipo.some((x) => ['int', 'float', 'bool'].includes(x)) && !tipo.includes('string') });
			while (k < f && ts[k].v !== ',') k = par[k] > k ? par[k] + 1 : k + 1;
		}
		let k = f + 1;
		while (k < ts.length && ts[k].v !== '{' && ts[k].v !== ';') k++;
		if (ts[k]?.v !== '{') continue;
		out.push({ classe, nome: nome.v, params, ini: k + 1, fim: par[k] < 0 ? ts.length : par[k], linha: ts[i].l });
	}
	return out;
}

// ------------------------------------------------------------------ análise de uma função
const juntar = (a, b) => {
	if (b) for (const x of b) a.add(x);
	return a;
};

/**
 * Marcas de sujidade: 'P' = vem do pedido; 0, 1, 2… = vem do parâmetro n (interessa a quem chama).
 * @returns {{ achados: object[], devolve: Set }}
 */
export function analisar(f, ts, par, { doPedido = false, resumoDe = () => null, limpa = new Set() } = {}) {
	const sujo = new Map(); // caminho -> Set de marcas
	const limpos = new Set();
	const listas = new Set(); // variáveis com chaves 0, 1, 2…: a chave não vem de fora
	const tipos = new Map((f.params || []).filter((p) => p.classe).map((p) => [p.nome, p.classe])); // $x = new Classe
	const achados = [];
	const devolve = new Set();
	f.params?.forEach((p, i) => !p.seguro && sujo.set(p.nome, new Set(doPedido ? ['P', i] : [i])));

	/** Caminho a partir de uma variável: $a->b->c, $a['b'] → $a->b. Devolve [caminho, índice seguinte, chamou?]. */
	const caminho = (i) => {
		let c = ts[i].v;
		let k = i + 1;
		for (;;) {
			const t = ts[k];
			if (!t) break;
			if ((t.v === '->' || t.v === '?->') && ts[k + 1]?.t === 'i') {
				if (ts[k + 2]?.v === '(') return [c, k, true];
				c += '->' + ts[k + 1].v;
				k += 2;
			} else if (t.v === '[' && par[k] > 0) {
				const d = ts[k + 1];
				c += '->' + (par[k] === k + 2 && (d.t === 's' || d.t === 'n') ? d.v : '*');
				k = par[k] + 1;
			} else break;
		}
		return [c, k, false];
	};
	const marcas = (c) => {
		const partes = c.split('->');
		if (/^(tmp_name|size|error)$/.test(partes.at(-1)) && partes.length > 1) return null; // escritos pelo PHP, não por quem envia
		if (partes[0] === '$_SERVER') return partes[1] && SERVIDOR.test(partes[1]) ? new Set(['S']) : null;
		let base = null;
		for (let k = partes.length; k > 0 && !base; k--) {
			const p = partes.slice(0, k).join('->');
			if (limpos.has(p)) return null;
			base = PEDIDO.has(p) ? new Set(['P']) : sujo.get(p);
		}
		return base?.size ? base : null;
	};
	const comCast = (i) => ts[i - 1]?.v === ')' && ts[i - 3]?.v === '(' && /^(int|integer|float|double|bool|boolean)$/i.test(ts[i - 2]?.v || '');
	const argumentos = (abre) => {
		const out = [];
		let a = abre + 1;
		for (let k = abre + 1; k <= par[abre]; k++) {
			if (ts[k].v === ',' || k === par[abre]) {
				if (k > a) out.push([a, k]);
				a = k + 1;
			} else if (par[k] > k) k = par[k];
		}
		return out;
	};
	/** Quem é chamado em ts[i] «(»: { nome, classe?, tipo: funcao|metodo|novo }. */
	const chamada = (i) => {
		const nome = ts[i].v.split('\\').pop();
		const antes = ts[i - 1]?.v;
		if (antes === '->' || antes === '?->') {
			let classe = ts[i - 2]?.t === 'v' ? tipos.get(ts[i - 2].v) || null : null;
			if (ts[i - 2]?.v === '$this') classe = f.classe;
			else if (ts[i - 2]?.v === ')') {
				// (new Classe(...))->metodo
				const a = par[i - 2];
				if (ts[a + 1]?.v === 'new') classe = ts[a + 2]?.v.split('\\').pop();
			}
			return { nome, classe, tipo: 'metodo' };
		}
		if (antes === '::') return { nome, classe: /^(self|static|parent)$/i.test(ts[i - 2]?.v) ? f.classe : ts[i - 2]?.v.split('\\').pop(), tipo: 'metodo' };
		return { nome, tipo: antes === 'new' ? 'novo' : 'funcao' };
	};

	/** Marcas do valor de ts[a..b[ (null se limpo). */
	const valor = (a, b) => {
		// numa condição «x ? y : z» só contam os dois resultados
		for (let k = a; k < b; k++) {
			if (ts[k].v === '?') a = k + 1;
			else if (par[k] > k) k = par[k];
		}
		const out = new Set();
		// uma comparação dá verdadeiro ou falso, não o valor
		for (let k = a; k < b; k++) {
			if (/^(===?|!==?|<=?|>=?|&&|\|\||instanceof)$/.test(ts[k].v) && ts[k].t !== 's') return null;
			if (par[k] > k) k = par[k];
		}
		for (let k = a; k < b; k++) {
			const t = ts[k];
			if (t.t === 's') {
				for (const v of t.vars) juntar(out, marcas(v));
			} else if (t.t === 'v') {
				const [c, seg, chamou] = caminho(k);
				if (!chamou && !comCast(k)) juntar(out, marcas(c));
				k = seg - 1;
			} else if (t.t === 'i' && ts[k + 1]?.v === '(' && par[k + 1] > 0) {
				const q = chamada(k);
				const fim = par[k + 1];
				const nome = q.nome.toLowerCase();
				const args = argumentos(k + 1);
				if (comCast(k)) {
					/* limpo */
				} else if (q.tipo === 'funcao' && nome === 'filter_input') {
					if (!ts.slice(k, fim).some((x) => /^FILTER_(VALIDATE_(INT|FLOAT|BOOL|BOOLEAN|EMAIL)|SANITIZE_NUMBER_INT)$/.test(x.v))) out.add('P');
				} else if (q.tipo === 'funcao' && nome === 'filter_var') {
					if (!ts.slice(k, fim).some((x) => /^FILTER_(VALIDATE_(INT|FLOAT|BOOL|BOOLEAN|EMAIL)|SANITIZE_NUMBER_INT)$/.test(x.v)) && args[0]) juntar(out, valor(...args[0]));
				} else if (q.tipo === 'funcao' && PASSA.has(nome) && !limpa.has(nome)) {
					// array_map('intval', …) e array_map(fn ($x) => (int) $x, …) limpam
					if (nome === 'array_map' && args[0] && ts.slice(...args[0]).some((x, j, l) => /^(intval|floatval|boolval)$/i.test(x.v) || (x.v === '(' && /^(int|float)$/i.test(l[j + 1]?.v || '')))) {
						k = fim;
						continue;
					}
					for (const x of args) juntar(out, valor(...x));
				} else if (q.tipo !== 'novo' && !limpa.has(nome)) {
					const r = resumoDe(q);
					for (const m of r?.devolve || []) typeof m === 'string' ? out.add(m) : args[m] && juntar(out, valor(...args[m]));
				}
				k = fim;
			} else if (t.v === '(' || t.v === '[') {
				const fim = par[k] > 0 && par[k] < b ? par[k] : b;
				if (!comCast(k)) {
					// uma lista: cada elemento por si
					for (const x of argumentos(k)) {
						let [p, q2] = x;
						const seta = ts.slice(p, q2).findIndex((y) => y.v === '=>');
						if (seta >= 0) p += seta + 1;
						juntar(out, valor(p, q2));
					}
				}
				k = fim;
			}
		}
		return out.size ? out : null;
	};
	const achar = (tipo, linha, ms, extra = {}) => {
		if (!ms?.size) return;
		// o endereço do próprio pedido não leva a outro sítio, e uma resposta que não é HTML não corre no browser
		if ((tipo === 'redirect' || tipo === 'ssrf') && [...ms].every((x) => x === 'S')) return;
		if (tipo === 'xss' && semHtml) return;
		achados.push({ tipo, linha, marcas: ms, ...extra });
	};
	const semHtml = ts.slice(f.ini, f.fim).some((x) => x.t === 's' && /^content-type:\s*(application|text\/(plain|csv)|image)/i.test(x.v));

	const limpar = (a, b) => {
		for (let k = a; k < b; k++) {
			// LISTA[$x] ?? null: só passa o que está na lista
			if (ts[k].t === 'i' && ts[k + 1]?.v === '[' && ts[k + 2]?.t === 'v' && par[k + 1] > 0 && ts[par[k + 1] + 1]?.v === '??') limpos.add(caminho(k + 2)[0]);
			if (ts[k].t !== 'i' || ts[k + 1]?.v !== '(') continue;
			const nome = ts[k].v.toLowerCase();
			if (nome === 'isset') {
				// isset(LISTA[$x]): só passa o que está na lista
				for (let j = k + 2; j < par[k + 1]; j++) if (ts[j].v === '[' && ts[j - 1].t === 'i' && ts[j + 1].t === 'v') limpos.add(caminho(j + 1)[0]);
			}
			if (!VALIDA.has(nome) && !limpa.has(nome)) continue;
			const args = argumentos(k + 1);
			if (nome === 'preg_match') {
				// valida se estiver presa ao início, ou se procurar «..» e barras (recusa de caminhos)
				if (args[1] && /^.\^|\\\.\\\./.test(ts[args[0]?.[0]]?.v || '')) for (let j = args[1][0]; j < args[1][1]; j++) if (ts[j].t === 'v') limpos.add(caminho(j)[0]);
				continue;
			}
			for (const [x] of args.slice(0, 2)) if (ts[x].t === 'v') limpos.add(caminho(x)[0]);
		}
	};

	const perigos = (a, b) => {
		for (let k = a; k < b; k++) {
			const t = ts[k];
			if (t.t === 's' && t.aspa === '`') {
				const m = new Set();
				for (const v of t.vars) juntar(m, marcas(v));
				achar('comando', t.l, m);
			}
			if (t.t !== 'i') continue;
			const v = t.v.toLowerCase();
			if ((v === 'echo' || v === 'print') && ts[k - 1]?.v !== '->') {
				let fim = k + 1;
				while (fim < b && ts[fim].v !== ';') fim = par[fim] > fim ? par[fim] + 1 : fim + 1;
				let p = k + 1;
				for (let j = k + 1; j <= fim; j++) {
					if (ts[j]?.v === ',' || j === fim) achar('xss', t.l, valor(p, j)), (p = j + 1);
					else if (par[j] > j) j = par[j];
				}
			}
			if (/^(include|require)(_once)?$/.test(v)) achar('ficheiro', t.l, valor(k + 1, b), { inclui: true });
			if (ts[k + 1]?.v !== '(' || par[k + 1] < 0) continue;
			const q = chamada(k);
			const args = argumentos(k + 1);
			const arg = (n) => (args[n] ? valor(...args[n]) : null);
			if (q.tipo === 'funcao') {
				if (FICHEIROS.has(v) && !(args[0] && ts[args[0][0]].v === 'php://input')) achar(['file_get_contents', 'fopen'].includes(v) && /^https?:/i.test(ts[args[0]?.[0]]?.v || '') ? '' : 'ficheiro', t.l, ['file_get_contents', 'fopen'].includes(v) && /^https?:/i.test(ts[args[0]?.[0]]?.v || '') ? null : arg(0));
				else if (COMANDOS.has(v)) achar('comando', t.l, arg(0));
				else if (v === 'eval' || v === 'create_function' || v === 'assert') achar('codigo', t.l, arg(0));
				else if (v === 'unserialize' && !ts.slice(k, par[k + 1]).some((x) => x.v === 'allowed_classes')) achar('codigo', t.l, arg(0));
				else if (v === 'extract') achar('codigo', t.l, arg(0));
				else if (v === 'curl_init') achar('ssrf', t.l, comecaFixo(args[0]) ? null : arg(0));
				else if (v === 'curl_setopt' && ts[args[1]?.[0]]?.v === 'CURLOPT_URL') achar('ssrf', t.l, comecaFixo(args[2]) ? null : arg(2));
				else if (v === 'header' && /^location:/i.test(ts[args[0]?.[0]]?.v || '')) achar('redirect', t.l, /^location:\s*(\/[^/]|https?:\/\/[^$]+\/|[^$\s])/i.test(ts[args[0][0]].v.replace(/^location:\s*$/i, '')) || constanteDepois(args[0]) ? null : arg(0));
				else if (/^mysqli?_(query|multi_query|real_query)$|^pg_query$/.test(v)) achar('sql', t.l, arg(v.startsWith('mysqli') || v === 'pg_query' ? 1 : 0) || (v === 'pg_query' ? arg(0) : null));
			}
			if (q.tipo !== 'novo') {
				if (q.tipo === 'metodo' && CONSULTAS.has(v)) achar('sql', t.l, arg(0));
				const r = resumoDe(q);
				for (const s of r?.achados || []) {
					const m = new Set();
					for (const x of s.marcas) if (typeof x === 'number') juntar(m, arg(x));
					if (m.size) achar(s.tipo, t.l, m, { em: s.em || r.onde, linhaEm: s.linhaEm || s.linha, inclui: s.inclui });
				}
			}
		}
	};
	/** O endereço começa por um servidor fixo: "https://api.x.pt/…$var" ou CONSTANTE . $var */
	const comecaFixo = (a) => a && ((ts[a[0]].t === 's' && /^https?:\/\/[^/$]+\//i.test(ts[a[0]].v)) || (ts[a[0]].t === 'i' && ts[a[0] + 1]?.v !== '('));
	const constanteDepois = (a) => ts[a[0]].v.trim().toLowerCase() === 'location:' && ts[a[0] + 1]?.v === '.' && ts[a[0] + 2]?.t === 'i' && ts[a[0] + 3]?.v !== '(';

	// instrução a instrução, pela ordem do texto
	let a = f.ini;
	for (let i = f.ini; i <= f.fim && i < ts.length + 1; i++) {
		const fimDeInstrucao = i === f.fim || i === ts.length || (ts[i].t === 'o' && (ts[i].v === ';' || ts[i].v === '{' || ts[i].v === '}')) || ts[i].t === 'h';
		if (!fimDeInstrucao) {
			if (ts[i].v === '(' && par[i] > i && !ts.slice(i, par[i]).some((x) => x.v === '{')) i = par[i];
			continue;
		}
		if (i > a) {
			perigos(a, i);
			limpar(a, i);
			const p = ts[a];
			if (p.t === 'i' && p.v.toLowerCase() === 'return') juntar(devolve, valor(a + 1, i));
			if (p.t === 'i' && p.v.toLowerCase() === 'foreach' && par[a + 1] > 0) {
				const e = par[a + 1];
				let como = a + 2;
				while (como < e && ts[como].v.toLowerCase() !== 'as') como++;
				const m = valor(a + 2, como);
				const lista = ts.slice(a + 2, como).some((x) => /^(explode|array_values)$/.test(x.v)) || listas.has(ts[a + 2].t === 'v' ? caminho(a + 2)[0] : '');
				for (let k = como; k < e; k++) {
					if (ts[k].t !== 'v') continue;
					// a chave só vem de fora quando se percorre o próprio pedido
					const mk = m && ts[k + 1]?.v === '=>' ? (lista ? null : new Set([...m].filter((x) => x === 'P'))) : m;
					mk?.size ? sujo.set(ts[k].v, new Set(mk)) : sujo.delete(ts[k].v);
					limpos.delete(ts[k].v);
				}
			}
			// atribuições, também dentro de um if (…)
			for (let k = a; k < i; k++) {
				if (ts[k].t !== 'v') continue;
				const [c, seg, chamou] = caminho(k);
				const op = ts[seg]?.v;
				if (chamou || (op !== '=' && op !== '.=' && op !== '??=')) {
					k = Math.max(k, seg - 1);
					continue;
				}
				let fim = seg + 1;
				while (fim < i && ts[fim].v !== ')' && ts[fim].v !== ',') fim = par[fim] > fim ? par[fim] + 1 : fim + 1;
				const m = valor(seg + 1, fim);
				if (op === '=') {
					const nv = ts.slice(seg + 1, seg + 4).findIndex((x) => x.v === 'new');
					if (nv >= 0 && ts[seg + 2 + nv]?.t === 'i') tipos.set(c, ts[seg + 2 + nv].v.split('\\').pop());
					else tipos.delete(c);
					ts.slice(seg + 1, fim).some((x) => /^(explode|array_values)$/.test(x.v)) ? listas.add(c) : listas.delete(c);
				}
				const alvo = c.endsWith('->*') ? c.slice(0, -3) : c;
				if (m) {
					sujo.set(alvo, op === '=' && alvo === c ? new Set(m) : juntar(new Set(sujo.get(alvo)), m));
					for (const x of [...limpos]) if (x === alvo || x.startsWith(alvo + '->')) limpos.delete(x);
				} else if (op === '=' && alvo === c) {
					if (c.includes('->')) limpos.add(c);
					else {
						sujo.delete(c);
						for (const x of [...sujo.keys()]) if (x.startsWith(c + '->')) sujo.delete(x);
					}
				}
				k = seg;
			}
		}
		a = i + 1;
	}
	return { achados, devolve };
}

/**
 * Todo o código de uma vez. ficheiros: [{ ficheiro, texto }]; entradas: Set de "classe::metodo" que recebem o pedido.
 * @returns {object[]} [{ tipo, ficheiro, linha, metodo, em?, linhaEm? }]
 */
export function seguirPedido(ficheiros, { entradas = new Set(), limpa = [] } = {}) {
	const L = new Set(limpa.map((x) => x.toLowerCase()));
	const fs = [];
	const porNome = new Map();
	const porClasse = new Map();
	for (const { ficheiro, texto } of ficheiros) {
		const ts = tokens(texto);
		const par = pares(ts);
		const dentro = funcoes(ts, par);
		const todas = [...dentro];
		// o código solto do ficheiro (vistas, scripts): tudo o que não está dentro de uma função
		const solto = ts.filter((_, i) => !dentro.some((d) => i >= d.ini && i < d.fim));
		todas.push({ classe: '', nome: '(ficheiro)', params: [], ini: 0, fim: solto.length, linha: 1, ts: solto, par: pares(solto) });
		for (const f of todas) {
			const x = { ts, par, ...f, ficheiro, resumo: null };
			fs.push(x);
			if (f.nome === '(ficheiro)') continue;
			const k = f.nome.toLowerCase();
			if (!porNome.has(k)) porNome.set(k, []);
			porNome.get(k).push(x);
			if (f.classe) porClasse.set(`${f.classe}::${f.nome}`.toLowerCase(), x);
		}
	}
	const resumoDe = (q) => {
		const n = q.nome.toLowerCase();
		const x = q.classe ? porClasse.get(`${q.classe.toLowerCase()}::${n}`) : q.tipo === 'funcao' ? porNome.get(n)?.find((y) => !y.classe) : !COMUNS.has(n) && porNome.get(n)?.length === 1 ? porNome.get(n)[0] : null;
		return x?.resumo || null;
	};
	const nome = (f) => (f.classe ? `${f.classe}::${f.nome}` : f.nome);
	const chave = (r) => r.achados.length + '|' + r.devolve.size;
	for (let volta = 0; volta < 4; volta++) {
		let mudou = false;
		for (const f of fs) {
			const r = analisar(f, f.ts, f.par, { doPedido: entradas.has(nome(f).toLowerCase()), resumoDe, limpa: L });
			r.onde = nome(f);
			r.achados = r.achados.filter((x) => x.tipo);
			if (!f.resumo || chave(f.resumo) !== chave(r)) mudou = true;
			f.resumo = r;
		}
		if (!mudou) break;
	}
	const out = [];
	const vistos = new Set();
	for (const f of fs)
		for (const x of f.resumo.achados) {
			if (!x.marcas.has('P') && !x.marcas.has('S')) continue;
			const k = `${x.tipo}|${f.ficheiro}|${x.linha}`;
			if (vistos.has(k)) continue;
			vistos.add(k);
			out.push({ tipo: x.tipo, ficheiro: f.ficheiro, linha: x.linha, metodo: nome(f), em: x.em, linhaEm: x.linhaEm, inclui: x.inclui });
		}
	return out;
}
