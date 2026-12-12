import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { buildGraph } from '../src/graph/build.js';
import { openGraph } from '../src/graph/store.js';
import * as q from '../src/graph/query.js';
import { relatorio } from '../src/graph/report.js';

function fixture() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-'));
	const w = (rel, txt) => {
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.writeFileSync(path.join(dir, rel), txt);
	};
	w('faststunt.config.json', JSON.stringify({ projeto: 't', dados: 'dados', codigo: { pastas: ['src'] }, adaptador: { nome: 'php-mvc', views: 'src/View' } }));
	w('src/Routes/web.php', `<?php
$route->namespace("App\\Controllers");
$route->group("viatura");
$route->get("/", "ViaturaController:listar", "viatura.listar");
// $route->get("/x", "ViaturaController:comentada", "viatura.comentada");
$route->get("/herdado", "FilhoController:base", "viatura.herdado");
$route->get("/falta", "ViaturaController:naoExiste", "viatura.falta");
`);
	w('src/Models/Viatura.php', `<?php
namespace App\\Models;
use HardJunior\\Datalayer\\DataLayer;
/**
 * @ambito general
 * @usa viatura_turnos
 */
class Viatura extends DataLayer {
  public function __construct($pre = BD_GENERAL . '.', $pos = '') {
    parent::__construct($pre . "viatura" . $pos, ["matricula"], "codigo", false);
  }
  public function search(string $t): array { return []; }
}
`);
	w('src/Controllers/ViaturaController.php', `<?php
namespace App\\Controllers;
use App\\Models\\Viatura as V;
class ViaturaController extends Controller {
  private V $repo;
  public function listar(): void {
    // ação com acentuação: ção, é, ü — e um emoji 🚚 antes das chamadas
    $s = "function falsa() { $this->x(); }";
    $rows = (new V())->search('a');
    $v = new V();
    $v->search('b');
    $this->repo->search('c');
    $this->ajudar();
    $this->view('viatura/lista', []);
  }
  private function ajudar(): void { $qualquer->search('d'); }
}
class FilhoController extends BaseController {}
class BaseController { public function base() { return 1; } }
`);
	w('src/View/viatura/lista.php', '<p>ok</p>');
	return dir;
}

test('grafo: rotas, models, views, inferência e herança', async () => {
	const dir = fixture();
	const ctx = loadConfig(path.join(dir, 'faststunt.config.json'));
	const s1 = await buildGraph(ctx);
	assert.equal(s1.erros, 0);
	assert.equal(s1.reanalisados, 4); // rotas, model, controller e a view .php
	const s2 = await buildGraph(ctx);
	assert.equal(s2.reanalisados, 0, 'segunda corrida tem de ser incremental');

	const db = openGraph(ctx.dados);
	try {
		// rota comentada não entra; namespace com barra invertida é lido
		assert.equal(q.onde(db, 'viatura.comentada').length, 0);
		const r = q.onde(db, 'viatura.listar')[0];
		assert.equal(r.meta.caminho, '/viatura');
		assert.equal(r.meta.namespace, 'App\\Controllers');

		// chamadas certas: (new V())->, $v = new V, propriedade tipada; alias "V" resolvido
		const certas = q.quemChama(db, 'Viatura::search', { incertos: false });
		assert.equal(certas.length, 3, JSON.stringify(certas));
		assert.ok(certas.every((c) => c.src === 'ViaturaController::listar'));
		const todas = q.quemChama(db, 'Viatura::search');
		assert.ok(todas.some((c) => c.certeza === 'provável' && c.src === 'ViaturaController::ajudar'));
		// a string com "function falsa" não cria método
		assert.equal(q.onde(db, 'falsa').length, 0);

		const [rota] = q.rota(db, 'viatura.listar');
		assert.equal(rota.handlerExiste, true);
		assert.deepEqual(rota.views, ['viatura/lista']);
		assert.deepEqual(rota.tabelas.sort(), ['viatura', 'viatura_turnos']);
		assert.ok(rota.metodos.some((m) => m.metodo === 'ViaturaController::ajudar'));

		// herança: rota para método do pai não é "partida"; a inexistente é
		const rel = relatorio(db, ctx);
		assert.deepEqual(rel.rotasPartidas.map((x) => x.handler), ['ViaturaController::naoExiste']);
		assert.equal(rel.viewsFalta.length, 0);

		const imp = q.impacto(db, 'tabela:viatura');
		assert.ok(imp.rotas.some((x) => x.rota === 'viatura.listar'));
	} finally {
		db.close();
	}

	// remoção de ficheiro sai do grafo
	fs.rmSync(path.join(dir, 'src/Models/Viatura.php'));
	const s3 = await buildGraph(ctx);
	assert.equal(s3.removidos, 1);
	fs.rmSync(dir, { recursive: true, force: true });
});
