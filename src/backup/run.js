// Backup — porta do do_backup.ps1, com o que se aprendeu:
//  - parar o Docker é OPCIONAL e vem desligado: nada do que se copia depende
//    dele (ficheiros, .agent, uploads); a BD vai por dump a quente, sem parar nada;
//  - zip feito em streaming direto das origens (sem pasta temporária);
//  - "sem alterações" => não gera zip nenhum (impressão digital dos ficheiros);
//  - cópia para o destino em .part + rename + verificação de tamanho;
//  - retenção opcional (manter os N mais recentes em cada destino);
//  - o Docker, se foi parado, volta a subir SEMPRE (finally).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { ZipArchive } from 'archiver';
import { startRun, acquireLock, stamp } from '../runs.js';

/** Lista os ficheiros de cada item: [{abs, nome (no zip), size, mtime}] */
export function recolher(ctx, itens, avisar) {
	const out = [];
	for (const it of itens) {
		const origem = it.origem;
		const destino = (it.destino || '').replace(/\\/g, '/').replace(/\/+$/, '');
		const excluir = new Set(it.excluir || []);
		// glob simples só no nome do ficheiro: "*.ini", "logs/*.txt"
		if (/[*?]/.test(path.basename(origem))) {
			const dir = ctx.abs(path.dirname(origem) === '.' ? '.' : path.dirname(origem));
			const rx = new RegExp('^' + path.basename(origem).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
			let ents = [];
			try {
				ents = fs.readdirSync(dir, { withFileTypes: true });
			} catch {
				if (!it.opcional) avisar(`origem não existe: ${dir}`);
			}
			for (const e of ents) {
				if (!e.isFile() || !rx.test(e.name)) continue;
				const abs = path.join(dir, e.name);
				const st = fs.statSync(abs);
				out.push({ abs, nome: destino ? `${destino}/${e.name}` : e.name, size: st.size, mtime: Math.floor(st.mtimeMs) });
			}
			continue;
		}
		const abs = ctx.abs(origem);
		let st;
		try {
			st = fs.statSync(abs);
		} catch {
			if (!it.opcional) avisar(`origem não existe: ${abs}`);
			continue;
		}
		if (st.isFile()) {
			out.push({ abs, nome: destino || path.basename(abs), size: st.size, mtime: Math.floor(st.mtimeMs) });
			continue;
		}
		const base = destino || path.basename(abs);
		const walk = (dir, rel) => {
			let ents;
			try {
				ents = fs.readdirSync(dir, { withFileTypes: true });
			} catch (e) {
				avisar(`sem acesso a ${dir}: ${e.code || e.message}`);
				return;
			}
			for (const e of ents) {
				if (excluir.has(e.name)) continue;
				const full = path.join(dir, e.name);
				const r = rel ? `${rel}/${e.name}` : e.name;
				if (e.isDirectory()) walk(full, r);
				else if (e.isFile()) {
					try {
						const s = fs.statSync(full);
						out.push({ abs: full, nome: `${base}/${r}`, size: s.size, mtime: Math.floor(s.mtimeMs) });
					} catch {
						/* desapareceu entretanto */
					}
				}
				// junctions/links simbólicos ficam de fora (como no robocopy /XJ):
				// o .agent/wiring.json guarda o mapa para os repor
			}
		};
		walk(abs, '');
	}
	return out;
}

export function impressaoDigital(ficheiros) {
	const h = crypto.createHash('sha1');
	for (const f of [...ficheiros].sort((a, b) => (a.nome < b.nome ? -1 : 1))) h.update(`${f.nome}\0${f.size}\0${f.mtime}\n`);
	return h.digest('hex');
}

function estadoFile(ctx) {
	return path.join(ctx.dados, 'backup-estado.json');
}
function lerEstado(ctx) {
	try {
		return JSON.parse(fs.readFileSync(estadoFile(ctx), 'utf-8'));
	} catch {
		return {};
	}
}
function gravarEstado(ctx, e) {
	fs.mkdirSync(ctx.dados, { recursive: true });
	fs.writeFileSync(estadoFile(ctx), JSON.stringify(e, null, 2));
}

function correr(cmd, args, opts, log) {
	const r = spawnSync(cmd, args, { encoding: 'utf-8', windowsHide: true, maxBuffer: 64 << 20, ...opts });
	const saida = `${r.stdout || ''}${r.stderr || ''}`.trim();
	if (saida) for (const l of saida.split(/\r?\n/).slice(-40)) log(`    ${l}`);
	return r.status ?? (r.error ? -1 : 0);
}

function gitBash() {
	const c = [
		path.join(process.env.ProgramFiles || 'C:/Program Files', 'Git/bin/bash.exe'),
		path.join(process.env.ProgramW6432 || 'C:/Program Files', 'Git/bin/bash.exe'),
		path.join(process.env.LOCALAPPDATA || '', 'Programs/Git/bin/bash.exe'),
	];
	return c.find((p) => fs.existsSync(p)) || null;
}

const posix = (p) => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);

