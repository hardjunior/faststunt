import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analisar, areasDasTabelas, lerCorpo, lerSelect, partirUnioes, passagemMelhorias } from '../src/diagrama/bd.js';
import { diagramaClasses, membros } from '../src/diagrama/classes.js';
import { dispor, mermaidClasses, mermaidTabelas, svgAutonomo } from '../src/ui/diagramas.js';
import { validateConfig } from '../src/config.js';

const col = (nome, tipo = 'int(11)', mais = {}) => ({ nome, tipo, nulo: false, extra: '', collation: null, ...mais });
const pk = (c = 'codigo') => ({ nome: 'PRIMARY', unico: true, tipo: 'BTREE', parcial: false, colunas: [c] });
const ix = (nome, ...colunas) => ({ nome, unico: false, tipo: 'BTREE', parcial: false, colunas });
const tab = (nome, colunas, indices = [pk()], mais = {}) => ({ nome, motor: 'InnoDB', collation: 'utf8mb4_general_ci', linhas: 10, lixo: false, colunas, indices, chaves: [], ...mais });
const bruto = (tabelas, mais = {}) => ({ geral: 'g', schemas: { a: { tabelas, vistas: [], rotinas: [], triggers: [], ...mais }, g: { tabelas: [tab('viatura', [col('codigo'), col('matricula', 'varchar(10)')], [pk(), { ...pk('matricula'), nome: 'uq' }])], vistas: [], rotinas: [], triggers: [] } } });
const tipos = (d) => d.melhorias.map((m) => m.tipo);

test('vistas: parte os UNION de fora e ignora os de dentro e os que estão em texto', () => {
	assert.deepEqual([partirUnioes('select 1 union all select 2 union all select 3').partes.length, partirUnioes('select 1 union all select 2').tudo], [3, true]);
	assert.equal(partirUnioes('select 1 union select 2').tudo, false);
	assert.equal(partirUnioes("select 'union all' from (select 1 union select 2) x").partes.length, 1);
});

test('vistas: tabelas lidas e junções pelos alias', () => {
	const r = lerSelect('select `f`.`x` AS `x`,`p`.`y` AS `y` from (`a`.`filho` `f` left join `g`.`viatura` `p` on(`f`.`matricula` = `p`.`matricula`)) where `f`.`x` = 1');
	assert.deepEqual(r.fontes.map((f) => `${f.schema}.${f.tabela}`), ['a.filho', 'g.viatura']);
	assert.equal(r.juncoes.length, 1);
	assert.deepEqual(r.juncoes[0].map((x) => `${x.tabela}.${x.coluna}`), ['filho.matricula', 'viatura.matricula']);
});

test('procedimentos e triggers: o que lê, o que grava, o que define', () => {
	const r = lerCorpo("BEGIN INSERT INTO km (a) SELECT a FROM g.origem -- from nada\n ON DUPLICATE KEY UPDATE a = VALUES(a); UPDATE outra SET b = 'from texto'; SET NEW.chave = 1; END", 'a');
	assert.deepEqual(r.escreve, ['a.km', 'a.outra']);
	assert.deepEqual(r.le, ['g.origem']);
	assert.deepEqual(r.define, ['chave']);
});

test('ligações: chave real, vista e nome da coluna, sem repetir', () => {
	const pai = tab('pai', [col('codigo')]);
	const filho = tab('filho', [col('codigo'), col('cod_pai'), col('matricula', 'varchar(10)'), col('codigo_outro')], [pk()], { chaves: [{ nome: 'fk', colunas: ['cod_pai'], schema: 'a', tabela: 'pai', refs: ['codigo'], ao_apagar: 'CASCADE', ao_mudar: 'RESTRICT' }] });
	const outro = tab('outro', [col('codigo')]);
	const d = analisar(bruto([pai, filho, outro], { vistas: [{ nome: 'v', sql: 'select 1 from (`a`.`filho` `f` join `g`.`viatura` `p` on(`p`.`matricula` = `f`.`matricula`))' }] }), 'a', { mestres: { matricula: 'g.viatura' } });
	assert.deepEqual(d.ligacoes.map((l) => [l.origem, l.t, l.cols[0]]), [['fk', 'a.pai', 'cod_pai'], ['vista', 'g.viatura', 'matricula'], ['nome', 'a.outro', 'codigo_outro']]);
	assert.equal(d.tabelas.find((t) => t.id === 'g.viatura').fora, true);
	assert.ok(!d.melhorias.some((m) => m.tipo === 'sem-fk' && m.sugestao.includes('ALTER')), 'nunca sugere criar a chave sem medir');
	assert.throws(() => analisar(bruto([]), 'x'), /schema desconhecido/);
});

