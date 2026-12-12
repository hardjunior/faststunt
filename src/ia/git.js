// Estado do repositório git, só de leitura: ramo, à frente/atrás, e os ficheiros
// staged / modificados / novos / em conflito, com linhas +/- e há quanto tempo mudaram.
// Nunca faz add, commit, push nem nada que altere o repositório.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function git(repo, args) {
	return execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: repo, encoding: 'utf-8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** numstat com -z: "a\td\tcaminho\0" ou, em renomeações, "a\td\t\0antigo\0novo\0". */
function numstat(repo, extra) {
	const out = new Map();
	const p = git(repo, ['diff', '--numstat', '-z', ...extra]).split('\0');
	for (let i = 0; i < p.length; i++) {
		if (!p[i]) continue;
		const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(p[i]);
		if (!m) continue;
		let caminho = m[3];
		if (!caminho) {
			i += 2; // renomeação: o caminho novo vem dois campos à frente
			caminho = p[i];
		}
		out.set(caminho, { mais: m[1] === '-' ? null : +m[1], menos: m[2] === '-' ? null : +m[2] });
	}
	return out;
}

export function estadoGit(repoDir) {
	const repo = git(repoDir, ['rev-parse', '--show-toplevel']).trim();
	const st = git(repo, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal']).split('\0');
	const r = { repo: path.normalize(repo), ramo: null, upstream: null, frente: 0, atras: 0, ultimoCommit: null, ficheiros: [] };
	for (let i = 0; i < st.length; i++) {
		const l = st[i];
		if (!l) continue;
		if (l.startsWith('# branch.head ')) r.ramo = l.slice(14);
		else if (l.startsWith('# branch.upstream ')) r.upstream = l.slice(18);
		else if (l.startsWith('# branch.ab ')) {
			const [, a, b] = /\+(\d+) -(\d+)/.exec(l) || [];
			r.frente = +a || 0;
			r.atras = +b || 0;
		} else if (l[0] === '1' || l[0] === '2' || l[0] === 'u') {
			const partes = l.split(' ');
			const xy = partes[1];
			// 1: 8 campos antes do caminho; 2: 9; u: 10
			const n = l[0] === '1' ? 8 : l[0] === '2' ? 9 : 10;
			const caminho = partes.slice(n).join(' ');
			let antigo = null;
			if (l[0] === '2') antigo = st[++i];
			r.ficheiros.push({ caminho, antigo, x: xy[0], y: xy[1], conflito: l[0] === 'u' });
		} else if (l[0] === '?') r.ficheiros.push({ caminho: l.slice(2), x: '?', y: '?', novo: true });
	}
	const staged = numstat(repo, ['--cached']);
	const trabalho = numstat(repo, []);
	for (const f of r.ficheiros) {
		f.staged = !f.novo && !f.conflito && f.x !== '.';
		f.modificado = !f.novo && !f.conflito && f.y !== '.';
		f.pasta = f.caminho.endsWith('/');
		const s = staged.get(f.caminho);
		const t = trabalho.get(f.caminho);
		f.mais = (s?.mais || 0) + (t?.mais || 0);
		f.menos = (s?.menos || 0) + (t?.menos || 0);
		try {
			f.mudou = fs.statSync(path.join(repo, f.caminho)).mtime.toISOString();
		} catch {
			f.mudou = null; // apagado
		}
		f.apagado = f.x === 'D' || f.y === 'D';
	}
	try {
		const [hash, assunto, quando] = git(repo, ['log', '-1', '--format=%h%x00%s%x00%cI']).trim().split('\0');
		r.ultimoCommit = { hash, assunto, quando };
	} catch {
		/* repositório sem commits */
	}
	return r;
}

/**
 * Quando cada ficheiro entrou pela última vez num commit (só dos últimos `dias`):
 * uma edição de IA anterior a isso já foi commitada e não conta como "por commitar".
 */
export function commitsPorFicheiro(repoDir, dias = 14) {
	const out = new Map();
	let txt = '';
	try {
		txt = git(repoDir, ['log', `--since=${dias}.days`, '--name-only', '--format=%x00%cI']);
	} catch {
		return out;
	}
	for (const bloco of txt.split('\0')) {
		const [quando, ...nomes] = bloco.split('\n').map((s) => s.trim());
		if (!quando) continue;
		for (const n of nomes) if (n && !out.has(n)) out.set(n, quando); // log vem do mais recente
	}
	return out;
}
