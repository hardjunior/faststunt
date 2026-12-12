// Verifica o ambiente. Cada verificação: { area, nome, ok, aviso, detalhe, dica }.
// "aviso" = funciona sem isto, mas falta uma parte (ex.: G: desmontado).
// "dica"  = o que fazer para ficar a funcionar (página e terminal).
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
	const add = (area, nome, ok, detalhe, { aviso = false, dica = null } = {}) => c.push({ area, nome, ok, aviso: !ok && aviso, detalhe, dica: ok ? null : dica });
	const cfg = ctx.cfg;

	const [maj, min] = process.versions.node.split('.').map(Number);
	add('base', 'Node', maj > 22 || (maj === 22 && min >= 5), `v${process.versions.node}`, { dica: 'Instala o Node 22.5 ou mais recente (nodejs.org): o faststunt usa o SQLite que vem com ele.' });
	add('base', 'Configuração', true, path.basename(ctx.file));

	const git = tem('git');
	add('codigo', 'git', !!git, git || 'não encontrado', { dica: 'Instala o Git e confirma que "git --version" funciona num terminal novo.' });
	try {
		const { estado } = await import('./hooks/git.js');
		const e = estado(ctx);
		const n = e.filter((h) => h.estado === 'instalado').length;
		add('codigo', 'Hooks do git', n === e.length, `${n}/${e.length} instalados`, { aviso: true, dica: 'Carrega em "Instalar hooks" (separador Código) para o mapa se atualizar sozinho a cada commit.' });
	} catch (e) {
		add('codigo', 'Hooks do git', false, e.message, { aviso: true, dica: 'Confirma que "codigo.repo" aponta para a pasta do repositório git.' });
	}

	const pastas = cfg.codigo.pastas.map((p) => ctx.abs(p));
	const faltam = pastas.filter((p) => !fs.existsSync(p));
	add('codigo', 'Pastas de código', !faltam.length, faltam.length ? `não existem: ${faltam.join(', ')}` : `${pastas.length} pasta(s)`, { dica: 'Corrige "codigo.pastas" na configuração (caminhos relativos à pasta do faststunt.config.json).' });

	if (fs.existsSync(path.join(ctx.dados, 'graph.db'))) add('codigo', 'Mapa do código', true, 'gerado');
	else add('codigo', 'Mapa do código', false, 'ainda não gerado', { aviso: true, dica: 'Carrega em "Atualizar mapa": demora uns segundos na primeira vez.' });

	if (cfg.rag.ativo) {
		const hb = await http(cfg.rag.chroma.replace(/\/+$/, '') + '/api/v2/heartbeat');
		add('rag', 'Chroma', !!hb, hb ? cfg.rag.chroma : `sem resposta em ${cfg.rag.chroma}`, { aviso: true, dica: 'Liga o Docker Desktop e o container do Chroma. O RAG volta a funcionar sozinho.' });
		const tags = await http(cfg.rag.ollama.replace(/\/+$/, '') + '/api/tags');
		if (!tags) add('rag', 'Ollama', false, `sem resposta em ${cfg.rag.ollama}`, { aviso: true, dica: 'Abre a aplicação Ollama (ou corre "ollama serve").' });
		else {
			const nomes = (tags.models || []).map((m) => m.name);
			const ok = nomes.some((n) => n === cfg.rag.modelo || n.startsWith(cfg.rag.modelo + ':'));
			add('rag', 'Ollama', ok, ok ? `modelo ${cfg.rag.modelo} pronto` : `modelo ${cfg.rag.modelo} em falta`, { aviso: true, dica: `Corre "ollama pull ${cfg.rag.modelo}" uma vez.` });
		}
	}

	const b = cfg.backup;
	if (!b.destinos.length) add('backup', 'Destinos do backup', false, 'nenhum configurado', { aviso: true, dica: 'Acrescenta um destino (disco externo, Google Drive) para o backup sair deste PC.' });
	for (const d of b.destinos) {
		const ok = gravavel(ctx.abs(d));
		add('backup', `Destino ${d}`, ok, ok ? 'gravável' : 'não acessível', { aviso: true, dica: 'Liga o disco ou abre o Google Drive para o computador e confirma que a unidade aparece no Explorador.' });
	}
	if (b.pararDocker || b.dumpBd.ativo) {
		const r = spawnSync('docker', ['ps'], { windowsHide: true, timeout: 15000 });
		add('backup', 'Docker', r.status === 0, r.status === 0 ? 'a correr' : 'não responde', { aviso: true, dica: 'Abre o Docker Desktop. Sem ele o backup continua, mas sem o dump da base de dados.' });
		if (r.status === 0 && b.dumpBd.ativo && b.dumpBd.container) {
			const i = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', b.dumpBd.container], { encoding: 'utf-8', windowsHide: true, timeout: 15000 });
			const ok = i.status === 0 && i.stdout.trim() === 'true';
			add('backup', `Base de dados (${b.dumpBd.container})`, ok, ok ? 'pronta para o dump' : 'container parado ou inexistente', { aviso: true, dica: 'Confirma o nome com "docker ps" e corrige-o no cartão "Base de dados".' });
		}
	}
	if (b.preflight.ativo) {
		const py = tem('python');
		add('backup', 'Python (pré-flight)', !!py, py || 'não encontrado', { aviso: true, dica: 'Instala o Python 3 ou desliga o pré-flight no cartão do backup.' });
	}
	if (b.sync.ativo) add('backup', 'Script de sincronização', fs.existsSync(ctx.abs(b.sync.script)), b.sync.script, { aviso: true, dica: 'Confirma o caminho do script ou desliga a sincronização.' });

	return c;
}
