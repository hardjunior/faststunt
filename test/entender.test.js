import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { complexidade, atribuirDominios, montarEstrutura, tipoEntender, slug } from '../src/entender/estrutura.js';
import { limparResposta, ptPt, lerClasse, textoBase, frases, pedidoClasse, limparDoc, lerRespostaJson, limparMarkdown } from '../src/entender/textos.js';
import { gerarExplicacoes, lerTextos, dadosEntender, vizinhos } from '../src/entender/entender.js';
import { pontuar, duracao } from '../src/ui/entender.js';
import { validateConfig, DEFAULTS, deepMerge } from '../src/config.js';

// um projeto pequeno: 2 áreas (viatura, viaverde), uma ponte (Log) e uma tabela
const MAPA = {
	atualizado: 't1',
	nos: [
		{ id: 'rotas:/viatura', n: 'rotas /viatura', t: 'rota', q: 9, p: 'rotas' },
		{ id: 'rotas:/viaverde', n: 'rotas /viaverde', t: 'rota', q: 3, p: 'rotas' },
		{ id: 'viaturacontroller', n: 'ViaturaController', t: 'controller', f: 'src/Controllers/ViaturaController.php', l: 5, p: 'app/Controllers' },
		{ id: 'passagemcontroller', n: 'PassagemController', t: 'controller', f: 'src/Controllers/PassagemController.php', l: 5, p: 'app/Controllers' },
		{ id: 'viatura', n: 'Viatura', t: 'model', f: 'src/Models/Viatura.php', l: 3, p: 'app/Models' },
		{ id: 'tabela:viatura', n: 'viatura', t: 'tabela', p: 'tabelas' },
		{ id: 'regras', n: 'Regras', t: 'service', f: 'src/Services/Regras.php', l: 3, p: 'app/Services' },
		{ id: 'database', n: 'Database', t: 'migracao', f: 'src/Database/Database.php', l: 3, p: 'app/Database' },
		{ id: 'm1', n: 'M2026Viatura', t: 'migracao', f: 'src/Database/Migrations/M2026Viatura.php', l: 3, p: 'Database/Migrations' },
		{ id: 'viatura/lista', n: 'viatura/lista', t: 'view', p: 'views' },
	],
	ligacoes: [
		{ s: 'rotas:/viatura', t: 'viaturacontroller', k: 'rota', w: 9 },
		{ s: 'rotas:/viaverde', t: 'passagemcontroller', k: 'rota', w: 3 },
		{ s: 'viaturacontroller', t: 'viatura', k: 'calls', w: 4 },
		{ s: 'viaturacontroller', t: 'viatura/lista', k: 'view', w: 1 },
		{ s: 'viatura', t: 'tabela:viatura', k: 'tabela', w: 1 },
		{ s: 'viaturacontroller', t: 'regras', k: 'calls', w: 2 },
		{ s: 'passagemcontroller', t: 'viatura', k: 'calls', w: 1 },
	],
};

test('complexidade: simples, moderada, complexa', () => {
	assert.equal(complexidade({ linhas: 80, metodos: 3, ligacoes: 2 }), 'simples');
	assert.equal(complexidade({ linhas: 300, metodos: 10, ligacoes: 5 }), 'moderada');
	assert.equal(complexidade({ linhas: 1200, metodos: 31, ligacoes: 23 }), 'complexa');
	assert.equal(slug('Oficina e manutenção'), 'oficina-e-manutencao');
});

test('áreas: regras do config primeiro, depois rotas e vizinhos', () => {
	const regras = [{ nome: 'Via Verde', padrao: 'viaverde|passagem' }, { nome: 'Frota', padrao: 'viatura' }];
	const d = atribuirDominios(MAPA, { regras });
	assert.equal(d.get('passagemcontroller'), 'Via Verde');
	assert.equal(d.get('viaturacontroller'), 'Frota');
	assert.equal(d.get('tabela:viatura'), 'Frota');
	assert.equal(d.get('regras'), 'Frota', 'herda do controller que a chama');
	assert.equal(d.has('m1'), false, 'migrações ficam fora das áreas');
	// sem regras: só os grupos de rotas grandes viram áreas
	const s = atribuirDominios(MAPA, { minRotas: 8 });
	assert.equal(s.get('viaturacontroller'), 'Viatura');
	assert.equal(s.get('passagemcontroller'), 'Viatura', 'o grupo pequeno herda pela ligação ao model');
});

