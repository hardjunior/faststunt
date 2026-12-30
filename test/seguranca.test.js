import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seguirPedido } from '../src/seguranca/fluxo.js';
import { EM_ORDEM, RISCO_RAIAS, RISCOS, TIPOS, pontosDefesas, pontosPublica, pontosRotas, pontosSegredos, pontosTexto, pontosUpload, recusados, resumoRiscos, verificar } from '../src/seguranca/verificar.js';
import { contar, codigoSeguranca, cruzar, passagemPontos, textoSeguranca } from '../src/pontos/pontos.js';
import { filtrar } from '../src/ui/pontos.js';
import { veredicto } from '../src/ui/seguranca.js';
import { projetos, registar } from '../src/projetos.js';
import { loadConfig, validateConfig } from '../src/config.js';

/** Tipos encontrados num método que recebe o pedido em $dados. */
const ver = (corpo, { fora = '', op = {} } = {}) => seguirPedido([{ ficheiro: 'C.php', texto: `<?php\nclass C {\n public function m(array $dados) {\n${corpo}\n }\n${fora}\n}` }], { entradas: new Set(['c::m']), ...op }).map((x) => x.tipo);

test('segurança: encontra o pedido dentro do SQL, de comandos, de ficheiros e da página', () => {
	const maus = {
		sql: ['$db->query("SELECT * FROM t WHERE n = \'{$_GET[\'n\']}\'");', '$x = trim($dados["a"]); $db->query("SELECT 1 WHERE a = \'" . $x . "\'");', '$o = (object) filter_var_array($dados, FILTER_DEFAULT); $t = "c_" . $o->tipo; (new M())->find("{$t} = :v", "v=1");', '$s = implode("\',\'", $_POST["nums"]); $db->prepare("DELETE FROM t WHERE n IN (\'$s\')");', 'mysqli_query($c, "SELECT " . $_REQUEST["c"]);', 'foreach ($_POST as $campo => $v) { $db->query("UPDATE t SET $campo = 1"); }', '$sql = <<<SQL\nSELECT * FROM t WHERE x = {$dados[\'x\']}\nSQL;\n$db->query($sql);', 'if (($n = $_GET["n"]) !== "") { $db->query("SELECT 1 WHERE n=$n"); }'],
		comando: ['exec("convert " . $_GET["f"]);', '$r = `ls {$_GET["d"]}`;'],
		codigo: ['unserialize($_COOKIE["c"]);', 'eval($dados["x"]);'],
		ficheiro: ['readfile("/dados/" . $dados["f"]);', 'include $_GET["p"] . ".php";'],
		ssrf: ['$c = curl_init($_GET["url"]);'],
		redirect: ['header("Location: " . $_GET["volta"]);'],
		xss: ['echo "<b>" . $_GET["n"] . "</b>";', 'echo "Olá {$dados["nome"]}";'],
	};
	for (const [tipo, xs] of Object.entries(maus)) for (const x of xs) assert.ok(ver(x).includes(tipo), `${tipo}: ${x}`);
});

test('segurança: não acusa o que foi limpo ou validado', () => {
	const bons = [
		'$db->query("SELECT 1 WHERE id = " . (int) $_GET["id"]);',
		'$id = intval($_GET["id"]); $db->query("SELECT 1 WHERE id = $id");',
		'$c = $_GET["c"]; if (!in_array($c, ["a", "b"], true)) { return; } $db->query("SELECT $c FROM t");',
		'$i = array_map("intval", $_POST["ids"]); $db->query("SELECT 1 WHERE id IN (" . implode(",", $i) . ")");',
		'$p = []; foreach (explode(",", $_GET["z"]) as $i => $z) { $p[] = ":z{$i}"; $v["z$i"] = $z; } $db->query("SELECT 1 WHERE z IN (" . implode(",", $p) . ")", $v);',
		'$c = $_GET["c"]; if (!preg_match("/^[a-z]+$/", $c)) return; $db->query("SELECT $c");',
		'$t = self::TABELAS[$dados["t"]] ?? null; $db->query("SELECT * FROM $t");',
		'$db->prepare("SELECT 1 WHERE n = :n")->execute(["n" => $_GET["n"]]);',
		'$x = $_GET["a"] === "1" ? "ASC" : "DESC"; $db->query("SELECT 1 ORDER BY a $x");',
		'// $db->query($_GET["x"]);',
		'echo htmlspecialchars($_GET["n"]);',
		'echo json_encode($_GET);',
		'header("Content-Type: text/csv"); echo $_GET["n"];',
		'readfile("/d/" . basename($_GET["f"]));',
		'if (preg_match("#\\.\\.|/#", $dados["f"])) return; readfile("/d/" . $dados["f"]);',
		'move_uploaded_file($_FILES["a"]["tmp_name"], "/d/x"); file_get_contents($_FILES["a"]["tmp_name"]);',
		'curl_init("https://api.exemplo.pt/x?n=" . $_GET["n"]);',
		'header("Location: /ficha?x=1");',
		'header("Location: " . $_SERVER["REQUEST_URI"]);',
	];
	for (const x of bons) assert.deepEqual(ver(x), [], x);
	assert.deepEqual(ver('$db->query("SELECT " . $this->soNumero($_GET["n"]));', { fora: 'function soNumero($x) { return $x; }', op: { limpa: ['soNumero'] } }), [], 'função declarada como limpa');
});

