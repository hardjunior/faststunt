import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { carregar, ciclos, middlewares, passagemRaias, percurso, resumoRotas, RAIAS } from '../src/diagrama/raias.js';
import { fiosRaias, mermaidRaias } from '../src/ui/diagramas.js';
import { validateConfig } from '../src/config.js';

const ROTAS = `<?php
$route->middleware(["checkAuth"]);
$route->post("/a", "AController:grava", "a");
// $route->middleware([]);
$route->post("/b", "AController:seguro", "b");
$route->middleware([]);
$route->get("/c", "AController:grava", "c");
$route->get("/d", "Sub\\\\AController:ler", "d");
$route->get("/x", "Falta:nada", "x");
`;
const CTRL = `<?php
class AController extends Controller {
	public function grava() {
		(new Um())->save();
		(new Dois())->save();
		$xlsx->save('ficheiro.xlsx');
		$x->save();
	}
	public function seguro() {
		csrf_verify($d);
		DB::beginTransaction();
		(new Um())->save();
		(new Dois())->save();
		(new Log())->save();
	}
	public function ler() {
		foreach ((new Um())->find()->fetch() as $l) {
			(new Dois())->findById(1);
			$this->apoio();
		}
		return echoJson([]);
	}
	private function apoio() {
		(new Um())->find();
	}
}
`;
const metodo = (n) => CTRL.split('\n').findIndex((l) => l.includes(`function ${n}(`)) + 1;

function grafo(opcoes = {}) {
	const db = new DatabaseSync(':memory:');
	db.exec('CREATE TABLE symbols (id INTEGER PRIMARY KEY, file, kind, name, name_l, cls, cls_l, sline, eline, meta); CREATE TABLE edges (file, src, src_l, dst, dst_l, kind, line)');
	const s = db.prepare('INSERT INTO symbols (file, kind, name, name_l, cls, cls_l, sline, eline, meta) VALUES (?,?,?,?,?,?,?,?,?)');
	const e = db.prepare('INSERT INTO edges VALUES (?,?,?,?,?,?,?)');
	ROTAS.split('\n').forEach((l, i) => {
		const m = /^\$route->(get|post)\("([^"]+)", "([^"]+)", "([^"]+)"/.exec(l);
		if (m) s.run('rotas.php', 'rota', 'rota:' + m[4], 'rota:' + m[4], null, null, i + 1, i + 1, JSON.stringify({ verbo: m[1].toUpperCase(), caminho: m[2], handler: m[3].replace('\\\\', '\\') }));
	});
	s.run('A.php', 'class', 'AController', 'acontroller', null, null, 2, 30, '{"parent":"Controller"}');
	for (const n of ['Um', 'Dois', 'Log']) {
		s.run(n + '.php', 'class', n, n.toLowerCase(), null, null, 1, 9, '{"parent":"DataLayer"}');
		s.run(n + '.php', 'model', 'model:' + n, 'model:' + n.toLowerCase(), null, null, 1, 1, JSON.stringify({ tabelas: [n.toLowerCase() + 's'] }));
	}
	const linhas = CTRL.split('\n');
	for (const n of ['grava', 'seguro', 'ler', 'apoio']) {
		const de = metodo(n);
		const ate = linhas.findIndex((l, i) => i >= de && l === '\t}') + 1;
		s.run('A.php', 'method', `AController::${n}`, `acontroller::${n}`, 'AController', 'acontroller', de, ate, null);
		const lig = (dst, kind, i) => e.run('A.php', `AController::${n}`, `acontroller::${n}`, dst, dst.toLowerCase(), kind, i + 1);
		for (let i = de; i < ate; i++) {
			for (const m of linhas[i].matchAll(/new (\w+)\(\)\)->(\w+)\(\)?(?:->(\w+))?/g)) {
				lig(`${m[1]}::${m[2]}`, 'calls', i);
				if (m[3]) lig(`${m[1]}::${m[3]}`, 'calls', i);
			}
			if (/\$x(lsx)?->save/.test(linhas[i])) lig('*::save', 'calls', i);
			if (/this->apoio/.test(linhas[i])) lig('AController::apoio', 'calls', i);
			if (/DB::/.test(linhas[i])) lig('DB::beginTransaction', 'static', i);
			for (const f of ['csrf_verify', 'echoJson']) if (linhas[i].includes(f)) lig(f, 'fn', i);
		}
	}
	return carregar(db, { ler: (f) => ({ 'rotas.php': ROTAS, 'A.php': CTRL })[f] ?? null, opcoes: { registos: ['Log'], ...opcoes } });
}
const da = (g, id) => percurso(g, g.rotas.find((r) => r.id === id));
const tipos = (p) => p.sinais.map((s) => s.tipo).sort();