function docker(ctx, sub, log) {
	const dir = ctx.abs(ctx.cfg.docker?.pasta || ctx.cfg.backup.composeDir);
	log(`[docker] docker compose ${sub} (${dir})`);
	const code = correr('docker', ['compose', ...(sub === 'up' ? ['up', '-d'] : ['down'])], { cwd: dir }, log);
	if (code !== 0) log(`[AVISO] docker compose ${sub} devolveu ${code}`);
	return code === 0;
}

/** Espelho git de uma pasta (o .agent): robocopy /MIR + commit local + push se houver remote. */
function gitEspelho(ctx, ge, log, simular) {
	const origem = ctx.abs(ge.origem);
	const destino = ctx.abs(ge.destino);
	if (!fs.existsSync(origem)) {
		log(`[AVISO] espelho git: origem não existe ${origem}`);
		return;
	}
	if (simular) {
		log(`[simular] espelho ${origem} -> ${destino} (commit "backup <data>")`);
		return;
	}
	fs.mkdirSync(destino, { recursive: true });
	if (!fs.existsSync(path.join(destino, '.git'))) {
		correr('git', ['init'], { cwd: destino }, log);
		fs.writeFileSync(path.join(destino, '.gitignore'), 'node_modules/\n*.db\n*.sqlite\n*.log\n');
	}
	const xd = ge.excluir || [];
	if (process.platform === 'win32') {
		const code = correr('robocopy', [origem, destino, '/MIR', '/XJ', '/XD', ...xd, '/NDL', '/NFL', '/NJH', '/NJS', '/NP'], {}, log);
		if (code >= 8) log(`[AVISO] robocopy devolveu ${code}`);
	} else {
		correr('rsync', ['-a', '--delete', ...xd.flatMap((x) => ['--exclude', x]), origem + '/', destino + '/'], {}, log);
	}
	const st = spawnSync('git', ['status', '--porcelain'], { cwd: destino, encoding: 'utf-8', windowsHide: true });
	if (!st.stdout.trim()) {
		log('[OK] espelho git sem alterações');
		return;
	}
	correr('git', ['add', '-A'], { cwd: destino }, () => {});
	const msg = `backup ${stamp()}`;
	if (correr('git', ['-c', 'user.name=backup', '-c', 'user.email=backup@local', 'commit', '-q', '-m', msg], { cwd: destino }, log) === 0) {
		log(`[OK] espelho git: ${msg}`);
		const remotes = spawnSync('git', ['remote'], { cwd: destino, encoding: 'utf-8', windowsHide: true }).stdout.trim();
		if (remotes) log(correr('git', ['push', '-q'], { cwd: destino }, log) === 0 ? '[OK] push concluído' : '[AVISO] git push falhou');
	}
}

function validarDump(d) {
	if (!/^[A-Za-z0-9_.-]+$/.test(d.container || '')) throw new Error('dumpBd.container inválido');
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(d.envSenha || '')) throw new Error('dumpBd.envSenha inválido');
	if (d.utilizador && !/^[A-Za-z0-9_]+$/.test(d.utilizador)) throw new Error('dumpBd.utilizador inválido');
	for (const b of d.bases || []) if (!/^[A-Za-z0-9_$]+$/.test(b)) throw new Error(`dumpBd.bases: nome inválido ${b}`);
}

/** O container está a correr? (sem ele o dump falharia e levaria o backup todo atrás) */
function containerAtivo(container) {
	const r = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', container], { encoding: 'utf-8', windowsHide: true, timeout: 20000 });
	return r.status === 0 && r.stdout.trim() === 'true';
}

/** Stream do mariadb-dump dentro do container. A senha fica no container (variável de ambiente dele). */
function streamDump(d) {
	validarDump(d);
	const bases = d.bases?.length ? `--databases ${d.bases.join(' ')}` : '--all-databases';
	const sh = `mariadb-dump -u${d.utilizador || 'root'} -p"$${d.envSenha}" --single-transaction --quick --routines --events --triggers ${bases}`;
	const p = spawn('docker', ['exec', d.container, 'sh', '-c', sh], { windowsHide: true });
	let erro = '';
	p.stderr.on('data', (b) => (erro += b));
	const fim = new Promise((res) => p.on('close', (code) => res({ code, erro: erro.trim() })));
	return { stdout: p.stdout, fim };
}

