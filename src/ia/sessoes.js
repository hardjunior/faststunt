// Sessões de IA que mexeram no repositório (Claude Code e Codex).
//
// Lê os registos locais de cada ferramenta e extrai SÓ metadados: título,
// pasta, ramo, horas e caminhos dos ficheiros editados. O texto das conversas
// nunca é guardado nem devolvido.
//
// A leitura é incremental: para cada ficheiro de sessão guarda até onde já leu
// (<dados>/ia-cache.json), e na vez seguinte só processa o que cresceu.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VERSAO_CACHE = 1;
const ATIVA_MS = 10 * 60 * 1000;

const norm = (p) => {
	const r = path.normalize(p).replace(/[\\/]+$/, '');
	return process.platform === 'win32' ? r.toLowerCase() : r;
};
const dentro = (p, raiz) => {
	const a = norm(p);
	const b = norm(raiz);
	return a === b || a.startsWith(b + path.sep);
};
/** Nome da pasta de projeto do Claude Code: tudo o que não é letra/dígito vira "-". */
const slug = (p) => path.resolve(p).replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

/** Onde procurar, por omissão (pode ser substituído em ia.fontes). */
export function fontesPorOmissao() {
	const claude = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
	const codex = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
	return [
		{ tipo: 'claude', pasta: path.join(claude, 'projects') },
		{ tipo: 'codex', pasta: codex },
	];
}

// ------------------------------------------------------------------ leitura incremental
function lerNovo(ficheiro, ent) {
	const st = fs.statSync(ficheiro);
	if (st.size < (ent.offset || 0)) Object.assign(ent, { offset: 0, s: null }); // ficheiro recriado
	if (st.size === ent.offset) return [];
	const fd = fs.openSync(ficheiro, 'r');
	try {
		const n = st.size - (ent.offset || 0);
		const buf = Buffer.alloc(n);
		fs.readSync(fd, buf, 0, n, ent.offset || 0);
		const fim = buf.lastIndexOf(0x0a); // só linhas completas: a última pode estar a meio
		if (fim < 0) return [];
		ent.offset = (ent.offset || 0) + fim + 1;
		return buf.subarray(0, fim).toString('utf-8').split('\n');
	} finally {
		fs.closeSync(fd);
	}
}

const campo = (l, nome) => {
	const m = new RegExp(`"${nome}":"((?:[^"\\\\]|\\\\.)*)"`).exec(l);
	if (!m) return null;
	try {
		return JSON.parse(`"${m[1]}"`);
	} catch {
		return null;
	}
};

function tocar(s, abs, quando) {
	const k = norm(abs);
	const f = s.f[k] || (s.f[k] = { c: path.normalize(abs), q: quando, n: 0 });
	f.n++;
	if (!f.q || quando > f.q) f.q = quando;
}

// ------------------------------------------------------------------ Claude Code
const FERRAMENTAS_CLAUDE = /"name":"(Edit|Write|MultiEdit|NotebookEdit)"/;

function processarClaude(linhas, s) {
	for (const l of linhas) {
		if (!l) continue;
		const ts = campo(l, 'timestamp');
		if (ts && (!s.ultima || ts > s.ultima)) s.ultima = ts;
		if (ts && (!s.inicio || ts < s.inicio)) s.inicio = ts;
		if (l.includes('"cwd":')) s.cwd = campo(l, 'cwd') || s.cwd;
		if (l.includes('"gitBranch":')) s.ramo = campo(l, 'gitBranch') || s.ramo;
		if (l.includes('"type":"custom-title"')) s.titulo = campo(l, 'customTitle') || s.titulo;
		else if (l.includes('"type":"agent-name"')) s.agente = campo(l, 'agentName') || s.agente;
		else if (l.includes('"type":"assistant"') && l.includes('"tool_use"') && FERRAMENTAS_CLAUDE.test(l)) {
			let o;
			try {
				o = JSON.parse(l);
			} catch {
				continue;
			}
			for (const c of o.message?.content || []) {
				if (c.type !== 'tool_use' || !/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(c.name)) continue;
				const p = c.input?.file_path || c.input?.notebook_path;
				if (p) tocar(s, path.isAbsolute(p) ? p : path.resolve(s.cwd || '.', p), o.timestamp || ts);
			}
		}
	}
}

