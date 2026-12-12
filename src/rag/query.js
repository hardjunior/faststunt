// Pergunta semântica ao RAG: embedding da pergunta + query ao Chroma.
import path from 'node:path';
import { chromaClient, ollamaEmbedder } from './chroma.js';

export async function perguntar(ctx, texto, { colecao, n = 5 } = {}) {
	const rag = ctx.cfg.rag;
	const nome = colecao || Object.keys(rag.colecoes)[0];
	if (!nome) throw new Error('nenhuma coleção configurada em rag.colecoes');
	const chroma = chromaClient(rag.chroma);
	const emb = ollamaEmbedder(rag.ollama, rag.modelo);
	const { id } = await chroma.obterColecao(nome, false);
	const vec = await emb.embedQuery(texto);
	const r = await chroma.query(id, { query_embeddings: [vec], n_results: n, include: ['documents', 'metadatas', 'distances'] });
	const docs = r.documents?.[0] || [];
	return docs.map((d, i) => {
		const src = r.metadatas?.[0]?.[i]?.source || '?';
		return {
			fonte: path.isAbsolute(src) ? path.relative(ctx.raiz, src).split(path.sep).join('/') : src,
			distancia: r.distances?.[0]?.[i] ?? NaN,
			texto: d,
		};
	});
}
