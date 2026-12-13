import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planoCommits, dominio, mensagem, camada } from '../src/ia/commits.js';

const f = (caminho, sessoes = [], extra = {}) => ({ caminho, sessoes: sessoes.map((chave) => ({ chave, quando: '2026-12-12T10:00:00Z' })), staged: false, novo: false, mais: 1, menos: 0, ...extra });

test('commits: agrupa por conversa, junta os sem conversa pelo domínio e ordena por dependências', () => {
	const dados = {
		sessoes: [
			{ chave: 'claude:a', titulo: 'Página editável para planeamento', fonte: 'claude' },
			{ chave: 'claude:b', titulo: 'Botão de download não funciona', fonte: 'claude' },
		],
		ficheiros: [
			f('src/app/Controllers/MapaVoltaController.php'), // sem conversa -> grupo A (domínio)
			f('src/app/Services/MapaVoltaPlaneamentoService.php', ['claude:a']),
			f('src/app/Database/Migrations/_tenant/2026_12_01_120000_MapaVoltaPlaneamento.php', ['claude:a']),
			f('src/app/Controllers/RegistoController.php', ['claude:b']),
			f('src/app/Models/Viatura.php', ['claude:a', 'claude:b']), // duas conversas -> a decidir
			f('src/tools/limpar.php'),
			f('src/tools/outro.php'),
		],
	};
	// o Registo usa uma classe do grupo A -> vem depois dele
	const deps = new Map([['src/app/Controllers/RegistoController.php', new Set(['src/app/Services/MapaVoltaPlaneamentoService.php'])]]);
	const p = planoCommits(dados, deps);

	const a = p.grupos.find((g) => g.sessao === 'claude:a');
	assert.deepEqual(
		a.ficheiros.map((x) => x.caminho),
		['src/app/Database/Migrations/_tenant/2026_12_01_120000_MapaVoltaPlaneamento.php', 'src/app/Services/MapaVoltaPlaneamentoService.php', 'src/app/Controllers/MapaVoltaController.php'],
		'migration, service, controller; o controller sem conversa entra pelo domínio',
	);
	assert.match(a.mensagem, /^Feat Mapa Volta - pagina editavel para planeamento$/, 'sem acentos, como o histórico');

	const b = p.grupos.find((g) => g.sessao === 'claude:b');
	assert.match(b.mensagem, /^Fix /, '"não funciona" é um Fix');
	assert.ok(p.grupos.indexOf(b) > p.grupos.indexOf(a), 'quem depende vem depois');
	assert.deepEqual(b.depende, [a.id]);

	assert.deepEqual(p.decidir.map((x) => x.caminho), ['src/app/Models/Viatura.php']);
	assert.equal(p.decidir[0].opcoes.length, 2);

	const tools = p.grupos.find((g) => g.pasta === 'src/tools');
	assert.equal(tools.ficheiros.length, 2);
	const todos = p.grupos.flatMap((g) => g.ficheiros.map((x) => x.caminho)).concat(p.decidir.map((x) => x.caminho));
	assert.equal(new Set(todos).size, dados.ficheiros.length, 'cada ficheiro aparece exatamente uma vez');
});

test('commits: domínio, mensagem e camada', () => {
	assert.equal(dominio('src/app/View/mapavolta/pieces/x.php').chave, 'mapavolta');
	assert.equal(dominio('src/app/Models/MapaVolta/Linha.php').chave, 'mapavolta');
	assert.equal(dominio('src/app/Database/Migrations/sgotpt_general/SgotptGeneralKmdiarioChaves.php').chave, 'kmdiariochaves');
	assert.equal(dominio('src/tests/GestaoOficinaVistaServiceTest.php').chave, 'gestaooficinavista');
	assert.equal(mensagem('Login', 'Erro "500" no $login', 2), "Fix Login - erro '500' no 'login");
	assert.ok(camada('src/app/Database/Migrations/x.php') < camada('src/app/Models/X.php'));
	assert.ok(camada('src/app/Controllers/X.php') < camada('src/app/View/x/y.php'));
});