test('estrutura: camadas, Database fora das migrações, tour', () => {
	assert.equal(tipoEntender(MAPA.nos.find((n) => n.id === 'database')), 'classe');
	assert.equal(tipoEntender(MAPA.nos.find((n) => n.id === 'm1')), 'migracao');
	const e = montarEstrutura(MAPA, new Map([['viaturacontroller', { linhas: 900, metodos: 30 }]]), { regras: [{ nome: 'Frota', padrao: 'viatura' }] });
	const cam = Object.fromEntries(e.camadas.map((c) => [c.chave, c.total]));
	assert.deepEqual(cam, { rotas: 2, controllers: 2, views: 1, servicos: 1, suporte: 1, models: 1, tabelas: 1, migracoes: 1 });
	assert.equal(e.nos.find((n) => n.id === 'viaturacontroller').complexidade, 'complexa');
	assert.ok(e.ligacoesCamadas.some((l) => l.s === 'camada:controllers' && l.t === 'camada:models' && l.w === 5));
	const frota = e.dominios.find((d) => d.nome === 'Frota');
	assert.deepEqual(frota.tabelas, ['viatura']);
	assert.equal(frota.principais[0], 'viaturacontroller');
	assert.deepEqual(e.tour.map((p) => p.id).slice(0, 2), ['passo:visao', 'passo:pedido']);
	assert.ok(e.tour.some((p) => p.dominio === frota.id));
	assert.equal(e.tour.at(-1).id, 'passo:dados');
});

test('textos: português de Portugal, limites e etiquetas', () => {
	assert.equal(ptPt('Ela faz o gerenciamento dos usuários e do arquivo.'), 'A classe faz o gestão dos utilizadores e do ficheiro.');
	assert.equal(ptPt('A equipe usa a Tela de cadastro'), 'A equipa usa a Ecrã de registo');
	assert.equal(ptPt('Vai ajudar você a entender. Por fim, você vai encontrar a tabela.'), 'Vai ajudar a entender. Por fim, vai encontrar a tabela.');
	assert.equal(limparMarkdown('Aqui está um tour para ajudar. Começa pela rota.'), 'Começa pela rota.');
	const r = limparResposta({ resumo: 'Um. Dois. Três. Quatro.', etiquetas: ['PHP', 'Via Verde', 'via verde', 'controller', 'x'.repeat(40), 'portagens', '3', '3 a 5 palavras-chave', 'ab', 'balizas', 'chaves', 'grupos', 'alertas'], conceito: '`herança` simples' });
	assert.equal(r.resumo, 'Um. Dois. Três.');
	assert.deepEqual(r.etiquetas, ['via verde', 'portagens', 'balizas', 'chaves', 'grupos']);
	assert.equal(r.conceito, 'herança simples');
	assert.equal(frases('a b c d e f', 1, 6), 'a b…');
	assert.equal(limparDoc('/**\n * Regras do km.\n * @tabela kmdiario\n */'), 'Regras do km.');
});

test('resposta do modelo: JSON cortado aproveita as frases completas; markdown limpo', () => {
	assert.deepEqual(lerRespostaJson('{"texto": "Começa pela lista de viaturas. Depois abre o km diário. E então vai par'), { texto: 'Começa pela lista de viaturas. Depois abre o km diário.' });
	assert.deepEqual(lerRespostaJson('lixo {"resumo": "ok"} lixo'), { resumo: 'ok' });
	assert.throws(() => lerRespostaJson('nada aqui'), /JSON/);
	assert.equal(limparMarkdown('Aqui está um resumo do passo:\n\n1. **Frota**: abre a lista.\n2. Depois o km.'), 'Frota: abre a lista. Depois o km.');
});