test('proteção das rotas: vale da linha para baixo e ignora comentários', () => {
	const m = middlewares(ROTAS);
	assert.deepEqual(m.map((x) => x.nomes), [['checkAuth'], []]);
	assert.deepEqual(middlewares("<?php $r->middleware(['a']);\n$r->tenant('/x');").map((x) => x.nomes), [['a'], []]);
	const g = grafo();
	assert.deepEqual(g.rotas.map((r) => r.antes.length), [1, 1, 0, 0, 0]);
});

test('ciclos: só o corpo conta, a condição não', () => {
	assert.deepEqual(ciclos('<?php\nforeach (a() as $b) {\n x();\n y();\n}\n// while (1) {\nz();'), [[3, 4]]);
});

test('percurso: ordem, raias, tabelas e find()->fetch() num só passo', () => {
	const p = da(grafo(), 'GET /d');
	assert.deepEqual(p.passos.map((x) => `${x.prof} ${x.raia} ${x.titulo}`), ['0 utilizador GET /d', '0 controller AController::ler', '0 model Um', '0 model Dois', '0 controller AController::apoio', '1 model Um', '0 resposta echoJson']);
	assert.deepEqual(p.passos[2].tabelas, ['ums']);
	assert.deepEqual([p.passos[2].ciclo, p.passos[3].ciclo, p.passos[5].ciclo], [false, true, true], 'o que é chamado dentro do ciclo também conta');
	assert.deepEqual(tipos(p), ['ciclo']);
	assert.ok(p.passos.every((x) => RAIAS.some(([id]) => id === x.raia)));
});

test('sinais: só com sessão, sem sessão, GET que grava, sem transação', () => {
	const g = grafo();
	const a = da(g, 'POST /a');
	assert.deepEqual(tipos(a), ['sem-transacao', 'so-sessao']);
	assert.equal(a.passos.filter((x) => x.anonimo).length, 1, 'save() com argumentos é um ficheiro, não a base de dados');
	assert.deepEqual(tipos(da(g, 'GET /c')), ['get-grava', 'sem-sessao', 'sem-transacao']);
	const b = da(g, 'POST /b');
	assert.deepEqual(tipos(b), [], 'com CSRF e transação não há nada a assinalar');
	assert.equal(b.passos.find((x) => x.titulo === 'Log').registo, true);
});

test('sinais: rotas públicas de propósito e verificações escritas à mão', () => {
	assert.deepEqual(tipos(da(grafo({ semSessao: ['rotas.php'] }), 'GET /c')), ['sem-transacao']);
	assert.ok(!tipos(da(grafo({ noCodigo: { nivel: 'new Um' } }), 'POST /a')).includes('so-sessao'));
});

test('rota sem código não rebenta; resumo, passagem e Mermaid', () => {
	const g = grafo();
	assert.match(da(g, 'GET /x').passos.at(-1).detalhe, /não encontrado/);
	assert.equal(resumoRotas(g).length, 5);
	const a = da(g, 'POST /a');
	const f = fiosRaias([{ i: 0, raia: 'controller' }, { i: 1, raia: 'resposta' }, { i: 2, raia: 'model' }]);
	assert.deepEqual(f.map((x) => [x.a.i, x.b.i, x.saida]), [[0, 1, true], [0, 2, false]], 'uma resposta a meio é uma saída, não parte do caminho');
	const md = passagemRaias([a], { regras: ['r1'] });
	assert.match(md, /## POST \/a/);
	assert.match(md, /Grava só com a sessão/);
	assert.match(md, /nenhuma é uma falha provada/);
	assert.match(mermaidRaias(RAIAS, a.passos), /subgraph model\["Model"\][\s\S]*p0 --> p1/);
});

test('configuração: valida diagrama.raias', () => {
	const erros = (raias) => JSON.stringify(validateConfig({ projeto: 'x', raiz: '.', diagrama: { raias } }));
	assert.match(erros({ sessao: 'checkAuth' }), /raias\.sessao/);
	assert.match(erros({ noCodigo: { nivel: '(' } }), /noCodigo/);
	assert.doesNotMatch(erros({ sessao: ['a'], noCodigo: { csrf: 'x' } }), /raias/);
});