test('melhorias: sem chave, tipos diferentes, índices, motor; tabelas a apagar ficam de fora', () => {
	const d = analisar(bruto([
		tab('sempk', [col('codigo')], []),
		tab('velha', [col('codigo')], [], { lixo: true, motor: 'MyISAM' }),
		tab('isam', [col('codigo'), col('a'), col('b')], [pk(), ix('i1', 'a'), ix('i2', 'a', 'b')], { motor: 'MyISAM' }),
		tab('texto', [col('codigo'), col('cod_isam', 'varchar(8)')]),
	]), 'a');
	assert.deepEqual(tipos(d), ['sem-pk', 'motor', 'tipo', 'indice-repetido', 'sem-indice']);
	assert.equal(d.melhorias[2].grav, 'media', 'um palpite pelo nome nunca é importante');
	assert.match(d.melhorias[2].motivo, /palpite/);
	assert.match(d.melhorias[0].sql, /^-- só leitura/);
	assert.match(d.melhorias[0].motivo, /AUTO_INCREMENT/);
	assert.ok(!d.melhorias.some((m) => m.alvo === 'a.velha'));
	const md = passagemMelhorias(d, { ids: [d.melhorias[0].id], regras: ['uma regra'], gerado: '2026-12-30T10:00:00Z' });
	assert.match(md, /sempk não tem chave primária/);
	assert.match(md, /- uma regra/);
	assert.doesNotMatch(md, /MyISAM/);
});

test('triggers: repetidos e no lugar de uma chave única', () => {
	const g = (nome, ordem, sql) => ({ nome, tabela: 't', quando: 'BEFORE', evento: 'INSERT', ordem, sql });
	const d = analisar(bruto([tab('t', [col('codigo')])], { triggers: [g('um', 1, 'SET NEW.x = 1'), g('dois', 2, 'BEGIN SET NEW.x = 1; SET NEW.y = 2; END'), g('val', 3, "BEGIN IF EXISTS (SELECT 1 FROM t WHERE galera = NEW.galera) THEN SIGNAL SQLSTATE '45000'; END IF; END")] }), 'a');
	assert.deepEqual(tipos(d).sort(), ['trigger-repetido', 'trigger-unico']);
	assert.match(d.melhorias.find((m) => m.tipo === 'trigger-repetido').titulo, /um é refeito por dois/);
});

test('áreas das tabelas: grafo primeiro, depois as regras, «Outros» no fim', () => {
	const ts = [{ nome: 'km' }, { nome: 'zz' }, { nome: 'yy' }, { nome: 'farda_x' }];
	const a = areasDasTabelas(ts, { nos: [{ tipo: 'tabela', nome: 'km', dominio: 'Frota' }] }, [{ nome: 'RH', padrao: '^farda' }]);
	assert.deepEqual(ts.map((t) => t.area), ['Frota', 'Outros', 'Outros', 'RH']);
	assert.equal(a.at(-1).nome, 'Outros');
});

test('classes: atributos, métodos, visibilidade; ignora comentários', () => {
	const m = membros(`<?php
// class Falsa { public $nao; }
final class A extends B {
	private static ?string $x = '{';
	public function __construct(private readonly Db $db, $solto) {}
	protected static function f(array $a, $b = []) { $local = 1; }
	function g() { return new class { public $dentro; }; }
}
class C { public $outra; }`, 'A');
	assert.deepEqual(m.atributos.map((a) => a.sinal + a.nome).sort(), ['-db', '-x']);
	assert.deepEqual(m.metodos.map((x) => `${x.sinal}${x.nome}(${x.params})`), ['+__construct(db,solto)', '#f(a,b)', '+g()']);
	assert.equal(m.metodos[1].estatico, true);
	assert.equal(membros('<?php class A {}', 'Z'), null);
});

test('classes: herança vale mais do que uso, e a mãe fora do desenho fica escrita na caixa', () => {
	const no = (id, dominio = 'X') => ({ id, nome: id.toUpperCase(), tipo: 'service', dominio, ligacoes: 1, ficheiro: id, linha: 1 });
	const est = { nos: [no('a'), no('b'), no('c', 'Y')] };
	const mapa = { ligacoes: [{ s: 'a', t: 'b', k: 'calls', w: 3 }, { s: 'b', t: 'c', k: 'new', w: 1 }, { s: 'a', t: 'tabela:km', k: 'tabela', w: 1 }] };
	const pais = new Map([['a', { pai: 'App\\B', interfaces: [] }], ['b', { pai: 'Base', interfaces: [] }]]);
	const d = diagramaClasses(est, mapa, pais, { area: 'X' });
	assert.deepEqual(d.ligacoes.map((l) => [l.s, l.t, l.tipo]), [['a', 'b', 'herda']]);
	assert.deepEqual([d.classes[1].base, d.classes[0].tabelas], [['Base'], ['km']]);
	assert.deepEqual(diagramaClasses(est, mapa, pais, { classe: 'c' }).classes.map((c) => c.id), ['c', 'b']);
});

