// No Windows, um programa de consola lançado por um processo sem janela (o painel,
// as tarefas agendadas) abre uma consola visível, a não ser que vá com
// windowsHide: true. O painel atualiza-se a cada 20 s, por isso uma chamada sem
// windowsHide fazia piscar uma janela de comandos a cada atualização.
// Este teste garante que todas as chamadas a spawn/execFile levam windowsHide,
// exceto as janelas pedidas de propósito (marcadas com "janela visível de propósito").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const CHAMADA = /(?<![.\w])(spawn|spawnSync|execFile|execFileSync|exec|execSync)\(/;

function ficheiros(dir) {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? ficheiros(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
}

test('todos os programas lançados escondem a consola (windowsHide)', () => {
	const faltas = [];
	for (const f of ficheiros(SRC)) {
		if (f.includes(`${path.sep}ui${path.sep}`) && !f.endsWith('server.js')) continue; // código do browser
		const linhas = fs.readFileSync(f, 'utf-8').split('\n');
		linhas.forEach((l, i) => {
			if (!CHAMADA.test(l) || /^\s*(\/\/|\*)/.test(l) || /function (exec|correr)\(/.test(l)) return;
			const perto = linhas.slice(Math.max(0, i - 1), i + 5).join('\n');
			if (/windowsHide:\s*true/.test(perto) || /janela visível de propósito/.test(perto)) return;
			// chamadas ao "exec" interno do compose.js (que já esconde a janela)
			if (f.endsWith(`docker${path.sep}compose.js`) && !/(execFile|spawn)\(/.test(l)) return;
			faltas.push(`${path.relative(SRC, f)}:${i + 1}: ${l.trim().slice(0, 120)}`);
		});
	}
	assert.deepEqual(faltas, [], `sem windowsHide (piscam uma consola no Windows):\n${faltas.join('\n')}`);
});