test('segurança: segue o valor de um método para outro, com o tipo dos parâmetros', () => {
	const f = (assin) => [
		{ ficheiro: 'C.php', texto: '<?php class C { function m($dados) { $o = new M(); return $o->lista($dados["n"]); } }' },
		{ ficheiro: 'M.php', texto: `<?php class M { function lista(${assin}) { return $this->query("SELECT 1 WHERE n = $n"); } }` },
	];
	const [a] = seguirPedido(f('string $n'), { entradas: new Set(['c::m']) });
	assert.deepEqual([a.tipo, a.metodo, a.em], ['sql', 'C::m', 'M::lista']);
	assert.deepEqual(seguirPedido(f('int $n'), { entradas: new Set(['c::m']) }), [], 'um int não leva SQL');
	assert.deepEqual(seguirPedido(f('string $n'), {}), [], 'sem rota, $dados não é o pedido');
});

test('segurança: senhas no código, sem nunca devolver o valor', () => {
	const valor = 'Zx9' + 'kQ72mLp4';
	const chave = 'ghp_' + 'a1B2'.repeat(10);
	const xs = pontosSegredos('src/a.php', `$cfg = ['db_password' => '${valor}'];\n$t = '${chave}';\ndefine('API_KEY', '${valor}');\n`);
	assert.deepEqual(xs.map((x) => x.linha), [1, 2, 3]);
	assert.ok(!JSON.stringify(xs).includes(valor) && !JSON.stringify(xs).includes(chave));
	for (const bom of ["$senha = $_POST['senha'];", "'password' => 'Palavra-passe'", "'password' => env('DB_PASSWORD')", "$password = 'changeme123';", "'min_password' => 'required|min:8'", "str_starts_with(SECRET_KEY, '1x0000000000')"]) assert.deepEqual(pontosSegredos('src/a.php', bom), [], bom);
	assert.deepEqual(pontosSegredos('tests/a.php', `$password = '${valor}';`), [], 'os testes ficam de fora');
});

test('segurança: sinais no texto e envio de ficheiros', () => {
	const t = (x) => pontosTexto('a.php', `<?php\n${x}`).map((p) => p.tipo);
	assert.deepEqual(t('curl_setopt($c, CURLOPT_SSL_VERIFYPEER, false);'), ['tls']);
	assert.deepEqual(t("ini_set('display_errors', '1');"), ['debug']);
	assert.deepEqual(t('$h = md5($senha);'), ['hash']);
	assert.deepEqual(t('$h = md5($ficheiro);'), []);
	assert.deepEqual(t('$token = uniqid();'), ['aleatorio']);
	assert.deepEqual(t("header('Access-Control-Allow-Origin: *');"), ['cors']);
	assert.deepEqual(t("setcookie('a', $v, time() + 60, '/');"), ['cookie']);
	assert.deepEqual(t("setcookie('a', $v, ['httponly' => true, 'secure' => true]);"), []);
	assert.deepEqual(t("setcookie('a', '', time() - 60, '/');"), [], 'apagar um cookie não conta');
	assert.deepEqual(t("// ini_set('display_errors', '1');"), []);
	const m = [{ classe: 'U', nome: 'x', ficheiro: 'u.php', linha: 2, fim: 4 }];
	assert.equal(pontosUpload('u.php', '<?php\nfunction x() {\n move_uploaded_file($a, $b);\n}', m)[0].linha, 3);
	assert.deepEqual(pontosUpload('u.php', '<?php\nfunction x() {\n if (in_array($ext, $ok)) move_uploaded_file($a, $b);\n}', m), []);
});