function ficheirosClaude(pasta, raizes) {
	if (!fs.existsSync(pasta)) return [];
	// só as pastas de projeto do próprio repositório, de uma subpasta ou de uma pasta-mãe
	const alvo = raizes.map(slug);
	const maes = new Set();
	for (const r of raizes) for (let d = path.resolve(r); ; d = path.dirname(d)) {
		maes.add(slug(d));
		if (path.dirname(d) === d) break;
	}
	const out = [];
	for (const e of fs.readdirSync(pasta, { withFileTypes: true })) {
		if (!e.isDirectory()) continue;
		const n = e.name.toLowerCase();
		if (!maes.has(n) && !alvo.some((a) => n.startsWith(a + '-'))) continue;
		const proj = path.join(pasta, e.name);
		for (const f of fs.readdirSync(proj, { withFileTypes: true })) {
			if (f.isFile() && f.name.endsWith('.jsonl')) out.push(path.join(proj, f.name));
			else if (f.isDirectory()) {
				// subagentes: <sessão>/subagents/*.jsonl contam como a conversa-mãe
				const sub = path.join(proj, f.name, 'subagents');
				try {
					for (const s of fs.readdirSync(sub)) if (s.endsWith('.jsonl')) out.push(path.join(sub, s));
				} catch {
					/* sem subagentes */
				}
			}
		}
	}
	return out;
}
/** Id da conversa: o nome do ficheiro, ou da pasta-mãe para os subagentes. */
const idClaude = (f) => (path.basename(path.dirname(f)) === 'subagents' ? path.basename(path.dirname(path.dirname(f))) : path.basename(f, '.jsonl'));

// ------------------------------------------------------------------ Codex
const PATCH = /^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm;

function processarCodex(linhas, s) {
	for (const l of linhas) {
		if (!l) continue;
		const ts = campo(l, 'timestamp');
		if (ts && (!s.ultima || ts > s.ultima)) s.ultima = ts;
		if (ts && (!s.inicio || ts < s.inicio)) s.inicio = ts;
		const meta = l.includes('"type":"session_meta"');
		if (!meta && !l.includes('"type":"turn_context"') && !l.includes('*** ')) continue;
		let o;
		try {
			o = JSON.parse(l);
		} catch {
			continue;
		}
		const p = o.payload || {};
		if (o.type === 'session_meta') {
			s.id = p.id || p.session_id || s.id;
			s.cwd = p.cwd || s.cwd;
			s.ramo = p.git?.branch || s.ramo;
		} else if (o.type === 'turn_context') s.cwd = p.cwd || s.cwd;
		else if (o.type === 'response_item' && (p.type === 'custom_tool_call' || p.type === 'function_call')) {
			const txt = typeof p.input === 'string' ? p.input : typeof p.arguments === 'string' ? p.arguments : '';
			for (const m of txt.matchAll(PATCH)) {
				const rel = (m[1] || m[2]).trim();
				tocar(s, path.isAbsolute(rel) ? rel : path.resolve(s.cwd || '.', rel), o.timestamp || ts);
			}
		}
	}
}

function ficheirosCodex(pasta) {
	const out = [];
	const andar = (d) => {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) andar(p);
			else if (e.name.endsWith('.jsonl')) out.push(p);
		}
	};
	const s = path.join(pasta, 'sessions');
	if (fs.existsSync(s)) andar(s);
	return out;
}