async function criarZip(destinoZip, ficheiros, dump, log) {
	fs.mkdirSync(path.dirname(destinoZip), { recursive: true });
	const part = destinoZip + '.part';
	const out = fs.createWriteStream(part);
	const zip = new ZipArchive({ zlib: { level: 5 } });
	const avisos = [];
	zip.on('warning', (e) => avisos.push(e.message));
	const fechado = new Promise((res, rej) => {
		out.on('close', res);
		zip.on('error', rej);
		out.on('error', rej);
	});
	zip.pipe(out);
	try {
		for (const f of ficheiros) zip.file(f.abs, { name: f.nome, date: new Date(f.mtime) });
		let dumpRes = null;
		if (dump) {
			zip.append(dump.stdout, { name: 'bd/dump.sql' });
			dumpRes = dump.fim;
		}
		await zip.finalize();
		await fechado;
		for (const a of avisos.slice(0, 20)) log(`[AVISO] zip: ${a}`);
		if (dumpRes) {
			const r = await dumpRes;
			if (r.code !== 0) throw new Error(`mariadb-dump falhou (código ${r.code}): ${r.erro.replace(/-p\S+/g, '-p***').slice(0, 300)}`);
			log('[OK] dump da BD incluído em bd/dump.sql');
		}
	} catch (e) {
		// um zip parcial não pode ficar a parecer um backup
		zip.abort();
		out.destroy();
		fs.rmSync(part, { force: true });
		throw e;
	}
	fs.renameSync(part, destinoZip);
	return fs.statSync(destinoZip).size;
}

function copiarVerificado(origem, destDir, nome) {
	fs.mkdirSync(destDir, { recursive: true });
	const final = path.join(destDir, nome);
	const part = final + '.part';
	fs.copyFileSync(origem, part);
	const a = fs.statSync(origem).size;
	const b = fs.statSync(part).size;
	if (a !== b || b === 0) {
		fs.rmSync(part, { force: true });
		throw new Error(`tamanho no destino (${b}) difere do original (${a})`);
	}
	fs.renameSync(part, final);
	return b;
}

function aplicarRetencao(destDir, prefixo, manter, log) {
	if (!manter) return;
	const rx = new RegExp(`^${prefixo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_\\d{8}_\\d{6}(_\\w+)?\\.zip$`);
	const zips = fs.readdirSync(destDir).filter((n) => rx.test(n)).sort();
	for (const n of zips.slice(0, Math.max(0, zips.length - manter))) {
		fs.rmSync(path.join(destDir, n), { force: true });
		log(`[retenção] apagado ${n} (manter ${manter})`);
	}
}

/**
 * @param {{modo?:'rapido'|'completo', simular?:boolean, quiet?:boolean}} opts
 * @returns {Promise<{estado:string, [k:string]:any}>}
 */
