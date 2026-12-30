// Os projetos de que o faststunt cuida neste computador: ~/.faststunt/projetos.json guarda
// só o caminho do faststunt.config.json de cada um. O estado lê-se de <dados>/pontos.json
// de cada projeto: aqui nada se copia nem se envia para lado nenhum.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONFIG_NAME, loadConfig } from './config.js';
import { contar, ficheiro, ler } from './pontos/pontos.js';

const pasta = () => process.env.FASTSTUNT_CASA || path.join(os.homedir(), '.faststunt');
const lista = () => path.join(pasta(), 'projetos.json');
const igual = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

function guardados() {
	try {
		const xs = JSON.parse(fs.readFileSync(lista(), 'utf-8')).projetos;
		return Array.isArray(xs) ? xs.filter((x) => typeof x === 'string' && path.basename(x) === CONFIG_NAME) : [];
	} catch {
		return [];
	}
}

/** Junta o projeto à lista. Pastas temporárias (testes) não entram. */
export function registar(ctx) {
	const f = path.resolve(ctx.file);
	if (path.basename(f) !== CONFIG_NAME || process.env.FASTSTUNT_NAO_LEMBRAR) return;
	if (!process.env.FASTSTUNT_CASA && f.toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase())) return;
	const xs = guardados();
	if (xs.some((x) => igual(x, f))) return;
	try {
		fs.mkdirSync(pasta(), { recursive: true });
		const tmp = `${lista()}.${process.pid}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify({ projetos: [...xs, f] }, null, 1) + '\n');
		fs.renameSync(tmp, lista());
	} catch {
		/* sem pasta pessoal gravável: segue sem lembrar */
	}
}

/** O estado guardado de cada projeto. Um que tenha saído do sítio aparece com a razão. */
export function projetos(atual = null) {
	const xs = guardados();
	if (atual && !xs.some((x) => igual(x, path.resolve(atual.file)))) xs.unshift(path.resolve(atual.file));
	return xs.map((f) => {
		const base = { config: f, pasta: path.dirname(f), nome: path.basename(path.dirname(f)), atual: !!atual && igual(f, path.resolve(atual.file)) };
		try {
			if (!fs.existsSync(f)) throw new Error('a pasta já não existe ou mudou de sítio');
			const ctx = loadConfig(f);
			const nome = ctx.cfg.projeto || base.nome;
			const p = ficheiro(ctx);
			if (!fs.existsSync(p)) return { ...base, nome, porVer: true };
			const g = ler(ctx);
			return { ...base, nome, porVer: !g.bases.seguranca, conta: contar(g), mudou: fs.statSync(p).mtime.toISOString() };
		} catch (e) {
			return { ...base, erro: e.message };
		}
	});
}