test('segurança: pasta pública, servidor e robôs', () => {
	const fs1 = ['index.php', 'copia.sql', 'info.php', 'login.php', '.env', 'a/fotos.zip', 'app.js'];
	const tipos = (o) => pontosPublica('public', fs1, o).map((p) => `${p.tipo}:${p.titulo}`);
	assert.deepEqual(tipos({ temSessao: (f) => f.endsWith('login.php') }), ['exposto:copia.sql', 'php-solto:info.php', 'exposto:.env', 'exposto:a/fotos.zip'].sort((a, b) => fs1.indexOf(a.split(':')[1]) - fs1.indexOf(b.split(':')[1])));
	const ht = '<FilesMatch "\\.(sql|env|zip)$">\n Require all denied\n</FilesMatch>\nOptions -Indexes';
	assert.deepEqual(tipos({ htaccess: ht, temSessao: () => true }), []);
	assert.ok(tipos({ htaccess: 'RewriteEngine On' }).includes('listagem:public/.htaccess'));
	assert.equal(recusados('RewriteRule \\.pem$ - [F,L]').length, 1);
	const d = (texto, robots) => pontosDefesas({ tem: (re) => re.test(texto), robots, publica: 'public', limite: ['rateLimit'] }).map((p) => p.tipo);
	assert.deepEqual([...new Set(d('', null))], ['cabecalho', 'limite', 'robots', 'noindex']);
	assert.deepEqual(d('Content-Security-Policy X-Frame-Options X-Content-Type-Options Strict-Transport-Security Referrer-Policy X-Robots-Tag $this->rateLimit()', 'User-agent: *\nDisallow: /\n'), []);
	assert.deepEqual(d('Content-Security-Policy X-Frame-Options X-Content-Type-Options Strict-Transport-Security Referrer-Policy noindex rateLimit', 'User-agent: *\nDisallow: /admin\n'), ['robots']);
});

test('segurança: endereços sem sessão e procura pelo código cru', () => {
	const g = { op: { semSessao: ['publicas.php'] }, rotas: [], metodos: new Map(), texto: () => 'function x($dados) { (new M())->findById($dados["id"]); }' };
	const r = (id, ficheiro, sessao, extra = {}) => ({ id, ficheiro, antes: [], sessao, ...extra });
	g.rotas = [r('GET /a', 'tenant.php', []), r('GET /b', 'publicas.php', []), r('GET /c', 'tenant.php', ['checkAuth']), r('GET /d', 'tenant.php', ['checkAuth'], { nivel: ['checkNivel'] })];
	g.metodos.set('c::x', { ficheiro: 'C.php', linha: 1, fim: 1 });
	const percurso = (_, x) => ({ passos: [{ inicio: true, titulo: 'C::x', ficheiro: 'C.php', linha: 1 }, { le: true }], sinais: [], protecao: { sessao: x.sessao, nivel: x.nivel || [], csrf: [] } });
	const { pontos, abertos } = pontosRotas(g, percurso);
	assert.deepEqual(pontos.map((p) => `${p.tipo} ${p.titulo}`), ['le-sem-sessao GET /a', 'codigo-cru GET /c']);
	assert.deepEqual(abertos.map((a) => [a.id, a.declarado, a.le]), [['GET /a', false, true], ['GET /b', true, true]]);
});

