// Indexação RAG incremental — porta do .agent/skills/code-persistence/scripts/index_code.js.
// Compatível com o índice existente: mesmo splitter (chunks idênticos), mesmos
// IDs (md5(conteúdo + caminho + n.º)), mesmo manifesto (data/rag/<coleção>.json).
// Por isso não obriga a reindexar nada ao trocar de ferramenta.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { chromaClient, ollamaEmbedder } from './chroma.js';
import { startRun, acquireLock } from '../runs.js';

// Mudar estes números obriga a reindexar tudo (ver index_code.js).
const splitter = new RecursiveCharacterTextSplitter({
	chunkSize: 1500,
	chunkOverlap: 200,
	separators: ['\nclass ', '\nfunction ', '\nexport ', '\n\n', '\n', ' '],
});

export const normalizePath = (p) => path.resolve(p).replace(/\\/g, '/').toLowerCase();
const generateId = (content, filePath, index) => crypto.createHash('md5').update(content + filePath + index).digest('hex');

function isUsefulChunk(content) {
	const t = content.trim();
	if (t.length < 8) return false;
	return !/^[{}()[\];,\s]+$/.test(t);
}

function listFiles(dir, rag, ignorar, found = new Map()) {
	let ents;
	try {
		ents = fs.readdirSync(dir);
	} catch {
		return found;
	}
	for (const entry of ents) {
		const full = path.join(dir, entry);
		let st;
		try {
			st = fs.statSync(full);
		} catch {
			continue;
		}
		if (st.isDirectory()) {
			if (!ignorar.includes(entry)) listFiles(full, rag, ignorar, found);
			continue;
		}
		if (rag.extensoes.includes(path.extname(full)) && !rag.ignorarFicheiros.includes(entry)) {
			found.set(normalizePath(full), { filePath: full, stamp: `${Math.floor(st.mtimeMs)}:${st.size}`, mtime: Math.floor(st.mtimeMs), size: st.size });
		}
	}
	return found;
}

async function chunkFile(entry) {
	const text = fs.readFileSync(entry.filePath, 'utf-8');
	const docs = await splitter.createDocuments([text]);
	const chunks = [];
	let i = 0;
	for (const d of docs) {
		if (!isUsefulChunk(d.pageContent)) continue;
		const source = path.resolve(entry.filePath);
		chunks.push({
			id: generateId(d.pageContent, source, i),
			text: d.pageContent,
			meta: { source, fileName: path.basename(entry.filePath), extension: path.extname(entry.filePath), mtime: entry.mtime, size: entry.size },
		});
		i++;
	}
	return chunks;
}

function manifestPath(ctx, colecao) {
	return path.join(ctx.abs(ctx.cfg.rag.manifesto), `${colecao}.json`);
}

function loadManifest(file) {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf-8'));
	} catch {
		return {};
	}
}

function saveManifest(file, m) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file + '.tmp', JSON.stringify(m), 'utf-8');
	fs.renameSync(file + '.tmp', file);
}

/** Sincroniza um alvo (pasta) com a coleção. Devolve estatísticas. */
export async function syncTarget({ chroma, emb, colId, criada, root, manifest, rag, ignorar, force, log }) {
	const normRoot = normalizePath(root);
	const idsDoAlvo = new Map();
	for (let offset = 0; ; ) {
		const page = await chroma.get(colId, { include: ['metadatas'], limit: 1000, offset });
		const ids = page.ids || [];
		if (!ids.length) break;
		const metas = page.metadatas || [];
		for (let i = 0; i < ids.length; i++) {
			const src = metas[i]?.source;
			if (!src) continue;
			const n = normalizePath(src);
			if (n === normRoot || n.startsWith(normRoot + '/')) {
				if (!idsDoAlvo.has(n)) idsDoAlvo.set(n, []);
				idsDoAlvo.get(n).push(ids[i]);
			}
		}
		offset += ids.length;
	}

	const disco = listFiles(root, rag, ignorar);
	const processar = [];
	let adotados = 0;
	let saltados = 0;
	const manifestAlvo = {};
	for (const [n, e] of disco) {
		manifestAlvo[n] = e.stamp;
		// o índice é a fonte de verdade: sem chunks => processar sempre
		if (!idsDoAlvo.has(n) || force) processar.push(e);
		else if (manifest[n] === undefined) adotados++;
		else if (manifest[n] !== e.stamp) processar.push(e);
		else saltados++;
	}
	const apagar = [];
	for (const [n, ids] of idsDoAlvo) if (!disco.has(n)) apagar.push(...ids);
	for (const e of processar) apagar.push(...(idsDoAlvo.get(normalizePath(e.filePath)) || []));

	log(`[RAG] ${root}: ${disco.size} ficheiros | a indexar ${processar.length} | inalterados ${saltados} | adotados ${adotados} | chunks a apagar ${apagar.length}`);
	for (const e of processar.slice(0, 20)) log(`[RAG]   a indexar: ${e.filePath}`);
	if (processar.length > 20) log(`[RAG]   ... e mais ${processar.length - 20}`);
	if (criada && Object.keys(manifest).length) log('[RAG] aviso: coleção criada agora — alvo reindexado do zero.');

	for (const k of Object.keys(manifest)) {
		const n = k.replace(/\\/g, '/').toLowerCase();
		if (n === normRoot || n.startsWith(normRoot + '/')) delete manifest[k];
	}
	Object.assign(manifest, manifestAlvo);

	if (!apagar.length && !processar.length) return { ficheiros: disco.size, indexados: 0, chunks: 0, apagados: 0 };

	for (let i = 0; i < apagar.length; i += 100) await chroma.delete(colId, { ids: apagar.slice(i, i + 100) });

	const todos = [];
	for (const e of processar) {
		try {
			todos.push(...(await chunkFile(e)));
		} catch (err) {
			log(`[RAG] erro em ${e.filePath}: ${err.message}`);
		}
	}
	// embeddar e enviar por lotes — um lote falhado não perde os anteriores,
	// e um ficheiro sem chunks no índice é reprocessado na próxima corrida
	const LOTE = 50;
	for (let i = 0; i < todos.length; i += LOTE) {
		const lote = todos.slice(i, i + LOTE);
		const vecs = await emb.embed(lote.map((c) => c.text));
		await chroma.add(colId, { ids: lote.map((c) => c.id), embeddings: vecs, metadatas: lote.map((c) => c.meta), documents: lote.map((c) => c.text) });
		if ((i / LOTE) % 10 === 0 || i + LOTE >= todos.length) log(`[RAG] embeddings ${Math.min(i + LOTE, todos.length)}/${todos.length}`);
	}
	return { ficheiros: disco.size, indexados: processar.length, chunks: todos.length, apagados: apagar.length };
}

