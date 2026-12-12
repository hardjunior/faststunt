// Verifica o ambiente. Cada verificação: { nome, ok, aviso?, detalhe }.
// "aviso" = funciona sem isto, mas falta uma parte (ex.: G: desmontado).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function tem(cmd, args = ['--version']) {
	const r = spawnSync(cmd, args, { encoding: 'utf-8', windowsHide: true, timeout: 15000 });
	return r.status === 0 ? (r.stdout || r.stderr || '').trim().split(/\r?\n/)[0] : null;
}

async function http(url, ms = 3000) {
	const ac = new AbortController();
	const t = setTimeout(() => ac.abort(), ms);
	try {
		const r = await fetch(url, { signal: ac.signal });
		return r.ok ? await r.json().catch(() => ({})) : null;
	} catch {
		return null;
	} finally {
		clearTimeout(t);
	}
}

function gravavel(dir) {
	try {
		fs.mkdirSync(dir, { recursive: true });
		const f = path.join(dir, `.faststunt-teste-${process.pid}`);
		fs.writeFileSync(f, 'ok');
		fs.rmSync(f);
		return true;
	} catch {
		return false;
	}
}

export async function doctor(ctx) {
	const c = [];
	const add = (nome, ok, detalhe, aviso = false) => c.push({ nome, ok, aviso: !ok && aviso, detalhe });
	const cfg = ctx.cfg;

	const [maj, min] = process.versions.node.split('.').map(Number);
	add('Node', maj > 22 || (maj === 22 && min >= 5), `v${process.versions.node} (precisa >= 22.5 para node:sqlite)`);
	add('Configuração', true, ctx.file);

	const git = tem('git');
	add('git', !!git, git || 'não encontrado no PATH');
	try {
		const { estado } = await import('./hooks/git.js');
		const e = estado(ctx);
		const n = e.filter((h) => h.estado === 'instalado').length;
		add('Hooks do git', n === e.length, `${n}/${e.length} instalados${n < e.length ? ' — "faststunt hooks instalar"' : ''}`, true);
	} catch (e) {
		add('Hooks do git', false, e.message, true);
	}

	const pastas = cfg.codigo.pastas.map((p) => ctx.abs(p));
	const faltam = pastas.filter((p) => !fs.existsSync(p));
	add('Pastas de código', !faltam.length, faltam.length ? `não existem: ${faltam.join(', ')}` : pastas.join(', '));

	if (fs.existsSync(path.join(ctx.dados, 'graph.db'))) add('Grafo', true, path.join(ctx.dados, 'graph.db'));
	else add('Grafo', false, 'ainda não gerado — "faststunt grafo"', true);

	if (cfg.rag.ativo) {
		const hb = await http(cfg.rag.chroma.replace(/\/+$/, '') + '/api/v2/heartbeat');
		add('Chroma', !!hb, hb ? cfg.rag.chroma : `sem resposta em ${cfg.rag.chroma} (o Docker está ligado?)`, true);
		const tags = await http(cfg.rag.ollama.replace(/\/+$/, '') + '/api/tags');
		if (!tags) add('Ollama', false, `sem resposta em ${cfg.rag.ollama}`, true);
		else {
			const nomes = (tags.models || []).map((m) => m.name);
			const tem = nomes.some((n) => n === cfg.rag.modelo || n.startsWith(cfg.rag.modelo + ':'));
			add('Ollama', tem, tem ? `${cfg.rag.modelo} disponível` : `modelo ${cfg.rag.modelo} em falta — "ollama pull ${cfg.rag.modelo}"`, true);
		}
	}

	const b = cfg.backup;
	if (!b.destinos.length) add('Destinos do backup', false, 'nenhum configurado (o zip fica só na pasta local)', true);
	for (const d of b.destinos) {
		const dir = ctx.abs(d);
		add(`Destino ${d}`, gravavel(dir), gravavel(dir) ? 'gravável' : 'não acessível (unidade desmontada? Google Drive parado?)', true);
	}
	if (b.pararDocker || b.dumpBd.ativo) {
		const r = spawnSync('docker', ['ps'], { windowsHide: true, timeout: 15000 });
		add('Docker', r.status === 0, r.status === 0 ? 'a correr' : 'não responde (precisa para parar contentores / dump da BD)', true);
	}
	if (b.preflight.ativo) add('Python (pré-flight)', !!tem('python'), tem('python') || 'python não encontrado', true);
	if (b.sync.ativo) add('Script de sincronização', fs.existsSync(ctx.abs(b.sync.script)), ctx.abs(b.sync.script), true);

	return c;
}
