import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codigoSaida, comEstado, contar, cruzar, decidir, ficheiro, gravar, idBd, ler, passagemPontos, pontosBd, pontosEsquema, pontosFerramentas, pontosRaias, recolher, textoConsola } from '../src/pontos/pontos.js';
import { filtrar } from '../src/ui/pontos.js';

const p = (id, impressao = 'a', extra = {}) => ({ id, origem: id.split(':')[0], tipo: 't', grav: 'media', titulo: id, grupo: 'Grupo', area: '', motivo: 'porque', sugestao: 'fazer', impressao, ...extra });
const D1 = '2026-01-01T00:00:00.000Z';
const D2 = '2026-01-02T00:00:00.000Z';
const D3 = '2026-01-03T00:00:00.000Z';

test('pontos: nasce «ver», desaparece «corrigido», volta «ver» com aviso', () => {
	const lidas = ['raias'];
	let g = cruzar([p('raias:1'), p('raias:2')], null, { lidas, agora: D1 });
	assert.equal(g.pontos['raias:1'].estado, 'ver');
	g = decidir(g, { ids: ['raias:1'], estado: 'corrigir' }, D1);
	g = cruzar([p('raias:2')], g, { lidas, agora: D2 });
	assert.equal(g.pontos['raias:1'].corrigido, D2);
	assert.deepEqual([contar(g).abertos, contar(g).corrigido], [1, 1]);
	assert.throws(() => decidir(g, { ids: ['raias:1'], estado: 'ver' }), /já corrigido/);
	g = cruzar([p('raias:1'), p('raias:2')], g, { lidas, agora: D3 });
	assert.equal(g.pontos['raias:1'].estado, 'ver');
	assert.equal(g.pontos['raias:1'].reaberto.porque, 'voltou');
});

test('pontos: uma origem que falhou, ou uma ferramenta por correr, não dá nada por corrigido', () => {
	let g = cruzar([p('raias:1'), p('bd:1'), p('ferramentas:x')], null, { lidas: ['raias', 'bd', 'ferramentas'], agora: D1 });
	g = cruzar([], g, { lidas: ['raias', 'ferramentas'], desconhecidos: ['ferramentas:x'], agora: D2 });
	assert.ok(g.pontos['raias:1'].corrigido);
	assert.ok(!g.pontos['bd:1'].corrigido, 'a base de dados não foi lida');
	assert.ok(!g.pontos['ferramentas:x'].corrigido, 'está a correr');
	const l = comEstado([], g);
	assert.equal(l.find((x) => x.id === 'bd:1').semDados, true);
	assert.equal(codigoSaida({ erros: { bd: 'x' }, conta: contar(g) }), 2);
});

test('pontos: «não é problema» pede motivo, cala o ponto e reabre se o código mudar', () => {
	const lidas = ['raias'];
	let g = cruzar([p('raias:1')], null, { lidas, agora: D1 });
	assert.throws(() => decidir(g, { ids: ['raias:1'], estado: 'nao' }), /porque/);
	assert.throws(() => decidir(g, { ids: ['raias:1'], estado: 'corrigido' }), /desconhecido/);
	assert.throws(() => decidir(g, { ids: ['__proto__'], estado: 'ver' }), /já não existem/);
	g = decidir(g, { ids: ['raias:1'], estado: 'nao', motivo: 'é pública de propósito' }, D1);
	assert.equal(codigoSaida({ erros: {}, conta: contar(g) }), 0);
	const igual = cruzar([p('raias:1')], g, { lidas, agora: D2 });
	assert.equal(igual.pontos['raias:1'].estado, 'nao');
	const sumiu = cruzar([], g, { lidas, agora: D2 });
	assert.equal(contar(sumiu).corrigido, 0, 'o que não era problema não conta como corrigido');
	assert.equal(cruzar([p('raias:1')], sumiu, { lidas, agora: D3 }).pontos['raias:1'].estado, 'nao', 'e se voltar igual continua decidido');
	const mudou = cruzar([p('raias:1', 'b')], g, { lidas, agora: D2 });
	assert.equal(mudou.pontos['raias:1'].estado, 'ver');
	const [x] = comEstado([p('raias:1', 'b')], mudou, Date.parse(D2));
	assert.deepEqual([x.reaberto.porque, x.motivoNao, x.impressao], ['mudou', 'é pública de propósito', undefined]);
});

test('pontos: «novo» é só o que aparece depois da primeira leitura da origem', () => {
	let g = cruzar([p('raias:1')], null, { lidas: ['raias'], agora: D1 });
	g = cruzar([p('raias:1'), p('raias:2')], g, { lidas: ['raias'], agora: D2 });
	const l = comEstado([p('raias:1'), p('raias:2')], g, Date.parse(D3));
	assert.deepEqual(l.map((x) => x.novo), [false, true]);
});

test('pontos: base de dados junta schemas e o n.º de linhas não reabre', () => {
	const m = (n, grav) => ({ tipo: 'sem-indice', grav, alvo: 's.t', titulo: 't.c não tem índice', motivo: `lê tudo (cerca de ${n} linhas).`, sugestao: 'x', sql: 'ALTER' });
	const de = (n) => pontosBd([{ schema: 's1', tabelas: [{ id: 's.t', area: 'Frota' }], melhorias: [m(n, 'baixa')] }, { schema: 's2', tabelas: [], melhorias: [m(9, 'media')] }]);
	const [a] = de(10);
	assert.deepEqual([de(10).length, a.schemas, a.grav, a.area, a.id], [1, ['s1', 's2'], 'media', 'Frota', idBd(m(1))]);
	assert.equal(a.impressao, de(999)[0].impressao);
});