test('lerClasse: docblock da classe e métodos; docblock que só repete o nome é ignorado', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-en-'));
	const f = path.join(dir, 'A.php');
	fs.writeFileSync(f, "<?php\n/**\n * Regras do km diário.\n * @ambito general\n */\nfinal class KmRegras\n{\n    /** Diz se a leitura é plausível. */\n    public function plausivel(int $km): bool { return $km < 1500; }\n    private function aux() {}\n}\n");
	const i = lerClasse(f, 'KmRegras');
	assert.equal(i.doc, 'Regras do km diário.');
	assert.deepEqual(i.metodos.map((m) => [m.nome, m.vis, m.doc]), [['plausivel', 'public', 'Diz se a leitura é plausível.'], ['aux', 'private', '']]);
	fs.writeFileSync(f, '<?php\n/** KmdiarioController */\nclass KmdiarioController {}\n');
	assert.equal(lerClasse(f, 'KmdiarioController').doc, '');
	fs.rmSync(dir, { recursive: true, force: true });
});

test('texto sem IA: tabela, ecrã, rotas e classe', () => {
	const v = vizinhos(MAPA);
	const no = (id) => ({ ...MAPA.nos.find((n) => n.id === id), nome: MAPA.nos.find((n) => n.id === id).n, tipo: MAPA.nos.find((n) => n.id === id).t, rotas: MAPA.nos.find((n) => n.id === id).q });
	assert.equal(textoBase(no('tabela:viatura'), v.get('tabela:viatura')), 'Tabela da base de dados viatura. É lida e gravada através de Viatura.');
	assert.match(textoBase(no('viatura/lista'), v.get('viatura/lista')), /mostrado por ViaturaController/);
	assert.match(textoBase(no('rotas:/viatura'), v.get('rotas:/viatura')), /^9 endereço\(s\).*ViaturaController/);
	assert.match(textoBase(no('regras'), v.get('regras'), { doc: 'Regras de frota.', metodos: [{ nome: 'x', vis: 'public' }] }), /^Regras de frota\. Tem 1 método\(s\) públicos\. É usado por ViaturaController\.$/);
	const { prompt } = pedidoClasse({ nome: 'Regras', tipo: 'service', pasta: 'app/Services', dominio: 'Frota' }, { doc: 'Regras de frota.', metodos: [] }, v.get('regras'));
	assert.match(prompt, /português de Portugal/);
	assert.match(prompt, /Usada por: ViaturaController \(controller\)/);
});

test('gerarExplicacoes: escreve, guarda e só refaz o que mudou', async () => {
	const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-en-'));
	for (const n of MAPA.nos.filter((x) => x.f)) {
		fs.mkdirSync(path.dirname(path.join(raiz, n.f)), { recursive: true });
		fs.writeFileSync(path.join(raiz, n.f), `<?php\n/** Classe ${n.n} do teste. */\nclass ${n.n} { public function a() {} }\n`);
	}
	const cfg = deepMerge(DEFAULTS, { projeto: 'teste', entender: { dominios: [{ nome: 'Frota', padrao: 'viatura' }] } });
	const ctx = { raiz, cfg, dados: path.join(raiz, 'dados'), abs: (p) => path.resolve(raiz, p) };
	const db = { prepare: () => ({ all: () => [] }) };
	const abrir = async () => ({ db, mapa: MAPA, fechar: () => {} });
	const pedidos = [];
	const perguntar = async (_u, _m, prompt) => {
		pedidos.push(prompt);
		if (prompt.includes('Passo do tour')) return { texto: 'Começa por aqui. Depois segue.' };
		return { resumo: 'Ela faz o gerenciamento da frota.', etiquetas: ['frota'] };
	};
	const r1 = await gerarExplicacoes(ctx, abrir, { perguntar });
	assert.equal(r1.classes, 5, 'controllers, model, serviço e Database');
	const t = lerTextos(ctx);
	assert.equal(t.progresso.estado, 'ok');
	assert.equal(t.nos.viatura.resumo, 'A classe faz o gestão da frota.');
	assert.ok(t.dominios.Frota.resumo);
	assert.ok(t.projeto.resumo);
	assert.ok(Object.keys(t.tour).length >= 3);
	const n1 = pedidos.length;
	await gerarExplicacoes(ctx, abrir, { perguntar });
	assert.equal(pedidos.length, n1, 'nada mudou: nenhum pedido novo');
	fs.writeFileSync(path.join(raiz, 'src/Services/Regras.php'), '<?php\n/** Regras novas da frota. */\nclass Regras { public function b() {} }\n');
	const r3 = await gerarExplicacoes(ctx, abrir, { perguntar });
	assert.equal(r3.classes, 0, 'a cache das classes é por grafo; o grafo não mudou');
	// a página: textos da IA quando existem, do grafo quando não
	const d = dadosEntender(db, ctx, MAPA);
	assert.equal(d.nos.find((n) => n.id === 'viatura').fonte, 'ia');
	assert.equal(d.nos.find((n) => n.id === 'tabela:viatura').serve, 'A classe faz o gestão da frota.');
	assert.equal(d.nos.find((n) => n.id === 'm1').resumo, undefined, 'migrações vão sem texto');
	assert.equal(d.contagem.comIa, 5);
	fs.rmSync(raiz, { recursive: true, force: true });
});