function titulosCodex(pasta) {
	const t = new Map();
	try {
		for (const l of fs.readFileSync(path.join(pasta, 'session_index.jsonl'), 'utf-8').split('\n')) {
			if (!l) continue;
			const o = JSON.parse(l);
			if (o.id && o.thread_name) t.set(o.id, o.thread_name);
		}
	} catch {
		/* sem índice */
	}
	return t;
}

// ------------------------------------------------------------------ API
/**
 * Devolve as sessões com atividade nos últimos `dias` que trabalharam dentro de
 * `repo`. Cada sessão: { chave, fonte, titulo, ramo, inicio, ultima, ativa,
 * retomar, ficheiros: [{ abs, quando, vezes }] } (só ficheiros dentro do repo).
 */
export function lerSessoes({ repo, dados, dias = 14, fontes = [] }) {
	const ficheiroCache = path.join(dados, 'ia-cache.json');
	let cache = { v: VERSAO_CACHE, f: {} };
	try {
		const c = JSON.parse(fs.readFileSync(ficheiroCache, 'utf-8'));
		if (c.v === VERSAO_CACHE) cache = c;
	} catch {
		/* primeira vez */
	}
	const lista = fontes.length ? fontes : fontesPorOmissao();
	const limite = Date.now() - dias * 86400000;
	const estadoFontes = [];
	const vistos = new Set();
	const sessoes = [];
	const porChave = new Map(); // a conversa e os seus subagentes juntam-se numa só
	for (const fonte of lista) {
		const ficheiros = !fs.existsSync(fonte.pasta) ? [] : fonte.tipo === 'claude' ? ficheirosClaude(fonte.pasta, [repo]) : fonte.tipo === 'codex' ? ficheirosCodex(fonte.pasta) : [];
		estadoFontes.push({ tipo: fonte.tipo, pasta: fonte.pasta, existe: fs.existsSync(fonte.pasta), sessoes: ficheiros.length });
		const titulos = fonte.tipo === 'codex' ? titulosCodex(fonte.pasta) : null;
		for (const f of ficheiros) {
			vistos.add(f);
			let st;
			try {
				st = fs.statSync(f);
			} catch {
				continue;
			}
			if (st.mtimeMs < limite) continue; // antiga: nem lê
			const ent = cache.f[f] || (cache.f[f] = { offset: 0, s: null });
			try {
				const novas = lerNovo(f, ent); // pode limpar ent.s se o ficheiro foi recriado
				if (!ent.s) ent.s = { f: {} };
				(fonte.tipo === 'claude' ? processarClaude : processarCodex)(novas, ent.s);
			} catch {
				continue;
			}
			const s = ent.s;
			const id = fonte.tipo === 'claude' ? idClaude(f) : s.id || path.basename(f, '.jsonl');
			const chave = `${fonte.tipo}:${id}`;
			const sub = fonte.tipo === 'claude' && id !== path.basename(f, '.jsonl');
			let r = porChave.get(chave);
			if (!r) porChave.set(chave, (r = { chave, id, fonte: fonte.tipo, cwd: null, titulo: null, ramo: null, inicio: null, ultima: null, f: new Map() }));
			if (!sub) {
				r.cwd = s.cwd || r.cwd;
				r.titulo = (fonte.tipo === 'codex' ? titulos.get(id) : s.titulo || s.agente) || r.titulo;
				r.ramo = s.ramo || r.ramo;
			} else r.cwd = r.cwd || s.cwd;
			const ultima = s.ultima || st.mtime.toISOString();
			if (!r.ultima || ultima > r.ultima) r.ultima = ultima;
			if (s.inicio && (!r.inicio || s.inicio < r.inicio)) r.inicio = s.inicio;
			for (const x of Object.values(s.f)) {
				const k = norm(x.c);
				const y = r.f.get(k);
				if (!y) r.f.set(k, { abs: x.c, quando: x.q, vezes: x.n });
				else {
					y.vezes += x.n;
					if (x.q > y.quando) y.quando = x.q;
				}
			}
		}
	}
	for (const r of porChave.values()) {
		if (!r.cwd || !(dentro(r.cwd, repo) || dentro(repo, r.cwd))) continue;
		const nossos = [...r.f.values()].filter((x) => dentro(x.abs, repo));
		if (!dentro(r.cwd, repo) && !nossos.length) continue; // começou numa pasta-mãe e nunca mexeu aqui
		sessoes.push({
			chave: r.chave,
			fonte: r.fonte,
			titulo: r.titulo,
			ramo: r.ramo,
			inicio: r.inicio,
			ultima: r.ultima,
			ativa: Date.now() - new Date(r.ultima).getTime() < ATIVA_MS,
			retomar: r.fonte === 'claude' ? `claude --resume ${r.id}` : `codex resume ${r.id}`,
			ficheiros: nossos.sort((a, b) => (b.quando || '').localeCompare(a.quando || '')),
		});
	}
	for (const k of Object.keys(cache.f)) if (!vistos.has(k)) delete cache.f[k]; // sessões apagadas
	try {
		fs.mkdirSync(dados, { recursive: true });
		fs.writeFileSync(ficheiroCache, JSON.stringify(cache));
	} catch {
		/* sem escrita: lê tudo de novo na próxima vez */
	}
	sessoes.sort((a, b) => b.ultima.localeCompare(a.ultima));
	return { sessoes, fontes: estadoFontes };
}