test('disposição: nenhuma caixa em cima de outra, mesmo com ciclos', () => {
	const caixas = Array.from({ length: 60 }, (_, i) => ({ id: 'n' + i, w: 120 + (i % 5) * 30, h: 40 + (i % 7) * 25 }));
	const fios = Array.from({ length: 45 }, (_, i) => ({ s: 'n' + i, t: 'n' + ((i * 7) % 20) })).concat([{ s: 'n1', t: 'n2' }, { s: 'n2', t: 'n1' }, { s: 'n3', t: 'n3' }, { s: 'n0', t: 'fora' }]);
	const { pos, w, h } = dispor(caixas, fios);
	assert.equal(pos.size, 60);
	for (const a of caixas) {
		const p = pos.get(a.id);
		assert.ok(p.x >= 0 && p.y >= 0 && p.x + a.w <= w && p.y + a.h <= h, a.id + ' dentro da folha');
		for (const b of caixas) {
			if (a === b) continue;
			const q = pos.get(b.id);
			assert.ok(p.x + a.w <= q.x || q.x + b.w <= p.x || p.y + a.h <= q.y || q.y + b.h <= p.y, `${a.id} sobre ${b.id}`);
		}
	}
});

test('exportação: Mermaid e SVG autónomo', () => {
	const t = (id, nome) => ({ id, nome, colunas: [{ nome: 'codigo', tipo: 'int(11)', pk: true }] });
	const m = mermaidTabelas([t('a.p', 'p'), t('a.f', 'f')], [{ s: 'a.f', t: 'a.p', origem: 'nome', card: 'N:1', cols: ['cod_p'] }]);
	assert.match(m, /^erDiagram/);
	assert.match(m, /p \|\|\.\.o\{ f : "cod_p"/);
	assert.match(m, /int codigo PK/);
	const c = mermaidClasses([{ id: 'a', nome: 'A', tipo: 'model', atributos: [], metodos: [{ sinal: '+', nome: 'x', params: ['y'] }] }, { id: 'b', nome: 'B', tipo: 'model', atributos: [], metodos: [] }], [{ s: 'a', t: 'b', tipo: 'herda' }]);
	assert.match(c, /\+x\(y\)/);
	assert.match(c, /A --\|> B : herda/);
	const s = svgAutonomo('<svg><style>.a{fill:var(--texto)}</style></svg>', (v) => (v === '--texto' ? '#111' : '#fff'));
	assert.ok(s.includes('fill:#111') && s.includes('fill="#fff"') && !s.includes('var('));
});

test('configuração: valida a secção diagrama', () => {
	const erros = (d) => JSON.stringify(validateConfig({ projeto: 'x', raiz: '.', diagrama: d }));
	assert.match(erros({ comando: 'docker' }), /diagrama\.comando/);
	assert.match(erros({ mestres: { a: 1 } }), /diagrama\.mestres/);
	assert.doesNotMatch(erros({ comando: ['x'], mestres: { a: 'b', c: ['d', 'e'] } }), /diagrama/);
});

test('página: sem relógios a pedir dados', () => {
	assert.ok(!/setInterval\s*\(/.test(fs.readFileSync(new URL('../src/ui/diagramas.js', import.meta.url), 'utf-8')));
});

test('apagar_: tabelas, vistas, triggers e as suas ligações são ignorados; sem chave primária fica marcada', () => {
	const fk = (tabela) => [{ nome: 'fk', colunas: ['cod_x'], schema: 'a', tabela, refs: ['codigo'], ao_apagar: 'RESTRICT', ao_mudar: 'RESTRICT' }];
	const d = analisar(bruto([
		tab('viva', [col('codigo')], []),
		tab('apagar_x', [col('codigo'), col('cod_x')], [pk()], { chaves: fk('viva') }),
		tab('presa', [col('codigo'), col('cod_x')], [pk()], { chaves: fk('apagar_x') }),
	], {
		vistas: [{ nome: 'apagar_v', sql: 'select 1 from `a`.`viva` `v`' }, { nome: 'v', sql: 'select 1 from (`a`.`viva` `v` join `a`.`apagar_x` `x` on(`x`.`codigo` = `v`.`codigo`))' }],
		triggers: [{ nome: 't', tabela: 'apagar_x', quando: 'BEFORE', evento: 'INSERT', ordem: 1, sql: 'SET NEW.a = 1' }],
	}), 'a');
	assert.deepEqual(d.tabelas.map((t) => [t.nome, t.semPk]), [['viva', true], ['presa', false]]);
	assert.deepEqual([d.ligacoes.length, d.triggers.length, d.vistas.map((v) => v.nome), d.vistas[0].le], [0, 0, ['v'], ['a.viva']]);
	assert.deepEqual([d.conta.lixo, d.conta.semPk, d.conta.fk], [1, 1, 0]);
	assert.deepEqual(tipos(d), ['sem-pk', 'fk-lixo', 'vista-lixo'], 'só avisa do que ainda depende delas');
});
