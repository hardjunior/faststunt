import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { classificarRepo, criarJuntador, criarCanal } from '../src/ui/eventos.js';
import { argsEventos, lerEvento } from '../src/docker/aoVivo.js';
import { avisar } from '../src/avisos.js';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

test('classificarRepo: no .git só contam HEAD, index, refs e packed-refs', () => {
	assert.equal(classificarRepo('.git\\HEAD'), 'git');
	assert.equal(classificarRepo('.git/index'), 'git');
	assert.equal(classificarRepo('.git\\refs\\heads\\master'), 'git');
	assert.equal(classificarRepo('.git/packed-refs'), 'git');
	assert.equal(classificarRepo('.git\\objects\\ab\\cdef'), null, 'objetos: o git a trabalhar');
	assert.equal(classificarRepo('.git\\index.lock'), null);
	assert.equal(classificarRepo('.git\\logs\\HEAD'), null);
});

test('classificarRepo: árvore de trabalho conta, salvo node_modules/vendor e o que o .gitignore exclui', () => {
	assert.equal(classificarRepo('src\\app\\Models\\Viatura.php'), 'git');
	assert.equal(classificarRepo('node_modules\\x\\index.js'), null);
	assert.equal(classificarRepo('src\\vendor\\autoload.php'), null);
	assert.equal(classificarRepo('upload\\a\\b.pdf', { ignorar: ['upload'] }), null);
	assert.equal(classificarRepo('uploads.php', { ignorar: ['upload'] }), 'git', 'prefixo só conta por pasta inteira');
	assert.equal(classificarRepo(''), null);
});

test('criarJuntador: avisos repetidos num intervalo curto chegam uma só vez', async () => {
	const recebidos = [];
	const j = criarJuntador((tipo, dados) => recebidos.push([tipo, dados]), { git: 60, runs: 60 });
	for (let i = 0; i < 5; i++) j('git');
	j('runs', { n: 1 });
	j('runs', { n: 2 });
	j('docker-vivo', { a: 1 }); // o gasto não espera
	assert.deepEqual(recebidos, [['docker-vivo', { a: 1 }]]);
	await esperar(120);
	assert.deepEqual(recebidos.slice(1).sort(), [['git', undefined], ['runs', { n: 2 }]].sort());
	j('git');
	j.limpar();
	await esperar(100);
	assert.equal(recebidos.length, 3, 'limpar() cancela o que estava pendente');
});

test('aoVivo: argumentos do docker events e filtro pela pasta do compose', () => {
	const a = argsEventos();
	assert.equal(a[0], 'events');
	assert.ok(a.includes('type=container'));
	assert.ok(a.includes('event=health_status'));
	assert.ok(a.slice(1).every((x) => ['--format', '{{json .}}', '--filter'].includes(x) || /^(type|event)=[a-z_]+$/.test(x)), 'só lê eventos: nada mais vai para o docker');
	const pasta = path.join(os.tmpdir(), 'proj', 'docker');
	const ev = (dir, servico = 'php', acao = 'die') => JSON.stringify({ Type: 'container', Action: acao, Actor: { Attributes: { 'com.docker.compose.project.working_dir': dir, 'com.docker.compose.service': servico, name: 'gtfs-php' } } });
	assert.deepEqual(lerEvento(ev(pasta), pasta), { servico: 'php', acao: 'die' });
	assert.deepEqual(lerEvento(ev(pasta.toUpperCase() + path.sep, 'mysql', 'health_status: healthy'), pasta), { servico: 'mysql', acao: 'health_status: healthy' }, 'maiúsculas e barra final não contam');
	assert.equal(lerEvento(ev(path.join(os.tmpdir(), 'outro')), pasta), null, 'contentores de outro projeto ficam de fora');
	assert.equal(lerEvento('não é json', pasta), null);
});

function ctxTemp() {
	const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-eventos-'));
	const dados = path.join(raiz, 'dados');
	fs.mkdirSync(dados);
	const file = path.join(raiz, 'faststunt.config.json');
	fs.writeFileSync(file, '{}');
	return { raiz, dados, file, abs: (p) => path.resolve(raiz, p), cfg: { codigo: { repo: '.' }, ia: { ativo: false } } };
}

