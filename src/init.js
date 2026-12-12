// faststunt init — cria faststunt.config.json na pasta atual (se não existir)
// com o que se consegue detetar, e instala os hooks do git.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_NAME, loadConfig } from './config.js';

function acharRepo(raiz) {
	if (fs.existsSync(path.join(raiz, '.git'))) return '.';
	for (const e of fs.readdirSync(raiz, { withFileTypes: true })) {
		if (e.isDirectory() && fs.existsSync(path.join(raiz, e.name, '.git'))) return e.name;
	}
	return null;
}

export async function init(raiz, fl = {}) {
	const file = path.join(raiz, CONFIG_NAME);
	if (!fs.existsSync(file)) {
		const repo = acharRepo(raiz);
		const base = repo && repo !== '.' ? `${repo}/` : '';
		const pastas = ['src', 'app', 'lib'].map((p) => base + p).filter((p) => fs.existsSync(path.join(raiz, p)));
		const cfg = {
			projeto: path.basename(raiz).toLowerCase().replace(/[^\w-]/g, '_'),
			dados: 'data/faststunt',
			codigo: { repo: repo || '.', pastas: pastas.length ? pastas : [base || '.'] },
			adaptador: fl.adaptador || null,
			rag: { ativo: false, colecoes: { codigo: pastas.length ? pastas : [base || '.'] } },
			backup: { nome: `${path.basename(raiz).toUpperCase()}_BACKUP`, destinos: [], itens: [] },
		};
		fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
		console.log(`[init] criado ${file}`);
		if (!repo) console.log('[init] nenhum repositório git encontrado — os hooks ficam por instalar.');
	} else {
		console.log(`[init] ${file} já existe — mantido.`);
	}
	const ctx = loadConfig(file);
	try {
		const { instalar } = await import('./hooks/git.js');
		if (ctx.cfg.hooks.git) instalar(ctx);
	} catch (e) {
		console.log(`[init] hooks não instalados: ${e.message}`);
	}
	console.log('\nPróximos passos:\n  faststunt doctor      verifica o ambiente\n  faststunt grafo       gera o mapa do código\n  faststunt ui          configura backup e agendamento numa página');
	return 0;
}
