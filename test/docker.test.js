import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lerPs, juntarServicos, argsAcao, argsComando, argsConsola, argsTerminal, cfgDocker, errosDocker, verificarPasta, shellDe, consola } from '../src/docker/compose.js';
import { validateConfig } from '../src/config.js';

function ctxCom(docker = {}, backup = {}) {
	const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-docker-'));
	return { raiz, dados: path.join(raiz, 'dados'), abs: (p) => (path.isAbsolute(p) ? p : path.resolve(raiz, p)), cfg: { docker, backup } };
}

const ps = (o) => ({ Service: 'php', Name: 'gtfs-php', State: 'running', Health: 'healthy', Status: 'Up 2 minutes (healthy)', Image: 'php:8.4', Publishers: [], ...o });

test('lerPs: uma linha JSON por contentor (compose recente)', () => {
	const txt = [
		JSON.stringify(ps({ Publishers: [{ URL: '127.0.0.1', TargetPort: 80, PublishedPort: 80, Protocol: 'tcp' }, { URL: '::', TargetPort: 80, PublishedPort: 80, Protocol: 'tcp' }, { URL: '', TargetPort: 9000, PublishedPort: 0, Protocol: 'tcp' }] })),
		JSON.stringify(ps({ Service: 'mysql', Name: 'gtfs-mysql', State: 'exited', Health: '', Status: 'Exited (0) 1 minute ago' })),
	].join('\n');
	const r = lerPs(txt);
	assert.equal(r.length, 2);
	assert.deepEqual(r[0].portas, [{ endereco: '127.0.0.1', publicada: 80, alvo: 80, protocolo: 'tcp' }], 'porta repetida (IPv4/IPv6) e porta não publicada ficam de fora');
	assert.equal(r[0].saude, 'healthy');
	assert.equal(r[1].estado, 'exited');
});

test('lerPs: lista JSON (compose antigo) e saída vazia', () => {
	assert.equal(lerPs(JSON.stringify([ps({}), ps({ Service: 'mailpit' })])).length, 2);
	assert.deepEqual(lerPs(''), []);
	assert.deepEqual(lerPs('\n'), []);
});

test('juntarServicos: serviços sem contentor aparecem como "por criar"', () => {
	const r = juntarServicos(['php', 'mysql'], lerPs(JSON.stringify(ps({}))));
	assert.deepEqual(r.map((s) => [s.servico, s.estado]), [['php', 'running'], ['mysql', 'por criar']]);
});

test('argsAcao: só as quatro ações, nunca down nem volumes', () => {
	assert.deepEqual(argsAcao('arrancar'), ['compose', 'up', '-d']);
	assert.deepEqual(argsAcao('parar', 'php'), ['compose', 'stop', 'php']);
	assert.deepEqual(argsAcao('reiniciar', 'php'), ['compose', 'restart', 'php']);
	assert.deepEqual(argsAcao('reconstruir'), ['compose', 'up', '-d', '--build']);
	assert.throws(() => argsAcao('down'), /ação desconhecida/);
	assert.throws(() => argsAcao('parar', 'php; rm -rf /'), /serviço inválido/);
	assert.throws(() => argsAcao('parar', '-v'), /serviço inválido/);
});

test('argsComando: pasta de trabalho opcional dentro do contentor', () => {
	assert.deepEqual(argsComando({ servico: 'php', comando: ['npm', 'run', 'build'] }), ['compose', 'exec', '-T', 'php', 'npm', 'run', 'build']);
	assert.deepEqual(argsComando({ servico: 'php', pasta: '/var/www/html', comando: ['php', '-v'] }), ['compose', 'exec', '-T', '-w', '/var/www/html', 'php', 'php', '-v']);
});

test('argsConsola: corre com sh dentro do contentor, uma linha de cada vez', () => {
	assert.deepEqual(argsConsola('php', '  php -v | head -1 '), ['compose', 'exec', '-T', 'php', 'sh', '-lc', 'php -v | head -1']);
	assert.throws(() => argsConsola('php', ''), /Escreve o comando/);
	assert.throws(() => argsConsola('php', 'ls\nrm -rf /'), /numa só linha/);
	assert.throws(() => argsConsola('php', 'x'.repeat(2001)), /demasiado comprido/);
});

test('consola: recusa enquanto docker.consolaLivre não estiver ligado', async () => {
	await assert.rejects(consola(ctxCom({}), 'php', 'id'), /consola livre está desligada/);
});

test('argsTerminal e shellDe: bash por omissão, configurável e validado', () => {
	assert.equal(shellDe(ctxCom({}), 'php'), 'bash');
	assert.equal(shellDe(ctxCom({ terminal: { mailpit: 'sh' } }), 'mailpit'), 'sh');
	assert.throws(() => shellDe(ctxCom({ terminal: { php: 'bash; calc' } }), 'php'), /shell inválido/);
	assert.deepEqual(argsTerminal('D:/p', 'php', 'bash').args, ['compose', 'exec', 'php', 'bash']);
});

test('cfgDocker: pasta vem do backup quando falta; entradas inválidas ficam de fora', () => {
	const c = cfgDocker(ctxCom({ ligacoes: [{ nome: 'ok', url: 'http://localhost:8080' }, { nome: 'mau', url: 'javascript:alert(1)' }], comandos: [{ id: 'build', servico: 'php', comando: ['npm', 'run', 'build'], pasta: 'relativa' }, { id: 'Mau', servico: 'php', comando: ['x'] }] }, { composeDir: 'infra' }));
	assert.equal(c.pasta, 'infra');
	assert.equal(c.ligacoes.length, 1);
	assert.equal(c.comandos.length, 1);
	assert.equal(c.comandos[0].pasta, '', 'pasta relativa dentro do contentor é ignorada');
	assert.equal(c.consolaLivre, false);
});

test('errosDocker / validateConfig', () => {
	assert.deepEqual(errosDocker(undefined), []);
	assert.deepEqual(errosDocker({ pasta: 'docker', ligacoes: [{ nome: 'Site', url: 'https://x.test' }], comandos: [{ id: 'build', servico: 'php', comando: ['npm', 'run', 'build'], pasta: '/var/www' }] }), []);
	const e = validateConfig({ docker: { consolaLivre: 'sim', ligacoes: [{ nome: 'x', url: 'ftp://x' }], comandos: [{ id: 'a', servico: 'php', comando: ['x'] }, { id: 'a', servico: 'php', comando: ['y'], pasta: 'rel' }], terminal: { php: 'bash && calc' } } });
	assert.ok(e.some((x) => x.includes('consolaLivre')));
	assert.ok(e.some((x) => x.includes('ligacoes[0]')));
	assert.ok(e.some((x) => x.includes('id repetido')));
	assert.ok(e.some((x) => x.includes('.pasta')));
	assert.ok(e.some((x) => x.includes('terminal.php')));
});

test('verificarPasta: diz se a pasta existe e se tem o compose', () => {
	const ctx = ctxCom({});
	assert.match(verificarPasta(ctx, 'nao-existe').erro, /não existe/);
	fs.mkdirSync(path.join(ctx.raiz, 'docker'));
	assert.match(verificarPasta(ctx, 'docker').erro, /não encontrei/);
	fs.writeFileSync(path.join(ctx.raiz, 'docker', 'compose.yaml'), 'services: {}\n');
	assert.deepEqual(verificarPasta(ctx, 'docker'), { ok: true, pasta: path.join(ctx.raiz, 'docker'), ficheiro: 'compose.yaml' });
});
