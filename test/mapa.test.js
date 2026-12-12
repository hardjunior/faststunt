import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { buildGraph } from '../src/graph/build.js';
import { openGraph } from '../src/graph/store.js';
import { dadosMapa, detalheNo, impactoNo } from '../src/graph/mapa.js';

test('mapa: nós por tipo, ligações agregadas, detalhe e impacto', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faststunt-mapa-'));
	const w = (rel, txt) => {
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.writeFileSync(path.join(dir, rel), txt);
	};
	w('faststunt.config.json', JSON.stringify({ projeto: 't', dados: 'dados', codigo: { pastas: ['src'] }, adaptador: { nome: 'php-mvc', views: 'src/View' } }));
	w('src/Routes/web.php', `<?php
$route->namespace("App\\Controllers");
$route->group("viatura");
$route->get("/", "ViaturaController:listar", "viatura.listar");
`);
	w('src/Models/Viatura.php', `<?php
namespace App\\Models;
use HardJunior\\Datalayer\\DataLayer;
class Viatura extends DataLayer {
  public function __construct() { parent::__construct("viatura", [], "codigo", false); }
  public function search(string $t): array { return []; }
}
`);
	w('src/Controllers/ViaturaController.php', `<?php
namespace App\\Controllers;
use App\\Models\\Viatura;
class ViaturaController extends Controller {
  public function listar(): void {
    (new Viatura())->search('a');
    (new Viatura())->search('b');
    $this->view('viatura/lista', []);
    $this->view('viatura/sumiu', []);
  }
}
`);
	w('src/View/viatura/lista.php', '<p>ok</p>');
	const ctx = loadConfig(path.join(dir, 'faststunt.config.json'));
	await buildGraph(ctx);
	const db = openGraph(ctx.dados);
	try {
		const m = dadosMapa(db, ctx);
		const no = (id) => m.nos.find((n) => n.id === id);
		assert.equal(no('viaturacontroller')?.t, 'controller');
		assert.equal(no('viatura')?.t, 'model');
		assert.equal(no('tabela:viatura')?.t, 'tabela');
		assert.equal(no('rotas:/viatura')?.t, 'rota');
		assert.deepEqual(no('view:viatura/sumiu')?.a, ['view em falta']);
		assert.equal(no('view:viatura/lista')?.a, undefined);

		// duas chamadas ao mesmo model = uma ligação com peso 2
		const lig = m.ligacoes.filter((l) => l.s === 'viaturacontroller' && l.t === 'viatura');
		assert.equal(lig.length, 1);
		assert.ok(lig[0].w >= 2, JSON.stringify(lig));
		// nenhum id interno da BD vai para a UI: só nomes
		assert.ok(m.nos.every((n) => typeof n.id === 'string' && !/^\d+$/.test(n.id)));

		const d = detalheNo(db, ctx, 'viaturacontroller');
		assert.ok(d.usa.some((x) => x.id === 'viatura'));
		assert.ok(d.metodos.some((x) => x.nome === 'listar'));
		assert.ok(d.rotas.some((x) => x.nome === 'viatura.listar'));
		assert.equal(detalheNo(db, ctx, 'nao-existe'), null);

		const imp = impactoNo(db, ctx, 'tabela:viatura');
		assert.equal(imp.nos['tabela:viatura'], 0);
		assert.ok(imp.nos.viatura !== undefined && imp.nos.viaturacontroller !== undefined, JSON.stringify(imp));
		assert.ok(imp.rotas.includes('viatura.listar'));
	} finally {
		db.close();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
