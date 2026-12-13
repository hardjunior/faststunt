import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lista, montar, correrUma, listaComEstado, errosFerramentas } from '../src/ferramentas/executar.js';
import { sintaxe } from '../src/ferramentas/sintaxe.js';

function ctxCom(ferramentas) {
	const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-fer-'));
	const dados = path.join(raiz, 'dados');
	fs.mkdirSync(dados);
	return { raiz, dados, file: path.join(raiz, 'faststunt.config.json'), abs: (p) => path.resolve(raiz, p), cfg: { codigo: { repo: '.' }, ferramentas: { lista: ferramentas } } };
}

test('ferramentas: argumentos validados, sem shell, estados ok/aviso/erro e histórico', async () => {
	const ctx = ctxCom([
		{
			id: 'eco',
			nome: 'Eco',
			comando: ['node', '-e', 'console.log(process.argv.slice(1).join("|")); process.exit(Number(process.argv.at(-1)) || 0)', '--', '{args}'],
			argumentos: [
				{ nome: 'modo', tipo: 'escolha', opcoes: ['a', 'b'], padrao: 'a', forma: '--modo={v}' },
				{ nome: 'nome', tipo: 'texto', forma: '{v}' },
				{ nome: 'tudo', tipo: 'interruptor', forma: '--tudo' },
				{ nome: 'saida', tipo: 'escolha', opcoes: ['0', '1', '3'], padrao: '0', forma: '{v}' },
			],
			avisoSe: [1],
		},
	]);
	const f = lista(ctx)[0];
	assert.deepEqual(montar(ctx, f, { nome: 'x.y', tudo: true }).args.slice(-4), ['--modo=a', 'x.y', '--tudo', '0']);
	assert.throws(() => montar(ctx, f, { modo: 'c' }), /não é uma opção/);
	assert.throws(() => montar(ctx, f, { nome: 'a; rm -rf /' }), /só aceita/);
	assert.throws(() => montar(ctx, f, { nome: '$(whoami)' }), /só aceita/);

	const ok = await correrUma(ctx, 'eco', { nome: 'ola' });
	assert.equal(ok.estado, 'ok');
	assert.match(fs.readFileSync(ok.log, 'utf-8'), /--modo=a\|ola\|0/);
	assert.equal((await correrUma(ctx, 'eco', { saida: '1' })).estado, 'aviso');
	assert.equal((await correrUma(ctx, 'eco', { saida: '3' })).estado, 'erro');
	const u = listaComEstado(ctx)[0];
	assert.equal(u.ultimo.estado, 'erro');
	assert.equal(u.ultimo.nome, 'Eco');

	const nao = await correrUma(ctxCom([{ id: 'x', comando: ['comando-que-nao-existe-faststunt'] }]), 'x');
	assert.equal(nao.estado, 'erro');
	assert.match(nao.resumo, /não encontrado/);
});

test('ferramentas: validação do config', () => {
	assert.deepEqual(errosFerramentas({ lista: [{ id: 'ok-1', comando: ['a'] }] }), []);
	const e = errosFerramentas({ lista: [{ id: 'Mau Id', comando: 'texto' }, { id: 'a', comando: ['x'], argumentos: [{ nome: 'z', tipo: 'outro' }] }, { id: 'a', comando: ['y'] }] });
	assert.ok(e.some((x) => /id: minúsculas/.test(x)));
	assert.ok(e.some((x) => /comando: lista/.test(x)));
	assert.ok(e.some((x) => /tipo: escolha/.test(x)));
	assert.ok(e.some((x) => /repetido/.test(x)));
});

test('sintaxe: apanha o JS partido e salta .min.js e vendor', async () => {
	const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-sin-'));
	const w = (rel, txt) => {
		fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
		fs.writeFileSync(path.join(raiz, rel), txt);
	};
	w('js/bom.js', 'const a = 1;\n');
	w('js/modulo.js', 'import x from "./bom.js";\nexport default x;\n');
	w('js/mau.js', 'const a = [<?= $x ?>];\n');
	w('js/lib.min.js', 'isto não é JS (((');
	w('js/vendor/terceiro.js', 'também não (((');
	const linhas = [];
	const r = await sintaxe({ raiz, js: ['js'], log: (l) => linhas.push(l) });
	assert.equal(r, 1);
	const txt = linhas.join('\n');
	assert.match(txt, /mau\.js/);
	assert.doesNotMatch(txt, /bom\.js|modulo\.js|lib\.min|terceiro/);
	assert.match(txt, /JS: 3 ficheiros, 1 com erro/);
	fs.rmSync(raiz, { recursive: true, force: true });
});

test('ferramentas: opções vindas de um comando, interruptor desligado e pré-visualização', async () => {
	const { prepararOpcoes, previa } = await import('../src/ferramentas/executar.js');
	const ctx = ctxCom([
		{
			id: 'mig',
			confirmar: 'migrate',
			comando: ['node', '-e', '0', '--', '{args}'],
			argumentos: [
				{ nome: 'db', tipo: 'escolha', forma: '--db={v}', opcoesDe: { comando: ['node', '-e', 'console.log("  schema   n\\n  sgotpt_a  1\\n  sgotpt_b  0\\nfim")'], padrao: '^\\s+(sgotpt_\\w+)\\s+\\d+' } },
				{ nome: 'pretend', tipo: 'interruptor', forma: '--pretend', padrao: true, semConfirmar: true },
			],
		},
	]);
	await prepararOpcoes(ctx);
	const arg = listaComEstado(ctx)[0].argumentos;
	assert.deepEqual(arg[0].opcoes, ['sgotpt_a', 'sgotpt_b']);
	assert.equal(arg[1].semConfirmar, true);
	assert.match((await previa(ctx, 'mig', { db: 'sgotpt_b' })).comando, /node -e 0 -- --db=sgotpt_b --pretend$/);
	assert.doesNotMatch((await previa(ctx, 'mig', { pretend: false })).comando, /--pretend/, 'desligado de propósito não volta ao padrão');
	await assert.rejects(previa(ctx, 'mig', { db: 'sgotpt_c' }), /não é uma opção/);
	assert.ok(errosFerramentas({ lista: [{ id: 'x', comando: ['a'], argumentos: [{ nome: 'db', tipo: 'escolha', opcoesDe: { comando: ['a'], padrao: '(' } }] }] }).some((e) => /expressão regular/.test(e)));
});
