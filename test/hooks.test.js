import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadConfig } from '../src/config.js';
import { instalar, remover, estado } from '../src/hooks/git.js';

test('hooks: convivem com hooks existentes, reinstalar não duplica, remover só tira o bloco', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-hk-'));
	spawnSync('git', ['init', '-q'], { cwd: dir });
	fs.writeFileSync(path.join(dir, 'faststunt.config.json'), JSON.stringify({ projeto: 't', dados: 'dados', codigo: { repo: '.', pastas: ['.'] } }));
	const hooksDir = path.join(dir, '.git', 'hooks');
	const proprio = '#!/bin/sh\necho "hook do utilizador"\n';
	fs.writeFileSync(path.join(hooksDir, 'post-merge'), proprio);
	const ctx = loadConfig(path.join(dir, 'faststunt.config.json'));
	const calar = () => {};

	instalar(ctx, calar);
	instalar(ctx, calar); // idempotente
	const pm = fs.readFileSync(path.join(hooksDir, 'post-merge'), 'utf-8');
	assert.ok(pm.includes('echo "hook do utilizador"'), 'conteúdo existente mantido');
	assert.equal(pm.split('>>> faststunt').length - 1, 1, 'um só bloco depois de reinstalar');
	assert.ok(estado(ctx).every((h) => h.estado === 'instalado'));

	remover(ctx, calar);
	assert.equal(fs.readFileSync(path.join(hooksDir, 'post-merge'), 'utf-8').trim(), proprio.trim());
	assert.ok(!fs.existsSync(path.join(hooksDir, 'post-commit')), 'hook só do faststunt é apagado');
	fs.rmSync(dir, { recursive: true, force: true });
});
