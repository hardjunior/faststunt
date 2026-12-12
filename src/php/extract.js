// Recorte de métodos PHP (mapa, grep, extração, esqueleto) — mesma saída de
// texto que o extract_php.py, mais uma saída --json para agentes.
import fs from 'node:fs';
import path from 'node:path';
import { parseSource, classHeader, estTokens } from './lexer.js';

export const SKIP_DIRS = new Set(['vendor', 'node_modules', '.git']);

// Como o open() do Python em modo texto: \r\n e \r passam a \n.
export function readFile(file) {
	return fs.readFileSync(file, 'utf-8').replace(/\r\n?/g, '\n');
}

export function parseFile(file) {
	return parseSource(readFile(file));
}

export function collectPhpFiles(target, skip = SKIP_DIRS) {
	const st = fs.statSync(target);
	if (st.isFile()) return [target];
	const out = [];
	// junta como o os.path.join do Python (a raiz fica como foi escrita)
	const join = (a, b) => (a.endsWith('/') || a.endsWith(path.sep) ? a + b : a + path.sep + b);
	const walk = (dir) => {
		for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
			if (e.isDirectory()) {
				if (!skip.has(e.name)) walk(join(dir, e.name));
			} else if (e.name.endsWith('.php')) {
				out.push(join(dir, e.name));
			}
		}
	};
	walk(target);
	return out.sort();
}

function methodBody(src, me, noDoc) {
	const begin = noDoc ? me.sigStart : me.start;
	return src.slice(begin, me.end + 1).trimEnd();
}

/** @returns {{code:number, out:string[], err:string[], data:any}} */
export function actionMap(files) {
	const out = [];
	if (files.length === 1) {
		const { src, methods } = parseFile(files[0]);
		out.push(`# ${files[0]}`);
		out.push(`# ${methods.length} métodos · ficheiro inteiro ~${estTokens(src)} tokens\n`);
		const data = { ficheiro: files[0], tokens: estTokens(src), metodos: [] };
		for (const me of methods) {
			const tok = estTokens(src.slice(me.start, me.end + 1));
			out.push(`  ${me.name.padEnd(34)} linhas ${me.sline}-${me.eline}  (~${tok} tokens)`);
			data.metodos.push({ nome: me.name, linhas: [me.sline, me.eline], tokens: tok });
		}
		return { code: 0, out, err: [], data };
	}
	const rows = files.map((f) => {
		const { src, methods } = parseFile(f);
		return { tokens: estTokens(src), metodos: methods.length, ficheiro: f };
	});
	rows.sort((a, b) => b.tokens - a.tokens || b.metodos - a.metodos || (a.ficheiro < b.ficheiro ? 1 : -1));
	const total = rows.reduce((s, r) => s + r.tokens, 0);
	out.push(`# ${files.length} ficheiros · ~${total} tokens no total\n`);
	for (const r of rows) {
		out.push(`  ${String(r.tokens).padStart(7)} tok  ${String(r.metodos).padStart(3)} m  ${r.ficheiro}`);
	}
	return { code: 0, out, err: [], data: { total, ficheiros: rows } };
}

export function actionGrep(files, pattern, noDoc) {
	const rx = new RegExp(pattern, 'i');
	const single = files.length === 1;
	const out = [];
	const data = [];
	for (const f of files) {
		const { src, methods } = parseFile(f);
		for (const me of methods) {
			const body = src.slice(me.sigStart, me.end + 1);
			if (!(rx.test(me.name) || rx.test(body))) continue;
			if (single) {
				const txt = methodBody(src, me, noDoc);
				out.push(`// ${f}:${me.sline}-${me.eline}  (~${estTokens(txt)} tokens)`);
				out.push(txt);
				out.push('');
				data.push({ ficheiro: f, nome: me.name, linhas: [me.sline, me.eline], codigo: txt });
			} else {
				out.push(`  ${f}:${me.sline}-${me.eline}  ${me.name}  (~${estTokens(body)} tokens)`);
				data.push({ ficheiro: f, nome: me.name, linhas: [me.sline, me.eline], tokens: estTokens(body) });
			}
		}
	}
	if (data.length === 0) return { code: 2, out, err: [`nenhum método casa /${pattern}/`], data };
	return { code: 0, out, err: [], data };
}

export function actionExtract(file, wanted, { skeleton = false, noDoc = false } = {}) {
	const { src, mask, methods } = parseFile(file);
	const out = [];
	const err = [];
	const data = { ficheiro: file, metodos: [], esqueleto: null };
	const byName = new Map();
	for (const me of methods) if (!byName.has(me.name.toLowerCase())) byName.set(me.name.toLowerCase(), me);
	if (skeleton) {
		const { uses, decl } = classHeader(src, mask);
		if (uses.length) out.push(uses.join('\n'));
		if (decl) out.push(decl + ' {');
		const focus = new Set(wanted.map((w) => w.toLowerCase()));
		const sigs = [];
		for (const me of methods) {
			if (!focus.has(me.name.toLowerCase())) {
				out.push(`    ${me.sig} { /* ... */ }`);
				sigs.push(me.sig);
			}
		}
		out.push('');
		data.esqueleto = { uses, declaracao: decl, assinaturas: sigs };
	}
	const missing = [];
	for (const w of wanted) {
		const me = byName.get(w.toLowerCase());
		if (!me) {
			missing.push(w);
			continue;
		}
		const txt = methodBody(src, me, noDoc);
		out.push(`// ${file}:${me.sline}-${me.eline}  (~${estTokens(txt)} tokens)`);
		out.push(txt);
		out.push('');
		data.metodos.push({ nome: me.name, linhas: [me.sline, me.eline], codigo: txt });
	}
	if (skeleton) out.push('}');
	if (missing.length) {
		err.push(`erro: método(s) não encontrado(s): ${missing.join(', ')}`);
		err.push('disponíveis: ' + methods.map((me) => me.name).join(', '));
		data.disponiveis = methods.map((me) => me.name);
		return { code: 2, out, err, data };
	}
	return { code: 0, out, err, data };
}