test('segurança: cada tipo explica-se; resumo, filtro, terminal e passagem', () => {
	for (const [k, v] of Object.entries(TIPOS)) assert.ok(RISCOS[v.risco] && v.grupo, k);
	for (const k of [...Object.keys(TIPOS), ...Object.keys(RISCO_RAIAS)]) assert.ok(EM_ORDEM[k], `falta a frase pela positiva: ${k}`);
	const xs = pontosTexto('a.php', '<?php\n$token = uniqid();');
	for (const c of ['motivo', 'perigo', 'confirmar', 'sugestao', 'risco']) assert.ok(xs[0][c], c);
	const g = cruzar(xs, null, { lidas: ['seguranca'] });
	assert.deepEqual(contar(g).seguranca, { alta: 0, media: 1, baixa: 0 });
	const abertos = xs.map((p) => ({ ...p, estado: 'ver' }));
	const riscos = resumoRiscos(abertos, { exposto: 'sem pasta', 'php-solto': 'sem pasta' });
	assert.equal(riscos[0].id, 'injecao', 'a injeção é o primeiro risco');
	const def = riscos.find((r) => r.id === 'defesas');
	assert.deepEqual([def.estado, def.abertos], ['ver', 1]);
	assert.equal(riscos.find((r) => r.id === 'ficheiros').provas.find((p) => p.tipo === 'exposto').estado, 'nao', 'o que não se viu não se dá por bom');
	assert.equal(filtrar(abertos, { estado: 'abertos', risco: 'todos' }).length, 1);
	assert.equal(filtrar(abertos, { estado: 'abertos', risco: 'injecao' }).length, 0);
	const r = { pontos: abertos, erros: {}, conta: contar(g), seguranca: { riscos } };
	assert.match(textoSeguranca(r).at(-1), /0 a ver primeiro, 1 médios/);
	assert.deepEqual([codigoSeguranca(r), codigoSeguranca({ ...r, erros: { raias: 'x' } })], [1, 2]);
	const md = passagemPontos(abertos);
	for (const t of ['O que pode acontecer:', 'Como confirmar:', 'Sugestão:']) assert.ok(md.includes(t), t);
	assert.equal(veredicto({ seguranca: { alta: 1, media: 0, baixa: 0 } })[0], 'erro');
	assert.equal(veredicto({ seguranca: { alta: 0, media: 0, baixa: 0 } })[0], 'ok');
});

test('segurança: um projeto sem rotas nem git também se verifica, e entra na lista dos projetos', () => {
	const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-seg-'));
	const antes = process.env.FASTSTUNT_CASA;
	const lembrar = process.env.FASTSTUNT_NAO_LEMBRAR;
	try {
		const w = (f, t) => (fs.mkdirSync(path.dirname(path.join(raiz, f)), { recursive: true }), fs.writeFileSync(path.join(raiz, f), t));
		w('faststunt.config.json', JSON.stringify({ projeto: 'loja', codigo: { pastas: ['src'] } }));
		w('public/index.php', '<?php echo "<p>" . $_GET["q"];');
		w('public/copia.sql', 'x');
		w('src/a.php', '<?php mysqli_query($c, "SELECT " . $_GET["c"]);');
		const ctx = loadConfig(path.join(raiz, 'faststunt.config.json'));
		const r = verificar(ctx, null, null);
		const tipos = new Set(r.pontos.map((p) => p.tipo));
		for (const t of ['sql', 'xss', 'exposto', 'cabecalho', 'limite', 'robots']) assert.ok(tipos.has(t), t);
		assert.match(r.falta['le-sem-sessao'], /rotas/);
		assert.equal(verificar(ctx, null, null), r, 'sem mudanças não se lê de novo');
		w('src/a.php', '<?php mysqli_query($c, "SELECT 1 /* corrigido */");');
		assert.ok(!verificar(ctx, null, null).pontos.some((p) => p.tipo === 'sql'));

		process.env.FASTSTUNT_CASA = path.join(raiz, 'casa');
		delete process.env.FASTSTUNT_NAO_LEMBRAR;
		registar(ctx);
		registar(ctx);
		assert.deepEqual(projetos(ctx).map((p) => [p.nome, p.atual, p.porVer]), [['loja', true, true]]);
		fs.rmSync(ctx.file);
		assert.match(projetos()[0].erro, /já não existe/);
	} finally {
		antes === undefined ? delete process.env.FASTSTUNT_CASA : (process.env.FASTSTUNT_CASA = antes);
		if (lembrar !== undefined) process.env.FASTSTUNT_NAO_LEMBRAR = lembrar;
		fs.rmSync(raiz, { recursive: true, force: true });
	}
});

test('segurança: configuração validada', () => {
	assert.deepEqual(validateConfig({ seguranca: { publica: ['public'], limpa: [] } }), []);
	assert.equal(validateConfig({ seguranca: { publica: 'public' } }).length, 1);
});