test('pontos: ferramentas em aviso ou erro, sem repetir o Esquema nem a própria', () => {
	const f = (id, comando, estado, extra = {}) => ({ id, nome: id, descricao: '', validar: true, comando, ultimo: estado ? { id: 'r', tipo: 'ferramenta-' + id, estado, resumo: 'fim', inicio: D1 } : null, ...extra });
	const r = pontosFerramentas([f('a', 'x a', 'aviso'), f('b', 'x b', 'erro'), f('c', 'x c', 'ok'), f('d', 'x d'), f('e', 'x e', 'erro', { aCorrer: {} }), f('m', 'x m', 'erro', { validar: false }), f('pontos', 'faststunt pontos', 'aviso'), f('schema', 'php g schema:check {args}', 'aviso')], ['php', 'g', 'schema:check', '--json']);
	assert.deepEqual(r.pontos.map((x) => [x.id, x.grav]), [['ferramentas:a', 'media'], ['ferramentas:b', 'alta']]);
	assert.deepEqual(r.desconhecidos, ['ferramentas:d', 'ferramentas:e']);
});

test('pontos: esquema e raias', () => {
	const e = { id: 'coluna:c:t.x', tipo: 'coluna', ambito: 'c', tabela: 't', coluna: 'x', tem: ['a'], falta: ['b'], fix: [{ schema: 'b', sql: 'ALTER' }], explicar: 'falta', sugestao: 's' };
	const [x] = pontosEsquema({ pontos: [e] }, () => 'Frota');
	assert.deepEqual([x.id, x.grav, x.titulo, x.area, x.ver.foco], ['esquema:coluna:c:t.x', 'alta', 't.x', 'Frota', e.id]);
	const g = (corpo) => ({ rotas: [{ id: 'POST /a', handler: 'Ns\\A:m', antes: ['checkAuth'] }], metodos: new Map([['a::m', { ficheiro: 'A.php', linha: 2, fim: 3 }]]), texto: () => `<?php\n${corpo}\n}\nfora` });
	const perc = () => ({ passos: [{ i: 0, inicio: true, titulo: 'A::m', ficheiro: 'A.php', linha: 2 }], sinais: [{ tipo: 'so-sessao', grav: 'media', titulo: 'Grava só com a sessão', motivo: 'm', sugestao: 's', passos: [0] }] });
	const [r] = pontosRaias(g('um'), perc);
	assert.deepEqual([r.id, r.ficheiro, r.linha], ['raias:so-sessao:POST /a', 'A.php', 2]);
	assert.equal(r.impressao, pontosRaias(g('  um '), perc)[0].impressao, 'mudar espaços não reabre');
	assert.notEqual(r.impressao, pontosRaias(g('dois'), perc)[0].impressao);
});

test('pontos: ficheiro estragado dá erro e não é substituído; a recolha sobrevive a uma origem partida', async () => {
	const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-pontos-'));
	const ctx = { dados, raiz: dados, file: path.join(dados, 'c.json'), abs: (x) => path.resolve(dados, x), cfg: { esquema: { comando: ['comando-que-nao-existe'] }, ferramentas: { lista: [] } } };
	try {
		gravar(ctx, cruzar([p('esquema:1')], null, { lidas: ['esquema'], agora: D1 }));
		const r = await recolher(ctx, async () => { throw new Error('sem grafo'); });
		assert.deepEqual(Object.keys(r.erros).sort(), ['esquema', 'raias', 'seguranca']);
		assert.equal(r.pontos[0].estado, 'ver', 'não ficou corrigido');
		fs.writeFileSync(ficheiro(ctx), '{ estragado');
		assert.throws(() => ler(ctx), /não o vou substituir/);
		await assert.rejects(recolher(ctx, async () => null));
		assert.equal(fs.readFileSync(ficheiro(ctx), 'utf-8'), '{ estragado');
	} finally {
		fs.rmSync(dados, { recursive: true, force: true });
	}
});

test('pontos: passagem ao chat, texto do terminal e filtros da página', () => {
	const g = decidir(cruzar([p('raias:1'), p('bd:2', 'a', { grav: 'alta', sql: 'SELECT 1' })], null, { lidas: ['raias', 'bd'], agora: D1 }), { ids: ['raias:1'], nota: 'ver com a oficina', estado: 'corrigir' }, D1);
	const l = comEstado([p('raias:1'), p('bd:2', 'a', { grav: 'alta', sql: 'SELECT 1' })], g);
	assert.equal(l[0].id, 'bd:2', 'o mais grave primeiro');
	const md = passagemPontos(l, { projeto: 'X', regras: ['Regra 1'] });
	for (const t of ['Pontos por corrigir — X', '- Regra 1', '## Ver primeiro', 'confirmado: por corrigir', 'Nota: ver com a oficina', '```sql']) assert.ok(md.includes(t), t);
	assert.match(textoConsola({ pontos: l, erros: {}, conta: contar(g) }).at(-1), /^2 em aberto \(1 a ver primeiro, 1 médios, 0 pequenos\) · 1 por corrigir/);
	assert.deepEqual(filtrar(l, { estado: 'abertos' }).length, 2);
	assert.deepEqual(filtrar(l, { estado: 'corrigir' }).map((x) => x.id), ['raias:1']);
	assert.deepEqual(filtrar(l, { estado: 'abertos', busca: 'OFICINA' }).map((x) => x.id), ['raias:1']);
	assert.equal(filtrar(l, { estado: 'abertos', area: 'Sem área', origem: 'bd', grav: 'alta' }).length, 1);
});
