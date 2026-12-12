// Lexer PHP leve — porta fiel de public/src/tools/extract_php.py.
// Respeita strings, heredocs/nowdocs e comentários, para que chavetas dentro
// de texto não enganem a deteção de fronteiras dos métodos.

export const CHARS_PER_TOKEN = 3.3;

/**
 * Máscara de código: Uint8Array com 1 onde o caractere é código "normal"
 * (fora de string, comentário, heredoc/nowdoc). Um único passo O(n).
 * @param {string} src
 * @returns {Uint8Array}
 */
export function buildCodeMask(src) {
	const n = src.length;
	const mask = new Uint8Array(n).fill(1);
	let i = 0;
	while (i < n) {
		const c = src[i];
		const nxt = i + 1 < n ? src[i + 1] : '';

		// Comentário de linha // ou # (mas não o atributo PHP 8 '#[')
		if ((c === '/' && nxt === '/') || (c === '#' && nxt !== '[')) {
			while (i < n && src[i] !== '\n') {
				mask[i] = 0;
				i++;
			}
			continue;
		}

		// Comentário de bloco /* ... */
		if (c === '/' && nxt === '*') {
			mask[i] = 0;
			if (i + 1 < n) mask[i + 1] = 0;
			i += 2;
			while (i < n && !(src[i] === '*' && i + 1 < n && src[i + 1] === '/')) {
				mask[i] = 0;
				i++;
			}
			if (i < n) {
				mask[i] = 0;
				if (i + 1 < n) mask[i + 1] = 0;
				i += 2;
			}
			continue;
		}

		// Strings entre plicas/aspas e backticks
		if (c === "'" || c === '"' || c === '`') {
			const quote = c;
			mask[i] = 0;
			i++;
			while (i < n) {
				if (src[i] === '\\') {
					mask[i] = 0;
					if (i + 1 < n) mask[i + 1] = 0;
					i += 2;
					continue;
				}
				mask[i] = 0;
				if (src[i] === quote) {
					i++;
					break;
				}
				i++;
			}
			continue;
		}

		// Heredoc / Nowdoc: <<<ID , <<<"ID" , <<<'ID'
		if (c === '<' && src.startsWith('<<<', i)) {
			const m = /^<<<[ \t]*(["']?)([A-Za-z_]\w*)\1/.exec(src.slice(i, i + 200));
			if (m) {
				const label = m[2];
				let j = src.indexOf('\n', i);
				if (j === -1) j = n;
				for (let k = i; k < Math.min(j, n); k++) mask[k] = 0;
				i = j;
				const closeRe = new RegExp('^[ \\t]*' + label + '(?![A-Za-z0-9_])');
				while (i < n) {
					if (src[i] === '\n') i++;
					const lineStart = i;
					let nl = src.indexOf('\n', i);
					if (nl === -1) nl = n;
					const line = src.slice(lineStart, nl);
					for (let k = lineStart; k < nl; k++) mask[k] = 0;
					i = nl;
					if (closeRe.test(line)) break;
				}
				continue;
			}
		}

		i++;
	}
	return mask;
}

/** Tabela de inícios de linha para lineOf() em O(log n). */
export function lineIndex(src) {
	const starts = [0];
	for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
	return starts;
}

export function lineOf(starts, pos) {
	let lo = 0;
	let hi = starts.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (starts[mid] <= pos) lo = mid;
		else hi = mid - 1;
	}
	return lo + 1;
}

// Igual ao Python: comprimento em code points (não UTF-16) e round() com
// arredondamento a par ("banker's rounding"), para as contas baterem certo.
function roundHalfEven(x) {
	const f = Math.floor(x);
	const d = x - f;
	if (d > 0.5) return f + 1;
	if (d < 0.5) return f;
	return f % 2 === 0 ? f : f + 1;
}

export function estTokens(text) {
	let surrogates = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		if (c >= 0xd800 && c <= 0xdbff) surrogates++;
	}
	return roundHalfEven((text.length - surrogates) / CHARS_PER_TOKEN);
}

/**
 * Lista os métodos/funções: name, start (inclui docblock), sigStart, bodyOpen,
 * end, sig, sline, eline.
 */
export function findMethods(src, mask, starts = lineIndex(src)) {
	const methods = [];
	const n = src.length;
	const re = /\bfunction\b\s*&?\s*([A-Za-z_]\w*)\s*\(/g;
	let m;
	while ((m = re.exec(src)) !== null) {
		const kw = m.index;
		if (!mask[kw]) continue; // 'function' dentro de string/comentário
		const name = m[1];
		const p = src.indexOf('(', kw);
		let depth = 0;
		let q = p;
		while (q < n) {
			if (mask[q]) {
				if (src[q] === '(') depth++;
				else if (src[q] === ')') {
					depth--;
					if (depth === 0) break;
				}
			}
			q++;
		}
		let r = q + 1;
		while (r < n && !(mask[r] && (src[r] === '{' || src[r] === ';'))) r++;
		if (r >= n) continue;
		let bodyOpen = null;
		let end;
		if (src[r] === ';') {
			end = r;
		} else {
			bodyOpen = r;
			let d = 0;
			let e = r;
			while (e < n) {
				if (mask[e]) {
					if (src[e] === '{') d++;
					else if (src[e] === '}') {
						d--;
						if (d === 0) break;
					}
				}
				e++;
			}
			end = e;
		}
		const lineHead = src.lastIndexOf('\n', kw - 1) + 1;
		const head = src.slice(lineHead, kw);
		let sigStart = kw;
		if (/(public|private|protected|static|final|abstract)\s*$/.test(head)) {
			sigStart = lineHead + (head.length - head.trimStart().length);
		}
		let start = sigStart;
		const above = lineHead > 0 ? src.lastIndexOf('*/', lineHead - 1) : -1;
		if (above !== -1 && !mask[above]) {
			const between = src.slice(above + 2, lineHead);
			if (between.trim() === '') {
				const docStart = src.lastIndexOf('/**', above);
				if (docStart !== -1 && !mask[docStart]) start = docStart;
			}
		}
		const sig = src.slice(sigStart, q + 1).replace(/\s+/g, ' ').trim();
		methods.push({
			name,
			start,
			sigStart,
			bodyOpen,
			end,
			sig,
			sline: lineOf(starts, start),
			eline: lineOf(starts, end),
		});
	}
	return methods;
}

/** namespace/use/declaração da classe — o "esqueleto". */
export function classHeader(src, mask) {
	const uses = [];
	const re = /^(namespace\s+[^;]+;|use\s+[^;]+;)/gm;
	let m;
	while ((m = re.exec(src)) !== null) if (mask[m.index]) uses.push(m[0]);
	const cls = /^(abstract\s+|final\s+)?(class|interface|trait)\s+\w+[^{]*/m.exec(src);
	return { uses, decl: cls ? cls[0].trim() : null };
}

export function parseSource(src) {
	const mask = buildCodeMask(src);
	const starts = lineIndex(src);
	return { src, mask, starts, methods: findMethods(src, mask, starts) };
}
