// faststunt sintaxe: erros de sintaxe em JS (node --check) e PHP (php -l).
//
//   faststunt sintaxe --js public/assets/js --php src --php public
//   faststunt sintaxe --php src --docker gtfs-php --docker-dir /var/www/html/public
//
// Com --docker, a lista de ficheiros vai pelo stdin para UM `docker exec` que
// corre `php -l` em paralelo dentro do container (sem aspas a atravessar shells).
// Salta node_modules, vendor, .git, uploads e *.min.js. Exit 1 se houver erros.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const SALTAR = new Set(['node_modules', 'vendor', '.git', 'upload', 'uploads', 'dist', 'build', '.cache', '.phpunit.cache']);

function listar(raiz, pastas, exts) {
	const out = [];
	const andar = (d) => {
		let ents;
		try {
			ents = fs.readdirSync(d, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of ents) {
			if (e.isSymbolicLink()) continue;
			const p = path.join(d, e.name);
			if (e.isDirectory()) {
				if (!SALTAR.has(e.name.toLowerCase()) && !e.name.startsWith('.')) andar(p);
			} else if (exts.some((x) => e.name.endsWith(x)) && !/\.min\.js$/i.test(e.name)) out.push(p);
		}
	};
	for (const p of pastas) {
		const abs = path.resolve(raiz, p);
		if (fs.existsSync(abs) && fs.statSync(abs).isFile()) out.push(abs);
		else andar(abs);
	}
	return [...new Set(out)];
}

function correr(cmd, args, { stdin, cwd } = {}) {
	return new Promise((res) => {
		const p = spawn(cmd, args, { cwd, windowsHide: true });
		let out = '';
		p.stdout.on('data', (b) => (out += b));
		p.stderr.on('data', (b) => (out += b));
		p.on('error', (e) => res({ code: -1, out: String(e.message) }));
		p.on('close', (code) => res({ code, out }));
		if (stdin != null) p.stdin.end(stdin);
	});
}

async function emParalelo(itens, n, fn) {
	const res = [];
	let i = 0;
	await Promise.all(
		Array.from({ length: Math.min(n, itens.length) }, async () => {
			while (i < itens.length) {
				const k = i++;
				res[k] = await fn(itens[k]);
			}
		}),
	);
	return res;
}

const rel = (raiz, f) => path.relative(raiz, f).split(path.sep).join('/');

export async function sintaxe({ raiz = process.cwd(), js = [], php = [], docker = null, dockerDir = null, phpBin = 'php', log = console.log } = {}) {
	let erros = 0;
	if (js.length) {
		const fich = listar(raiz, js, ['.js', '.mjs', '.cjs']);
		const r = await emParalelo(fich, 8, (f) => correr(process.execPath, ['--check', f]));
		const maus = fich.map((f, k) => ({ f, ...r[k] })).filter((x) => x.code !== 0);
		for (const m of maus) log(`✖ JS  ${rel(raiz, m.f)}\n${m.out.trim().split('\n').slice(0, 6).map((l) => '    ' + l).join('\n')}`);
		log(`${maus.length ? '✖' : '✔'} JS: ${fich.length} ficheiro${fich.length === 1 ? '' : 's'}, ${maus.length} com erro${maus.length === 1 ? '' : 's'}`);
		erros += maus.length;
	}
	if (php.length) {
		const fich = listar(raiz, php, ['.php']);
		let maus = [];
		if (docker) {
			// um só docker exec; os caminhos relativos à raiz vão pelo stdin, separados por \0
			const lista = fich.map((f) => rel(raiz, f)).join('\0');
			const args = ['exec', '-i', ...(dockerDir ? ['-w', dockerDir] : []), docker, 'sh', '-c', 'xargs -0 -n 1 -P 8 php -l 2>&1'];
			const r = await correr('docker', args, { stdin: lista });
			if (r.code === -1 || /No such container|is not running|Error response from daemon/i.test(r.out)) {
				log(`✖ PHP: não consegui usar o container "${docker}": ${r.out.trim().split('\n')[0]}`);
				return 2;
			}
			const linhas = r.out.split('\n').map((l) => l.trim()).filter((l) => l && !/^No syntax errors detected/.test(l));
			maus = linhas.filter((l) => /^Errors parsing/.test(l)).map((l) => ({ f: l.replace(/^Errors parsing\s+/, ''), out: '' }));
			const detalhe = linhas.filter((l) => !/^Errors parsing/.test(l));
			for (const m of maus) log(`✖ PHP ${m.f}\n${detalhe.filter((d) => d.includes(m.f)).map((d) => '    ' + d).join('\n')}`);
			if (!maus.length && detalhe.length) for (const d of detalhe.slice(0, 20)) log(`  ${d}`); // avisos (deprecated, etc.)
		} else {
			const r = await emParalelo(fich, 8, (f) => correr(phpBin, ['-l', f]));
			if (r.some((x) => x.code === -1)) {
				log(`✖ PHP: "${phpBin}" não está disponível. Usa --docker <container> ou --php-bin <caminho>.`);
				return 2;
			}
			maus = fich.map((f, k) => ({ f: rel(raiz, f), ...r[k] })).filter((x) => x.code !== 0);
			for (const m of maus) log(`✖ PHP ${m.f}\n${m.out.trim().split('\n').filter((l) => l && !/^Errors parsing/.test(l)).map((l) => '    ' + l).join('\n')}`);
		}
		log(`${maus.length ? '✖' : '✔'} PHP: ${fich.length} ficheiro${fich.length === 1 ? '' : 's'}, ${maus.length} com erro${maus.length === 1 ? '' : 's'}`);
		erros += maus.length;
	}
	if (!js.length && !php.length) {
		log('Indica o que verificar: --js <pasta> e/ou --php <pasta> (repetíveis).');
		return 2;
	}
	return erros ? 1 : 0;
}