/**
 * Junta o estado do git com as sessões: para cada ficheiro por commitar, que
 * conversas lhe mexeram depois do último commit (a mais recente primeiro).
 */
export function cruzar(git, sessoes, commits = new Map()) {
	// último commit de cada ficheiro (caminho absoluto normalizado)
	const commitDe = new Map([...commits].map(([rel, q]) => [norm(path.join(git.repo, rel)), q]));
	const porFicheiro = new Map();
	for (const s of sessoes) {
		for (const f of s.ficheiros) {
			const k = norm(f.abs);
			const c = commitDe.get(k);
			if (c && f.quando && new Date(f.quando) < new Date(c)) continue; // essa edição já foi commitada
			if (!porFicheiro.has(k)) porFicheiro.set(k, []);
			porFicheiro.get(k).push({ chave: s.chave, quando: f.quando });
		}
	}
	// ficheiros por commitar (e pastas novas, que o git mostra como "pasta/")
	const sujos = new Set();
	const pastasSujas = [];
	for (const g of git.ficheiros) {
		const abs = norm(path.join(git.repo, g.caminho));
		if (g.pasta) pastasSujas.push(abs + path.sep);
		else sujos.add(abs);
		let toques = porFicheiro.get(abs) || [];
		if (g.pasta) for (const [k, v] of porFicheiro) if (k.startsWith(abs + path.sep)) toques = toques.concat(v);
		const porSessao = new Map();
		for (const t of toques) if (!porSessao.has(t.chave) || (porSessao.get(t.chave) || '') < (t.quando || '')) porSessao.set(t.chave, t.quando);
		g.sessoes = [...porSessao].map(([chave, quando]) => ({ chave, quando })).sort((a, b) => (b.quando || '').localeCompare(a.quando || ''));
		g.varias = g.sessoes.length > 1;
	}
	for (const s of sessoes) {
		for (const f of s.ficheiros) {
			const abs = norm(f.abs);
			f.caminho = path.relative(git.repo, f.abs).split(path.sep).join('/');
			const c = commitDe.get(abs);
			const jaCommitada = c && f.quando && new Date(f.quando) < new Date(c);
			f.pendente = !jaCommitada && (sujos.has(abs) || pastasSujas.some((p) => abs.startsWith(p)));
			delete f.abs;
		}
		s.pendentes = s.ficheiros.filter((f) => f.pendente).length;
	}
	return { ...git, sessoes };
}