/**
 * Indexa todas as coleções do config (ou só uma).
 * @param {{colecao?:string, force?:boolean, fundo?:boolean, quiet?:boolean}} opts
 */
export async function indexar(ctx, { colecao, force = false, fundo = false, quiet = false } = {}) {
	const rag = ctx.cfg.rag;
	if (!rag.ativo) {
		console.log('[RAG] desligado no config (rag.ativo = false).');
		return 0;
	}
	if (fundo) return lancarEmFundo(ctx, colecao, force);

	const run = startRun(ctx.dados, 'indexar', { quiet });
	const nomes = colecao ? [colecao] : Object.keys(rag.colecoes);
	const chroma = chromaClient(rag.chroma);
	const emb = ollamaEmbedder(rag.ollama, rag.modelo);
	const ignorar = ctx.cfg.codigo.ignorar;
	const total = { indexados: 0, chunks: 0, apagados: 0 };
	let estado = 'ok';
	try {
		await chroma.heartbeat();
		for (const nome of nomes) {
			const alvos = rag.colecoes[nome];
			if (!alvos) throw new Error(`coleção ${nome} não está no config`);
			const unlock = acquireLock(ctx.dados, `rag-${nome}`);
			if (!unlock) {
				run.log(`[RAG] ${nome}: já está a ser indexada noutro processo — ignorado.`);
				continue;
			}
			try {
				const mf = manifestPath(ctx, nome);
				const manifest = force ? {} : loadManifest(mf);
				const { id, criada } = await chroma.obterColecao(nome);
				run.log(`[RAG] coleção ${nome}`);
				for (const alvo of alvos) {
					const root = ctx.abs(alvo);
					if (!fs.existsSync(root)) {
						run.log(`[RAG] ${root} não existe — ignorado`);
						continue;
					}
					const r = await syncTarget({ chroma, emb, colId: id, criada, root, manifest, rag, ignorar, force, log: run.log });
					total.indexados += r.indexados;
					total.chunks += r.chunks;
					total.apagados += r.apagados;
					// manifesto gravado por alvo: uma falha a meio não perde o que já foi feito
					saveManifest(mf, manifest);
				}
			} finally {
				unlock();
			}
		}
		run.log(`[RAG] concluído: ${total.indexados} ficheiro(s), ${total.chunks} chunk(s) novos, ${total.apagados} removidos`);
	} catch (e) {
		estado = 'erro';
		run.log(`[RAG] erro: ${e.message}`);
	}
	run.end(estado, total);
	return estado === 'ok' ? 0 : 1;
}

/** Corre a indexação num processo separado (não prende o commit nem o arranque). */
export function lancarEmFundo(ctx, colecao, force) {
	const bin = fileURLToPath(new URL('../../bin/faststunt.js', import.meta.url));
	const args = [bin, 'indexar', '--config', ctx.file, '--silencioso'];
	if (colecao) args.push('--colecao', colecao);
	if (force) args.push('--force');
	const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: ctx.raiz });
	child.unref();
	console.log(`[RAG] indexação lançada em segundo plano (pid ${child.pid}); histórico em ${path.join(ctx.dados, 'runs.jsonl')}`);
	return 0;
}
