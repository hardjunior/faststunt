// Configuração do projeto: faststunt.config.json, procurado a subir a partir
// da pasta atual (como o .git). Os caminhos relativos são relativos à pasta
// onde está o ficheiro de configuração ("raiz").
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errosFerramentas } from './ferramentas/executar.js';
import { errosDocker } from './docker/compose.js';

export const CONFIG_NAME = 'faststunt.config.json';

export const DEFAULTS = {
	projeto: 'projeto',
	dados: 'data/faststunt',
	codigo: {
		repo: '.',
		pastas: ['src'],
		extensoes: ['.php'],
		ignorar: ['vendor', 'node_modules', '.git', 'dist', 'build', '.cache', '_files'],
	},
	adaptador: null,
	rag: {
		ativo: false,
		chroma: 'http://localhost:8000',
		ollama: 'http://localhost:11434',
		modelo: 'bge-m3',
		manifesto: 'data/rag',
		extensoes: ['.php', '.js', '.ts', '.md', '.json'],
		ignorarFicheiros: ['package-lock.json', 'composer.lock', 'yarn.lock'],
		colecoes: {},
	},
	hooks: {
		git: true,
		ragEmSegundoPlano: true,
	},
	backup: {
		nome: 'BACKUP',
		local: '.',
		destinos: [],
		manter: 0,
		saltarSemAlteracoes: true,
		pararDocker: false,
		composeDir: 'docker',
		preflight: { ativo: false, comando: '', cwd: '.' },
		sync: { ativo: false, script: '', env: {} },
		itens: [],
		gitEspelho: { ativo: false, origem: '', destino: '', excluir: ['node_modules', '.git'] },
		dumpBd: { ativo: false, container: '', utilizador: 'root', envSenha: 'MARIADB_ROOT_PASSWORD', bases: [] },
		modos: {
			rapido: { preflight: false, sync: false, gitEspelho: true, dumpBd: false },
			completo: { preflight: true, sync: true, gitEspelho: true, dumpBd: true },
		},
	},
	agendamento: {
		backupRapido: { ativo: false, tipo: 'horas', intervaloHoras: 4, hora: '09:00', dias: [] },
		backupCompleto: { ativo: false, tipo: 'diario', hora: '23:00', dias: [] },
		indexar: { ativo: false, tipo: 'diario', hora: '08:30', dias: [] },
	},
	ui: {
		porta: 4777,
		tema: 'escuro',
		// link "abrir no editor" do mapa: {ficheiro} e {linha} (ex.: "cursor://file/{ficheiro}:{linha}")
		editor: 'vscode://file/{ficheiro}:{linha}',
		// Mapa do projeto (separador "Mapa" da página)
		mapa: {
			dimensoes: 3, // 3 ou 2
			agrupar: 'comunidade', // comunidade | tipo | pasta
			colorir: 'tipo', // tipo | grupo
			ocultar: ['migracao', 'teste'], // tipos escondidos ao abrir
			tamanho: 1, // escala do tamanho dos nós
			etiquetas: true, // nomes dos nós mais ligados sempre visíveis
			hub: 25, // a partir de quantas ligações um nó é "ponte" (não puxa grupos)
			cores: {}, // { "controller": "#4f8cff", ... } sobrepõe as cores do tema
			tipos: [], // [{ "tipo": "repositorio", "padrao": "/Repositories?/" }] tipos extra pelo caminho
			vistas: [], // [{ "nome": "Via Verde", "pesquisa": "viaverde", "ocultar": [...] }]
		},
	},
	// Separador "Git e IA": que conversa de IA mexeu em cada ficheiro por commitar.
	// Lê só metadados dos registos locais (título, pasta, ramo, horas, caminhos editados).
	ia: {
		ativo: true,
		dias: 14, // conversas com atividade nos últimos N dias
		fontes: [], // vazio = Claude Code (CLAUDE_CONFIG_DIR ou ~/.claude) e Codex (CODEX_HOME ou ~/.codex)
		// ex.: [{ "tipo": "claude", "pasta": "D:/.claude/projects" }, { "tipo": "codex", "pasta": "C:/Users/eu/.codex" }]
	},
	// Página "Ferramentas": comandos de uso diário do projeto (auditorias, testes, sintaxe...).
	// Só se editam no ficheiro (o painel não as pode criar nem alterar). Ver docs/ferramentas.md.
	ferramentas: {
		lista: [], // [{ "id": "testes", "nome": "Testes", "grupo": "Validar", "comando": ["vendor/bin/phpunit"], "validar": true }]
	},
	// Página "Docker": o docker compose do projeto. Ver docs/docker.md.
	// A página muda pasta, arrancarNoInicio e ligacoes; o resto só no ficheiro.
	docker: {
		pasta: '', // pasta do docker-compose.yml (vazio = backup.composeDir)
		arrancarNoInicio: false, // "faststunt start" abre o Docker Desktop e faz "compose up -d"
		ligacoes: [], // [{ "nome": "Site", "url": "http://localhost:8080" }]
		desktop: '', // vazio = C:\Program Files\Docker\Docker\Docker Desktop.exe
		terminal: {}, // shell do botão Terminal por serviço: { "php": "bash" } (por omissão bash)
		comandos: [], // [{ "id": "build", "nome": "Build", "servico": "php", "comando": ["npm", "run", "build"] }]
		consolaLivre: false, // true: a página corre um comando escrito à mão dentro de um contentor
	},
	// Página "Segurança". Só no ficheiro. Ver docs/verificar-seguranca.md.
	seguranca: {
		publica: [], // pasta que o servidor mostra a todos, ex. ["public"] (vazio = procura-a)
		pastas: [], // pastas com código a ler (vazio = codigo.pastas)
		ignorar: [], // pedaços de caminho a saltar
		limpa: [], // funções do projeto que limpam ou confirmam um valor do pedido, ex. ["soNumero"]
		limite: ['rateLimit', 'throttle', 'RateLimiter', 'limit_req', 'mod_evasive'], // nomes que mostram que há limite de pedidos
	},
	// Página "Esquema": diferenças de estrutura da BD entre schemas. Só no ficheiro. Ver docs/esquema.md.
	esquema: {
		comando: [], // comando só de leitura que devolve JSON, ex. ["docker", "exec", "app", "php", "tools/consola.php", "schema:check", "--json"]
		cwd: '{repo}',
		regras: [], // regras do projeto que seguem na passagem ao chat, ex. ["PHP só via Docker"]
	},
	// Página "Diagramas": tabelas, chaves, vistas e procedimentos. Só no ficheiro. Ver docs/diagramas.md.
	diagrama: {
		comando: [], // comando só de leitura que devolve a estrutura em JSON
		cwd: '{repo}',
		schema: '', // o que abre primeiro (vazio = o 1.º)
		raias: {}, // nomes das verificações do projeto, para as raias (ver OPCOES em src/diagrama/raias.js)
		mestres: {}, // para onde aponta uma coluna: { "num_func": "registo", "matricula": "geral.viatura" }
	},
	// Página "Entender": camadas, áreas do negócio e tour, com explicações escritas
	// pelo Ollama local ("faststunt entender"). Ver docs/entender.md.
	entender: {
		ollama: '', // vazio = rag.ollama
		modelo: 'qwen2.5-coder:1.5b',
		descricao: '', // 1 ou 2 frases sobre o projeto: ancoram o resumo da IA (o modelo pequeno inventa sem elas)
		dominios: [], // [{ "nome": "Via Verde", "padrao": "viaverde|baliza", "resumo": "opcional" }] (1.ª que casar com o nome)
		ocultar: ['migracao', 'teste'], // tipos fora das áreas, do tour e da IA
	},
};

