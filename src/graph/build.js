// Construção incremental do grafo: só reanalisa ficheiros cujo mtime+tamanho
// mudou (o mesmo critério do RAG). Ficheiros que desapareceram saem do grafo.
import fs from 'node:fs';
import path from 'node:path';
import { openGraph, prepared, setMeta } from './store.js';
import { getParser, analyzePhp } from './parse.js';
import { buildCodeMask } from '../php/lexer.js';
import { loadAdapter } from '../adapters/index.js';

export function relPath(raiz, file) {
	return path.relative(raiz, file).split(path.sep).join('/');
}

export function listCodeFiles(ctx) {
	const { cfg, abs, raiz } = ctx;
	const skip = new Set(cfg.codigo.ignorar);
	const exts = new Set(cfg.codigo.extensoes);
	const found = new Map();
	const walk = (dir) => {
		let ents;
		try {
			ents = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of ents) {
			const full = path.join(dir, e.name);
			if (e.isDirectory()) {
				if (!skip.has(e.name)) walk(full);
			} else if (exts.has(path.extname(e.name))) {
				let st;
				try {
					st = fs.statSync(full);
				} catch {
					continue;
				}
				found.set(relPath(raiz, full), { full, stamp: `${Math.floor(st.mtimeMs)}:${st.size}` });
			}
		}
	};
	for (const p of cfg.codigo.pastas) walk(abs(p));
	return found;
}

/**
 * @param {object} ctx loadConfig()
 * @param {{force?:boolean, log?:(s:string)=>void}} opts
 */
export async function buildGraph(ctx, { force = false, log = () => {} } = {}) {
	const t0 = Date.now();
	const db = openGraph(ctx.dados);
	const st = prepared(db);
	const adapter = await loadAdapter(ctx);
	const parser = await getParser();

	const onDisk = listCodeFiles(ctx);
	const known = new Map(st.getStamps.all().map((r) => [r.path, r.stamp]));
	const changed = [];
	for (const [rel, info] of onDisk) if (force || known.get(rel) !== info.stamp) changed.push([rel, info]);
	const removed = [...known.keys()].filter((k) => !onDisk.has(k));

	let erros = 0;
	db.exec('BEGIN');
	try {
		for (const rel of removed) {
			st.delFile.run(rel);
			st.delSyms.run(rel);
			st.delEdges.run(rel);
		}
		for (const [rel, info] of changed) {
			st.delSyms.run(rel);
			st.delEdges.run(rel);
			let src;
			try {
				src = fs.readFileSync(info.full, 'utf-8');
			} catch {
				continue;
			}
			try {
				const r = analyzePhp(parser, src);
				for (const c of r.classes) {
					st.addSym.run(rel, c.kind, c.name, c.name.toLowerCase(), c.name, c.name.toLowerCase(), c.sline, c.eline, JSON.stringify({ parent: c.parent, implements: c.implements, namespace: r.namespace }));
				}
				for (const m of r.methods) {
					st.addSym.run(rel, m.kind, m.name, m.name.toLowerCase(), m.cls, m.cls ? m.cls.toLowerCase() : null, m.sline, m.eline, null);
				}
				const edges = r.edges;
				if (adapter) {
					const mask = buildCodeMask(src);
					const extra = adapter.analyze({ rel, src, mask, classes: r.classes, methods: r.methods, namespace: r.namespace });
					for (const s of extra.symbols) {
						st.addSym.run(rel, s.kind, s.name, s.name.toLowerCase(), s.cls, s.cls ? s.cls.toLowerCase() : null, s.sline, s.eline, JSON.stringify(s.meta || null));
					}
					edges.push(...extra.edges);
				}
				for (const e of edges) st.addEdge.run(rel, e.src, e.src.toLowerCase(), e.dst, e.dst.toLowerCase(), e.kind, e.line);
			} catch (err) {
				erros++;
				log(`[grafo] erro em ${rel}: ${err.message}`);
			}
			st.setStamp.run(rel, info.stamp);
		}
		setMeta(db, 'atualizado', new Date().toISOString());
		db.exec('COMMIT');
	} catch (e) {
		db.exec('ROLLBACK');
		db.close();
		throw e;
	}
	const totals = db.prepare("SELECT (SELECT COUNT(*) FROM files) f, (SELECT COUNT(*) FROM symbols) s, (SELECT COUNT(*) FROM edges) e").get();
	db.close();
	const stats = { ficheiros: totals.f, simbolos: totals.s, arestas: totals.e, reanalisados: changed.length, removidos: removed.length, erros, ms: Date.now() - t0 };
	log(`[grafo] ${stats.reanalisados} reanalisado(s), ${stats.removidos} removido(s) · ${stats.ficheiros} ficheiros, ${stats.simbolos} símbolos, ${stats.arestas} arestas · ${stats.ms} ms`);
	return stats;
}