test('gerarExplicacoes: Ollama em baixo pára com uma mensagem clara', async () => {
	const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-en-'));
	const ctx = { raiz, cfg: deepMerge(DEFAULTS, {}), dados: path.join(raiz, 'dados'), abs: (p) => path.resolve(raiz, p) };
	const mapa = { atualizado: 'x', nos: [1, 2, 3, 4].map((i) => ({ id: 'c' + i, n: 'C' + i, t: 'service', f: `C${i}.php`, p: 's' })), ligacoes: [] };
	const perguntar = async () => {
		throw new Error('não consegui falar com o Ollama em http://localhost:11434 (fetch failed)');
	};
	await assert.rejects(gerarExplicacoes(ctx, async () => ({ db: { prepare: () => ({ all: () => [] }) }, mapa, fechar: () => {} }), { perguntar }), /Ollama/);
	assert.equal(lerTextos(ctx).progresso.estado, 'erro');
	fs.rmSync(raiz, { recursive: true, force: true });
});

test('página: procura e duração', () => {
	const n = { nome: 'KmDiarioRegras', resumo: 'Regras do km diário.', etiquetas: ['matrícula'] };
	assert.equal(pontuar(n, 'kmdiarioregras'), 100);
	assert.equal(pontuar(n, 'km'), 80);
	assert.equal(pontuar(n, 'matr'), 40);
	assert.equal(pontuar(n, 'diário'), 20);
	assert.equal(pontuar(n, 'kdr'), 10);
	assert.equal(pontuar(n, 'zzz'), 0);
	assert.equal(duracao(30), 'menos de 1 min');
	assert.equal(duracao(45 * 60), '~45 min');
	assert.equal(duracao(130 * 60), '~2 h 10 min');
});

test('config: entender validado', () => {
	assert.deepEqual(validateConfig({ entender: { modelo: 'qwen2.5-coder:1.5b', dominios: [{ nome: 'Frota', padrao: 'viatura' }] } }), []);
	assert.ok(validateConfig({ entender: { dominios: [{ nome: 'X', padrao: '(' }] } }).some((e) => /regular/.test(e)));
	assert.ok(validateConfig({ entender: { ollama: 'ftp://x' } }).length);
	assert.ok(validateConfig({ entender: { dominios: [{ padrao: 'x' }] } }).length);
});

test('português: «Você» no início da frase sai sem rebentar e a frase fica com maiúscula', () => {
	assert.equal(ptPt('Você pode ver o mapa. Aqui você abre a lista.'), 'Pode ver o mapa. Aqui abre a lista.');
	assert.equal(ptPt('Você '), 'Você ');
});
