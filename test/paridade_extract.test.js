// Paridade com o extract_php.py: mesma saída (stdout e stderr) e mesmo código
// de saída para mapa, extração, esqueleto e grep. Só corre quando o projeto
// de referência e o Python estão presentes:
//   FASTSTUNT_PARIDADE=<pasta com src/tools/extract_php.py e src/app>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(here, '../bin/faststunt.js');
const PUB = process.env.FASTSTUNT_PARIDADE || '';
const PY = path.join(PUB, 'src/tools/extract_php.py');
const pyOk = spawnSync('python', ['--version']).status === 0;
const skip = !PUB || !fs.existsSync(PY) || !pyOk ? 'defina FASTSTUNT_PARIDADE (e tenha Python) para correr' : false;

function py(args) {
	const r = spawnSync('python', [PY, ...args], { cwd: PUB, encoding: 'utf-8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, maxBuffer: 64 << 20 });
	// o print() do Python em Windows escreve \r\n
	const nl = (s) => s.replace(/\r\n/g, '\n');
	return { code: r.status, out: nl(r.stdout), err: nl(r.stderr) };
}
function js(args) {
	const r = spawnSync(process.execPath, [BIN, ...args], { cwd: PUB, encoding: 'utf-8', maxBuffer: 64 << 20 });
	return { code: r.status, out: r.stdout, err: r.stderr };
}
function same(a, b, label) {
	assert.equal(b.out, a.out, `${label}: stdout difere`);
	assert.equal(b.err, a.err, `${label}: stderr difere`);
	assert.equal(b.code, a.code, `${label}: código de saída difere`);
}

const FILES = [
	'src/app/Controllers/ViaturaController.php',
	'src/app/Controllers/MapaVoltaController.php',
	'src/app/Models/Viatura.php',
	'src/app/Database/Database.php',
	'src/app/Controllers/GestaoOficinaController.php',
	'src/app/Suporte/Security.php',
	'src/app/Routes/tenant.php',
];

test('paridade: mapa por ficheiro', { skip }, () => {
	for (const f of FILES) same(py([f, '--map']), js(['mapa', f]), `mapa ${f}`);
});

test('paridade: extração + esqueleto + método inexistente', { skip }, () => {
	for (const f of FILES) {
		same(py([f, 'getHeaderView', 'search', '__construct', '--skeleton']), js(['metodo', f, 'getHeaderView', 'search', '__construct', '--skeleton']), `extract ${f}`);
		same(py([f, '__construct', '--no-doc']), js(['metodo', f, '__construct', '--no-doc']), `no-doc ${f}`);
	}
});

test('paridade: grep num ficheiro e numa pasta', { skip }, () => {
	for (const f of FILES) same(py([f, '--grep', 'zona|BD_', '--no-doc']), js(['grep', 'zona|BD_', f, '--no-doc']), `grep ${f}`);
	same(py(['src/app', '--grep', 'BD_GENERAL']), js(['grep', 'BD_GENERAL', 'src/app']), 'grep pasta');
	same(py(['src/app', '--grep', 'padraoQueNaoExisteXYZ']), js(['grep', 'padraoQueNaoExisteXYZ', 'src/app']), 'grep sem resultados');
});

test('paridade: mapa de pasta (peso por ficheiro)', { skip }, () => {
	same(py(['src/app', '--map']), js(['mapa', 'src/app']), 'mapa pasta');
});
