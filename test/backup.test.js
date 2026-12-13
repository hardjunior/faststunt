import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { runBackup } from '../src/backup/run.js';

// Nomes das entradas, lidos do diretório central do zip (o tar do Linux não lê zip).
function listarZip(zip) {
	const b = fs.readFileSync(zip);
	let fim = b.length - 22;
	while (fim >= 0 && b.readUInt32LE(fim) !== 0x06054b50) fim--;
	assert.ok(fim >= 0, 'zip sem diretório central');
	const n = b.readUInt16LE(fim + 10);
	let p = b.readUInt32LE(fim + 16);
	const nomes = [];
	for (let i = 0; i < n; i++) {
		const lenNome = b.readUInt16LE(p + 28);
		nomes.push(b.toString('utf-8', p + 46, p + 46 + lenNome));
		p += 46 + lenNome + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
	}
	return nomes.filter((x) => !x.endsWith('/')).sort();
}

test('backup: zip, destino verificado, sem-alterações, retenção e espelho git', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-bk-'));
	const dest = path.join(dir, 'destino');
	const w = (rel, txt) => {
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.writeFileSync(path.join(dir, rel), txt);
	};
	w('a.ini', 'x=1');
	w('b.md', '# b');
	w('ignorar.log', 'nao');
	w('agent/skills/s.md', 'skill');
	w('agent/node_modules/lixo.js', 'lixo');
	w(
		'faststunt.config.json',
		JSON.stringify({
			projeto: 't',
			dados: 'dados',
			backup: {
				nome: 'TESTE',
				local: 'local',
				destinos: [dest],
				manter: 2,
				itens: [{ origem: '*.ini' }, { origem: '*.md' }, { origem: 'agent', destino: '.agent', excluir: ['node_modules'] }, { origem: 'nao-existe', opcional: true }],
				gitEspelho: { ativo: true, origem: 'agent', destino: 'espelho', excluir: ['node_modules', '.git'] },
			},
		}),
	);
	const ctx = loadConfig(path.join(dir, 'faststunt.config.json'));
	const zips = () => fs.readdirSync(dest).filter((n) => n.endsWith('.zip')).sort();

	const r1 = await runBackup(ctx, { modo: 'rapido', quiet: true });
	assert.equal(r1.estado, 'ok', JSON.stringify(r1));
	assert.equal(zips().length, 1);
	assert.deepEqual(listarZip(path.join(dest, zips()[0])), ['.agent/skills/s.md', 'a.ini', 'b.md']);
	assert.equal(r1.localMantido, null, 'zip local apagado depois de enviado');
	assert.ok(fs.existsSync(path.join(dir, 'espelho/.git')), 'espelho git criado');
	assert.ok(fs.existsSync(path.join(dir, 'espelho/skills/s.md')));
	assert.ok(!fs.existsSync(path.join(dir, 'espelho/node_modules')));

	const r2 = await runBackup(ctx, { modo: 'rapido', quiet: true });
	assert.equal(r2.estado, 'sem-alteracoes');
	assert.equal(zips().length, 1);

	// duas alterações => dois zips novos; retenção mantém os 2 mais recentes
	for (let i = 0; i < 2; i++) {
		w('a.ini', `x=${i + 2}`);
		await new Promise((r) => setTimeout(r, 1100)); // nomes com segundos distintos
		const r = await runBackup(ctx, { modo: 'rapido', quiet: true });
		assert.equal(r.estado, 'ok');
	}
	assert.equal(zips().length, 2);

	// destino impossível: zip local fica, estado erro
	const raw = JSON.parse(fs.readFileSync(ctx.file, 'utf-8'));
	raw.backup.destinos = [path.join(dir, 'a.ini', 'nao-e-pasta')];
	fs.writeFileSync(ctx.file, JSON.stringify(raw));
	w('b.md', '# mudou');
	const r5 = await runBackup(loadConfig(ctx.file), { modo: 'rapido', quiet: true });
	assert.equal(r5.estado, 'erro');
	assert.ok(r5.localMantido && fs.existsSync(r5.localMantido));

	fs.rmSync(dir, { recursive: true, force: true });
});
