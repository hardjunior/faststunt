// Configuração do projeto: faststunt.config.json, procurado a subir a partir
// da pasta atual (como o .git). Os caminhos relativos são relativos à pasta
// onde está o ficheiro de configuração ("raiz").
import fs from 'node:fs';
import path from 'node:path';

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
	const file = explicit ? path.resolve(explicit) : findConfig(start);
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
	return erros;
}