function isObj(v) {
	return v && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, over) {
	if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
	const out = { ...base };
	for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(base[k]) ? deepMerge(base[k], v) : v;
	return out;
}

export function findConfig(start = process.cwd()) {
	let dir = path.resolve(start);
	for (;;) {
		const f = path.join(dir, CONFIG_NAME);
		if (fs.existsSync(f)) return f;
		const up = path.dirname(dir);
		if (up === dir) return null;
		dir = up;
	}
}

/**
 * Carrega e normaliza. Devolve { file, raiz, cfg, abs(p) }.
 * @param {string|null} explicit caminho do ficheiro (--config)
 */
export function loadConfig(explicit = null, start = process.cwd()) {
	let file = explicit ? path.resolve(explicit) : findConfig(start);
	// fora de qualquer projeto: usa o último onde o faststunt correu
	const lembrado = !file && !explicit ? ultimoProjeto() : null;
	if (lembrado) file = lembrado;
	else if (file && !explicit) lembrarProjeto(file);
	if (!file || !fs.existsSync(file)) {
		const e = new Error(`${CONFIG_NAME} não encontrado (a partir de ${start}). Corre "faststunt init" na raiz do projeto.`);
		e.code = 'NO_CONFIG';
		throw e;
	}
	const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
	const cfg = deepMerge(DEFAULTS, raw);
	const raiz = path.dirname(file);
	const abs = (p) => (p ? (path.isAbsolute(p) ? path.normalize(p) : path.resolve(raiz, p)) : p);
	return { file, raiz, cfg, raw, abs, dados: abs(cfg.dados) };
}

