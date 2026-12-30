import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extrairJson, normalizar, passagemMarkdown, gravarPassagem, usoDasTabelas } from '../src/esquema/esquema.js';
import { casa, disposicao } from '../src/ui/esquema.js';
import { validateConfig } from '../src/config.js';

const BRUTO = {
	gerado: '2026-12-18T22:52:39+00:00',
	ambitos: [
		{
			ambito: 'central',
			schemas: ['s_a', 's_b', 's_c'],
			tipo: { 'viatura.obs': { s_a: 'varchar(50) NULL', s_b: 'varchar(80) NULL', s_c: 'varchar(50) NULL' } },
			coluna: { 'mapa.data_local': ['s_b'] },
			so_em: { app_menu: ['s_b'], kmdiario: ['s_b'], app_cloud: ['s_b'], conducao: ['s_a', 's_c'] },
			fix: {
				alterar: [{ schema: 's_b', tabela: 'mapa', coluna: 'data_local', de: '—', para: 'date NULL', sql: 'ALTER TABLE `s_b`.`mapa` ADD COLUMN `data_local` date NULL' }],
				mao: [{ coluna: 'viatura.obs', motivo: 'defaults explícitos diferentes' }],
			},
		},
		{ ambito: 'log', schemas: ['l_a', 'l_b'], tipo: [], coluna: [], so_em: [], fix: { alterar: [], mao: [] } },
	],
	vistas_alheias: [],
};

const USO = new Map([
	['kmdiario', [{ nome: 'KmDiario', tipo: 'model' }]],
	['menu', [{ nome: 'Menu', tipo: 'model' }, { nome: 'MenuController', tipo: 'controller' }]],
	['conducao', [{ nome: 'Conducao', tipo: 'model' }]],
]);

test('esquema: o JSON vem depois de avisos na saída', () => {
	const j = extrairJson('\x1b[33m  Legado, fora do DATABASES (ignorado): x\x1b[0m\n{\n  "ambitos": []\n}\n');
	assert.deepEqual(j, { ambitos: [] });
	assert.throws(() => extrairJson('só texto'), /não devolveu JSON/);
});

test('esquema: pontos com explicação, uso e ordem do percurso', () => {
	const d = normalizar(BRUTO, USO);
	assert.deepEqual(
		d.pontos.map((p) => [p.passo, p.classe || p.tipo, p.tabela]),
		[
			[1, 'coluna', 'mapa'],
			[2, 'tipo', 'viatura'],
			[4, 'usada', 'conducao'],
			[4, 'usada', 'kmdiario'],
			[5, 'parecida', 'app_menu'],
			[6, 'legado', 'app_cloud'],
		],
	);
	const col = d.pontos[0];
	assert.deepEqual(col.falta, ['s_b']);
	assert.deepEqual(col.tem, ['s_a', 's_c']);
	assert.equal(col.fix.length, 1);
	assert.match(col.sugestao, /schema:fix/);
	assert.match(d.pontos[1].sugestao, /defaults explícitos diferentes/);
	const menu = d.pontos.find((p) => p.tabela === 'app_menu');
	assert.equal(menu.uso.parecida.nome, 'menu');
	assert.equal(menu.uso.parecida.por.length, 2);
	assert.deepEqual(d.pontos.find((p) => p.tabela === 'conducao').falta, ['s_b']);
	assert.deepEqual(d.conta, { coluna: 1, tipo: 1, usada: 2, parecida: 1, legado: 1 });
	assert.deepEqual(d.ambitos.map((a) => a.ambito), ['central', 'log']);
});

test('esquema: passagem em Markdown com regras, SQL e só os pontos escolhidos', () => {
	const d = normalizar(BRUTO, USO);
	const md = passagemMarkdown(d, { projeto: 'loja', regras: ['Nunca commitar'], comando: ['php', 'consola.php', 'schema:check', '--json'], quando: '2026-12-18T23:00:00Z' });
	assert.match(md, /^# Alinhamento do esquema — loja/);
	assert.match(md, /## Regras do projeto\n\n- Nunca commitar/);
	assert.match(md, /## 1\. Colunas em falta/);
	assert.match(md, /```sql\n-- s_b\nALTER TABLE `s_b`.`mapa`/);
	assert.match(md, /O código usa «menu»: Menu, MenuController/);
	assert.match(md, /`php consola.php schema:check --json` \(só leitura\)/);
	const um = passagemMarkdown(d, { ids: ['so_em:central:app_cloud'] });
	assert.ok(!um.includes('mapa.data_local'));
	assert.match(um, /app_cloud/);
	assert.match(um, /1 tabelas só nalguns schemas, sem uso no código/);
});

test('esquema: tudo alinhado diz-se com clareza', () => {
	const d = normalizar({ ambitos: [{ ambito: 'log', schemas: ['a'], tipo: {}, coluna: {}, so_em: {}, fix: {} }] });
	assert.equal(d.pontos.length, 0);
	assert.match(passagemMarkdown(d), /Tudo alinhado/);
});

test('esquema: a passagem grava-se em <dados>/passagens', () => {
	const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-esq-'));
	const f = gravarPassagem({ dados }, '# x\n', new Date('2026-12-18T23:05:00Z'));
	assert.equal(path.basename(f), 'esquema-20261218-2305.md');
	assert.equal(fs.readFileSync(f, 'utf-8'), '# x\n');
	fs.rmSync(dados, { recursive: true, force: true });
});

test('esquema: quem usa cada tabela vem das ligações do Mapa', () => {
	const uso = usoDasTabelas({
		nos: [
			{ id: 'a', n: 'Viatura', t: 'model' },
			{ id: 'b', n: 'ViaturaController', t: 'controller' },
			{ id: 'tabela:viatura', n: 'Viatura', t: 'tabela' },
		],
		ligacoes: [
			{ s: 'a', t: 'tabela:viatura' },
			{ s: 'b', t: 'tabela:viatura' },
			{ s: 'b', t: 'a' },
		],
	});
	assert.deepEqual([...uso.keys()], ['viatura']);
	assert.deepEqual(uso.get('viatura').map((u) => u.nome), ['Viatura', 'ViaturaController']);
});

test('esquema: pesquisa aproximada e ilhas por baixo dos schemas', () => {
	assert.ok(casa('app_viatura_salva', 'vsalva'));
	assert.ok(casa('kmdiario', 'diar'));
	assert.ok(!casa('kmdiario', 'zz'));
	const d = normalizar(BRUTO, USO);
	const lay = disposicao(d.ambitos, d.pontos);
	assert.equal(lay.faixas.length, 2);
	const nos = lay.faixas[0].nos;
	assert.equal(nos.length, 6);
	// nenhuma pílula se sobrepõe a outra
	for (const a of nos) for (const b of nos) if (a !== b) assert.ok(Math.abs(a.x - b.x) >= 176 || Math.abs(a.y - b.y) >= 28, `${a.p.id} sobre ${b.p.id}`);
	assert.equal(lay.faixas[1].nos.length, 0);
	assert.ok(lay.faixas[1].y > lay.faixas[0].y);
});

test('esquema: config só aceita listas de textos', () => {
	assert.deepEqual(validateConfig({ esquema: { comando: ['php', 'x'], regras: ['a'] } }), []);
	assert.equal(validateConfig({ esquema: { comando: 'php x' } }).length, 1);
	assert.equal(validateConfig({ esquema: { regras: [1] } }).length, 1);
});
