import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { estadoGit, commitsPorFicheiro } from '../src/ia/git.js';
import { lerSessoes, cruzar } from '../src/ia/sessoes.js';

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' });
const linha = (o) => JSON.stringify(o) + '\n';
const slug = (p) => path.resolve(p).replace(/[^a-zA-Z0-9]/g, '-');

test('git e IA: estado do repo, conversas do Claude e do Codex, cruzamento', () => {
	// caminho longo: no Windows o TEMP pode vir curto (RUNNER~1) e o git devolve o longo
	const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-gitia-')));
	const repo = path.join(base, 'repo');
	fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
	fs.writeFileSync(path.join(repo, 'src', 'a.php'), 'a\n');
	fs.writeFileSync(path.join(repo, 'src', 'b.php'), 'b\n');
	git(repo, 'init', '-q', '-b', 'principal');
	git(repo, 'add', '.');
	git(repo, 'commit', '-q', '-m', 'inicio');

	const antes = new Date(Date.now() - 3600e3).toISOString(); // antes do commit: já commitado
	const agora = new Date(Date.now() + 1000).toISOString();

	// alterações: a.php modificado e staged, b.php modificado, c.php novo
	fs.writeFileSync(path.join(repo, 'src', 'a.php'), 'a\nmais\n');
	git(repo, 'add', 'src/a.php');
	fs.writeFileSync(path.join(repo, 'src', 'b.php'), 'b mudou\n');
	fs.writeFileSync(path.join(repo, 'src', 'c.php'), 'novo\n');

	// Claude Code: conversa que editou a.php (agora) e b.php (antes do commit) + subagente que editou c.php
	const claude = path.join(base, 'claude', 'projects');
	const proj = path.join(claude, slug(repo));
	fs.mkdirSync(path.join(proj, 'sess-1', 'subagents'), { recursive: true });
	const uso = (p, ts) => linha({ type: 'assistant', timestamp: ts, cwd: repo, gitBranch: 'principal', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: p, old_string: 'SEGREDO-DA-CONVERSA', new_string: 'x' } }] } });
	fs.writeFileSync(
		path.join(proj, 'sess-1.jsonl'),
		linha({ type: 'user', timestamp: antes, cwd: repo, gitBranch: 'principal', message: { content: 'texto privado da conversa' } }) +
			linha({ type: 'custom-title', customTitle: 'Arrumar o a.php', sessionId: 'sess-1' }) +
			uso(path.join(repo, 'src', 'a.php'), agora) +
			uso(path.join(repo, 'src', 'b.php'), antes) +
			uso(path.join(base, 'fora.txt'), agora), // fora do repo: ignorado
	);
	fs.writeFileSync(path.join(proj, 'sess-1', 'subagents', 'agent-1.jsonl'), uso(path.join(repo, 'src', 'c.php'), agora));
	// uma conversa noutro projeto não entra
	fs.mkdirSync(path.join(claude, '-outro-projeto'), { recursive: true });
	fs.writeFileSync(path.join(claude, '-outro-projeto', 'x.jsonl'), uso('/outro/z.php', agora));

	// Codex: sessão com apply_patch em a.php (relativo ao cwd)
	const codex = path.join(base, 'codex');
	fs.mkdirSync(path.join(codex, 'sessions', '2026', '12', '12'), { recursive: true });
	fs.writeFileSync(path.join(codex, 'session_index.jsonl'), linha({ id: 'cx-1', thread_name: 'Rever a.php', updated_at: agora }));
	fs.writeFileSync(
		path.join(codex, 'sessions', '2026', '12', '12', 'r.jsonl'),
		linha({ timestamp: agora, type: 'session_meta', payload: { id: 'cx-1', cwd: repo, git: { branch: 'principal' } } }) +
			linha({ timestamp: agora, type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/a.php\n@@\n-a\n+a\n*** End Patch' } }),
	);

	const g = estadoGit(repo);
	assert.equal(g.ramo, 'principal');
	const por = Object.fromEntries(g.ficheiros.map((f) => [f.caminho, f]));
	assert.ok(por['src/a.php'].staged && !por['src/a.php'].modificado);
	assert.equal(por['src/a.php'].mais, 1);
	assert.ok(por['src/b.php'].modificado && !por['src/b.php'].staged);
	assert.ok(por['src/c.php'].novo);

	const dados = path.join(base, 'dados');
	const fontes = [
		{ tipo: 'claude', pasta: claude },
		{ tipo: 'codex', pasta: codex },
	];
	const s = lerSessoes({ repo: g.repo, dados, fontes });
	assert.equal(s.sessoes.length, 2, 'uma do Claude (com o subagente junto) e uma do Codex');
	const r = cruzar(g, s.sessoes, commitsPorFicheiro(g.repo, 14));
	const f = Object.fromEntries(r.ficheiros.map((x) => [x.caminho, x]));
	assert.deepEqual(f['src/a.php'].sessoes.map((x) => x.chave).sort(), ['claude:sess-1', 'codex:cx-1']);
	assert.ok(f['src/a.php'].varias, 'duas conversas no mesmo ficheiro');
	assert.equal(f['src/b.php'].sessoes.length, 0, 'edição anterior ao commit não conta');
	assert.deepEqual(f['src/c.php'].sessoes.map((x) => x.chave), ['claude:sess-1'], 'subagente conta para a conversa-mãe');

	const cl = r.sessoes.find((x) => x.fonte === 'claude');
	assert.equal(cl.titulo, 'Arrumar o a.php');
	assert.equal(cl.pendentes, 2);
	assert.ok(!cl.ficheiros.some((x) => x.caminho.includes('fora')), 'só ficheiros do repositório');
	assert.equal(r.sessoes.find((x) => x.fonte === 'codex').titulo, 'Rever a.php');

	// o texto das conversas nunca sai: nem na resposta nem na cache
	const tudo = JSON.stringify(r) + fs.readFileSync(path.join(dados, 'ia-cache.json'), 'utf-8');
	assert.ok(!tudo.includes('SEGREDO-DA-CONVERSA') && !tudo.includes('texto privado'));

	// leitura incremental: uma edição nova acrescentada ao fim é apanhada
	fs.appendFileSync(path.join(proj, 'sess-1.jsonl'), uso(path.join(repo, 'src', 'b.php'), new Date(Date.now() + 2000).toISOString()));
	const r2 = cruzar(estadoGit(repo), lerSessoes({ repo: g.repo, dados, fontes }).sessoes, commitsPorFicheiro(g.repo, 14));
	assert.deepEqual(r2.ficheiros.find((x) => x.caminho === 'src/b.php').sessoes.map((x) => x.chave), ['claude:sess-1']);

	fs.rmSync(base, { recursive: true, force: true });
});