// ~/.faststunt/ultimo.json guarda só o caminho do último faststunt.config.json usado
const LEMBRAR = path.join(os.homedir(), '.faststunt', 'ultimo.json');

function ultimoProjeto() {
	try {
		const f = JSON.parse(fs.readFileSync(LEMBRAR, 'utf-8')).config;
		return typeof f === 'string' && path.basename(f) === CONFIG_NAME && fs.existsSync(f) ? f : null;
	} catch {
		return null;
	}
}

function lembrarProjeto(file) {
	if (process.env.FASTSTUNT_NAO_LEMBRAR) return;
	const abs = path.resolve(file);
	// pastas temporárias (testes) nunca substituem o projeto lembrado
	if (abs.toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase())) return;
	try {
		if (ultimoProjeto() === abs) return;
		fs.mkdirSync(path.dirname(LEMBRAR), { recursive: true });
		fs.writeFileSync(LEMBRAR, JSON.stringify({ config: abs }) + '\n');
	} catch {
		/* sem pasta pessoal gravável: segue sem lembrar */
	}
}

export function saveConfig(file, raw) {
	const tmp = file + '.tmp';
	fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', 'utf-8');
	fs.renameSync(tmp, file);
}

/** Validação mínima do que vem da página de configuração. */
export function validateConfig(raw) {
	const erros = [];
	if (!isObj(raw)) return ['a configuração tem de ser um objeto JSON'];
	const b = raw.backup || {};
	if (b.destinos && !Array.isArray(b.destinos)) erros.push('backup.destinos tem de ser uma lista');
	if (b.manter !== undefined && !(Number.isInteger(b.manter) && b.manter >= 0)) erros.push('backup.manter tem de ser um inteiro >= 0');
	if (b.itens && !Array.isArray(b.itens)) erros.push('backup.itens tem de ser uma lista');
	for (const [nome, ag] of Object.entries(raw.agendamento || {})) {
		if (!isObj(ag)) continue;
		if (ag.tipo && !['horas', 'diario', 'semanal'].includes(ag.tipo)) erros.push(`agendamento.${nome}.tipo inválido`);
		if (ag.hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(ag.hora)) erros.push(`agendamento.${nome}.hora tem de ser HH:MM`);
		if (ag.intervaloHoras !== undefined && !(Number.isInteger(ag.intervaloHoras) && ag.intervaloHoras >= 1 && ag.intervaloHoras <= 23)) {
			erros.push(`agendamento.${nome}.intervaloHoras tem de estar entre 1 e 23`);
		}
	}
	const porta = raw.ui?.porta;
	if (porta !== undefined && !(Number.isInteger(porta) && porta > 1024 && porta < 65536)) erros.push('ui.porta inválida');
	const ed = raw.ui?.editor;
	if (ed !== undefined && (typeof ed !== 'string' || !/^[a-z][a-z0-9+.-]*:\/\//i.test(ed) || /^(javascript|data|vbscript):/i.test(ed))) erros.push('ui.editor tem de ser um endereço como vscode://file/{ficheiro}:{linha}');
	const mp = raw.ui?.mapa;
	if (mp !== undefined) {
		if (!isObj(mp)) erros.push('ui.mapa tem de ser um objeto');
		else {
			if (mp.dimensoes !== undefined && ![2, 3].includes(mp.dimensoes)) erros.push('ui.mapa.dimensoes tem de ser 2 ou 3');
			if (mp.agrupar !== undefined && !['comunidade', 'tipo', 'pasta'].includes(mp.agrupar)) erros.push('ui.mapa.agrupar: comunidade, tipo ou pasta');
			for (const [k, v] of Object.entries(mp.cores || {})) if (!/^#[0-9a-f]{6}$/i.test(v)) erros.push(`ui.mapa.cores.${k} tem de ser #rrggbb`);
			if (mp.vistas !== undefined && !Array.isArray(mp.vistas)) erros.push('ui.mapa.vistas tem de ser uma lista');
		}
	}
	if (raw.ferramentas !== undefined) {
		if (!isObj(raw.ferramentas)) erros.push('ferramentas tem de ser um objeto');
		else erros.push(...errosFerramentas(raw.ferramentas));
	}
	erros.push(...errosDocker(raw.docker));
	const es = raw.esquema;
	if (es !== undefined) {
		const textos = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
		if (!isObj(es)) erros.push('esquema tem de ser um objeto');
		else {
			if (es.comando !== undefined && !textos(es.comando)) erros.push('esquema.comando: lista de textos');
			if (es.regras !== undefined && !textos(es.regras)) erros.push('esquema.regras: lista de textos');
			if (es.cwd !== undefined && typeof es.cwd !== 'string') erros.push('esquema.cwd tem de ser texto');
		}
	}
	const sg = raw.seguranca;
	if (sg !== undefined) {
		if (!isObj(sg)) erros.push('seguranca tem de ser um objeto');
		else for (const [k, v] of Object.entries(sg)) if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x)) erros.push(`seguranca.${k}: lista de textos`);
	}
	const dg = raw.diagrama;
	if (dg !== undefined) {
		if (!isObj(dg)) erros.push('diagrama tem de ser um objeto');
		else {
			if (dg.comando !== undefined && (!Array.isArray(dg.comando) || dg.comando.some((x) => typeof x !== 'string'))) erros.push('diagrama.comando: lista de textos');
			for (const k of ['cwd', 'schema']) if (dg[k] !== undefined && typeof dg[k] !== 'string') erros.push(`diagrama.${k} tem de ser texto`);
			if (dg.raias !== undefined) {
				if (!isObj(dg.raias)) erros.push('diagrama.raias tem de ser um objeto');
				else
					for (const [k, v] of Object.entries(dg.raias)) {
						if (k === 'noCodigo') {
							for (const rx of Object.values(isObj(v) ? v : { x: null }))
								try {
									if (typeof rx !== 'string') throw new Error();
									new RegExp(rx);
								} catch {
									erros.push('diagrama.raias.noCodigo: { "nivel": "expressão regular" }');
								}
						} else if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) erros.push(`diagrama.raias.${k}: lista de textos`);
					}
			}
			if (dg.mestres !== undefined && (!isObj(dg.mestres) || Object.values(dg.mestres).some((v) => ![v].flat().every((x) => typeof x === 'string')))) erros.push('diagrama.mestres: { "coluna": "tabela" }');
		}
	}
	const en = raw.entender;
	if (en !== undefined) {
		if (!isObj(en)) erros.push('entender tem de ser um objeto');
		else {
			if (en.ollama !== undefined && (typeof en.ollama !== 'string' || (en.ollama && !/^https?:\/\//.test(en.ollama)))) erros.push('entender.ollama tem de ser um endereço http(s)://');
			if (en.modelo !== undefined && (typeof en.modelo !== 'string' || !en.modelo.trim())) erros.push('entender.modelo tem de ser texto');
			if (en.descricao !== undefined && typeof en.descricao !== 'string') erros.push('entender.descricao tem de ser texto');
			if (en.ocultar !== undefined && (!Array.isArray(en.ocultar) || en.ocultar.some((x) => typeof x !== 'string'))) erros.push('entender.ocultar: lista de tipos');
			if (en.dominios !== undefined) {
				if (!Array.isArray(en.dominios)) erros.push('entender.dominios tem de ser uma lista');
				else
					en.dominios.forEach((d, i) => {
						if (!isObj(d) || typeof d.nome !== 'string' || !d.nome.trim() || typeof d.padrao !== 'string') return erros.push(`entender.dominios[${i}]: { "nome": "...", "padrao": "regex" }`);
						try {
							new RegExp(d.padrao, 'i');
						} catch {
							erros.push(`entender.dominios[${i}].padrao não é uma expressão regular válida`);
						}
					});
			}
		}
	}
	const ia = raw.ia;
	if (ia !== undefined) {
		if (!isObj(ia)) erros.push('ia tem de ser um objeto');
		else {
			if (ia.dias !== undefined && !(Number.isInteger(ia.dias) && ia.dias >= 1 && ia.dias <= 365)) erros.push('ia.dias tem de estar entre 1 e 365');
			if (ia.fontes !== undefined && (!Array.isArray(ia.fontes) || ia.fontes.some((f) => !isObj(f) || !['claude', 'codex'].includes(f.tipo) || typeof f.pasta !== 'string'))) erros.push('ia.fontes: lista de { "tipo": "claude" | "codex", "pasta": "..." }');
		}
	}
	return erros;
}
