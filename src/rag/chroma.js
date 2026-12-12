// Cliente mínimo do ChromaDB (API v2) e do Ollama (/api/embed).
// Sem SDKs: só fetch — menos dependências e o mesmo comportamento do
// index_code.js que corria antes.

const TENANT = 'default_tenant';
const DATABASE = 'default_database';

export function chromaClient(baseUrl) {
	const BASE = baseUrl.replace(/\/+$/, '') + '/api/v2';
	const col = `/tenants/${TENANT}/databases/${DATABASE}/collections`;

	async function api(method, apiPath, body) {
		const url = BASE + apiPath;
		const res = await fetch(url, {
			method,
			headers: { 'Content-Type': 'application/json' },
			body: body ? JSON.stringify(body) : undefined,
		});
		if (!res.ok) {
			const text = await res.text();
			const e = new Error(`${method} ${url}: ${res.status} ${text}`);
			e.status = res.status;
			throw e;
		}
		return res.json();
	}

	return {
		heartbeat: () => api('GET', '/heartbeat'),
		/** @returns {Promise<{id:string, criada:boolean}>} */
		async obterColecao(nome, criar = true) {
			if (criar) {
				try {
					const c = await api('POST', col, { name: nome, metadata: { 'hnsw:space': 'cosine' } });
					return { id: c.id, criada: true };
				} catch (e) {
					if (e.status !== 409 && !String(e.message).includes('409')) throw e;
				}
			}
			const all = await api('GET', col);
			const c = all.find((x) => x.name === nome);
			if (!c) throw new Error(`coleção ${nome} não existe no Chroma`);
			return { id: c.id, criada: false };
		},
		get: (id, body) => api('POST', `${col}/${id}/get`, body),
		add: (id, body) => api('POST', `${col}/${id}/add`, body),
		delete: (id, body) => api('POST', `${col}/${id}/delete`, body),
		query: (id, body) => api('POST', `${col}/${id}/query`, body),
	};
}

export function ollamaEmbedder(baseUrl, model) {
	const url = baseUrl.replace(/\/+$/, '') + '/api/embed';
	async function embed(texts) {
		let lastErr;
		for (let tentativa = 0; tentativa < 4; tentativa++) {
			try {
				const res = await fetch(url, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ model, input: texts }),
				});
				if (!res.ok) throw new Error(`Ollama ${res.status}: ${await res.text()}`);
				const j = await res.json();
				return j.embeddings;
			} catch (e) {
				lastErr = e;
				await new Promise((r) => setTimeout(r, 1000 * 2 ** tentativa));
			}
		}
		throw lastErr;
	}
	return { model, embed, embedQuery: async (t) => (await embed([t]))[0] };
}