export async function runBackup(ctx, { modo = 'rapido', simular = false, quiet = false, semSync = false, semPreflight = false } = {}) {
	const b = ctx.cfg.backup;
	if (!b.modos[modo]) throw new Error(`modo de backup desconhecido: ${modo} (existem: ${Object.keys(b.modos).join(', ')})`);
	// -NoSync / -NoPreflight do BACKUP.bat antigo continuam a funcionar
	const m = { ...b.modos[modo], ...(semSync ? { sync: false } : {}), ...(semPreflight ? { preflight: false } : {}) };
	const run = startRun(ctx.dados, `backup-${modo}`, { quiet });
	const log = run.log;
	const unlock = simular ? () => {} : acquireLock(ctx.dados, 'backup');
	if (!unlock) {
		log('[AVISO] já há um backup a correr — este foi ignorado.');
		return run.end('ocupado');
	}
	let dockerParado = false;
	const avisos = [];
	const avisar = (s) => {
		avisos.push(s);
		log(`[AVISO] ${s}`);
	};
	try {
		log(`== backup ${modo}${simular ? ' (simulação: nada é escrito)' : ''} · ${ctx.cfg.projeto}`);

		// [1] pré-flight — nunca bloqueia
		if (m.preflight && b.preflight.ativo && b.preflight.comando) {
			log(`[1] pré-flight: ${b.preflight.comando}`);
			if (!simular) {
				const code = correr(b.preflight.comando, [], { shell: true, cwd: ctx.abs(b.preflight.cwd || '.') }, log);
				if (code !== 0) avisar(`pré-flight sinalizou problemas (código ${code}) — backup continua`);
			}
		} else log('[1] pré-flight: não neste modo');

		// [2] sincronização para as outras máquinas — nunca bloqueia
		if (m.sync && b.sync.ativo && b.sync.script) {
			const bash = gitBash();
			const script = ctx.abs(b.sync.script);
			if (!bash || !fs.existsSync(script)) avisar('git-bash ou script de sincronização não encontrado — passo ignorado');
			else {
				log(`[2] sincronização: ${script}`);
				if (!simular) {
					const code = correr(bash, ['-lc', `bash '${posix(script)}'`], { env: { ...process.env, ...(b.sync.env || {}) } }, log);
					if (code !== 0) avisar(`sincronização devolveu ${code}`);
				}
			}
		} else log('[2] sincronização: não neste modo');

		// [3] espelho git (versiona o .agent fora do repo)
		if (m.gitEspelho && b.gitEspelho.ativo) {
			log('[3] espelho git');
			gitEspelho(ctx, b.gitEspelho, log, simular);
		} else log('[3] espelho git: não neste modo');

		// [4] recolher ficheiros + impressão digital
		const ficheiros = recolher(ctx, b.itens, avisar);
		const bytes = ficheiros.reduce((s, f) => s + f.size, 0);
		const digital = impressaoDigital(ficheiros);
		let comDump = !!(m.dumpBd && b.dumpBd.ativo);
		if (comDump) {
			validarDump(b.dumpBd);
			if (!simular && !containerAtivo(b.dumpBd.container)) {
				// os ficheiros continuam a ser guardados; só o dump fica para a próxima
				avisar(`container ${b.dumpBd.container} parado: backup segue sem o dump da BD`);
				comDump = false;
			}
		}
		log(`[4] ${ficheiros.length} ficheiros, ${(bytes / 1048576).toFixed(1)} MB${comDump ? ' + dump da BD' : ''}`);

		const estado = lerEstado(ctx);
		if (b.saltarSemAlteracoes && !comDump && estado.ultimoOk?.digital === digital) {
			log(`[OK] nada mudou desde o último backup (${estado.ultimoOk.quando}) — zip não gerado.`);
			return run.end('sem-alteracoes', { ficheiros: ficheiros.length, avisos });
		}
		if (simular) {
			for (const d of b.destinos) log(`[simular] zip -> ${d}`);
			return run.end('simulado', { ficheiros: ficheiros.length, bytes, avisos });
		}

		// [5] Docker (opcional)
		if (b.pararDocker) dockerParado = docker(ctx, 'down', log) || true;

		// [6] zip
		const nome = `${b.nome}_${stamp()}.zip`;
		const local = path.join(ctx.abs(b.local), nome);
		log(`[5] a criar ${local}`);
		const dump = comDump ? streamDump(b.dumpBd) : null;
		const tamanho = await criarZip(local, ficheiros, dump, log);
		log(`[OK] zip: ${(tamanho / 1048576).toFixed(1)} MB`);

		if (dockerParado) {
			docker(ctx, 'up', log);
			dockerParado = false;
		}

		// [7] destinos
		const enviados = [];
		for (const d of b.destinos) {
			const dir = ctx.abs(d);
			try {
				copiarVerificado(local, dir, nome);
				enviados.push(dir);
				log(`[OK] enviado para ${dir}`);
				aplicarRetencao(dir, b.nome, b.manter, log);
			} catch (e) {
				avisar(`envio para ${dir} falhou: ${e.message} (zip local mantido em ${local})`);
			}
		}
		const todos = b.destinos.length > 0 && enviados.length === b.destinos.length;
		if (todos) fs.rmSync(local, { force: true });
		else if (!b.destinos.length) aplicarRetencao(path.dirname(local), b.nome, b.manter, log);

		const ok = !b.destinos.length || enviados.length > 0;
		if (ok) gravarEstado(ctx, { ...estado, ultimoOk: { quando: new Date().toISOString(), digital, nome, modo } });
		log(ok ? `== backup concluído: ${nome}` : '== backup FALHOU: nenhum destino recebeu o zip');
		return run.end(ok ? 'ok' : 'erro', { nome, tamanho, enviados, localMantido: !todos ? local : null, ficheiros: ficheiros.length, avisos });
	} catch (e) {
		log(`[ERRO] ${e.message}`);
		return run.end('erro', { erro: e.message, avisos });
	} finally {
		if (dockerParado) docker(ctx, 'up', log);
		unlock();
	}
}