function pagina() {
	const req = new EventEmitter();
	const res = { linhas: [], writeHead() {}, write(t) {
		this.linhas.push(t);
	}, end() {} };
	return { req, res, mensagens: () => res.linhas.filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6))) };
}

test('canal: vigias só com páginas ligadas; passa os avisos; fecha tudo quando a última sai', async () => {
	const ctx = ctxTemp();
	let sem = 0;
	let com = 0;
	const canal = criarCanal({ obterCtx: () => ctx, semPaginas: () => sem++, comPaginas: () => com++ });
	assert.equal(canal.vigias(), 0, 'sem páginas, nada a vigiar');
	const a = pagina();
	const b = pagina();
	canal.ligar(a.req, a.res);
	canal.ligar(b.req, b.res);
	assert.equal(canal.paginas(), 2);
	assert.ok(canal.vigias() > 0);
	assert.equal(com, 1, 'comPaginas só na primeira');
	avisar('ferramentas');
	avisar('ferramentas');
	await esperar(450);
	assert.deepEqual(a.mensagens(), [{ tipo: 'ferramentas' }]);
	assert.deepEqual(b.mensagens(), [{ tipo: 'ferramentas' }]);
	fs.appendFileSync(path.join(ctx.dados, 'runs.jsonl'), '{}\n');
	await esperar(700);
	assert.ok(a.mensagens().some((m) => m.tipo === 'runs'), 'o runs.jsonl mudou: aviso "runs"');
	a.req.emit('close');
	assert.equal(canal.paginas(), 1);
	assert.ok(canal.vigias() > 0);
	b.req.emit('close');
	assert.equal(canal.paginas(), 0);
	assert.equal(canal.vigias(), 0, 'sem páginas, os vigias fecham');
	assert.equal(sem, 1);
	avisar('ferramentas');
	await esperar(400);
	assert.equal(b.mensagens().filter((m) => m.tipo === 'ferramentas').length, 1, 'depois de fechar, já ninguém ouve');
	canal.fechar();
});

test('páginas do painel: nenhum relógio a pedir dados (só avisos do servidor)', () => {
	const ui = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
	for (const f of ['app.js', 'docker.js', 'ferramentas.js', 'gitia.js', 'pontos.js']) {
		const t = fs.readFileSync(path.join(ui, f), 'utf-8');
		assert.ok(!/setInterval\s*\(/.test(t), `${f}: setInterval`);
		const linhas = t.split('\n');
		linhas.forEach((l, i) => {
			if (!/setTimeout\s*\(/.test(l) || !/carregar\s*\(/.test(l)) return;
			// a única exceção: transições na página Docker (5 s, no máximo 3 min)
			const dentro = linhas.slice(Math.max(0, i - 15), i).join('\n');
			assert.ok(f === 'docker.js' && /function transicao\(/.test(dentro), `${f}:${i + 1}: setTimeout a recarregar fora de uma transição`);
		});
	}
});

test('agendamento: consultas ao mesmo tempo partilham uma só ida ao schtasks', { skip: process.platform !== 'win32' }, async () => {
	const { listaTarefas, esquecerLista } = await import('../src/schedule/windows.js');
	esquecerLista();
	const p1 = listaTarefas();
	const p2 = listaTarefas();
	assert.equal(p1, p2);
	const l = await p1;
	assert.ok(Array.isArray(l));
	assert.equal(await listaTarefas(), l, 'depois de lida, fica guardada');
	esquecerLista();
});

test('ui: nenhum handler on… por propriedade devolve false sem querer (cancelaria a tecla)', () => {
	const pasta = new URL('../src/ui/', import.meta.url);
	for (const f of fs.readdirSync(pasta).filter((n) => n.endsWith('.js'))) {
		const txt = fs.readFileSync(new URL(f, pasta), 'utf8');
		const maus = txt.split('\n').filter((l) => /\.on[a-z]+\s*=\s*\(?\w*\)?\s*=>\s*[^{\n]*&&/.test(l));
		assert.deepEqual(maus, [], `${f}: usar chavetas no corpo do handler`);
	}
});
