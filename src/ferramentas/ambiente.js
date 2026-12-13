// `faststunt ambiente`: o ambiente de desenvolvimento está de pé?
//   --container <nome>  (repete) o container existe, está a correr e, se tiver healthcheck, está saudável
//   --url <endereço>    (repete) responde com um código abaixo de 500
// Termina com 0 se tudo estiver bem, 1 se houver algo em baixo, 2 se não houver nada para verificar.
import { execFile } from 'node:child_process';

function docker(args) {
	return new Promise((resolve) => {
		execFile('docker', args, { windowsHide: true, timeout: 20000 }, (e, out, err) => resolve({ ok: !e, out: String(out || '').trim(), err: String(err || e?.message || '').trim(), enoent: e?.code === 'ENOENT' }));
	});
}

async function container(nome) {
	const r = await docker(['inspect', '-f', '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}', nome]);
	if (r.enoent) return { ok: false, txt: 'o docker não está no PATH' };
	if (!r.ok) return { ok: false, txt: /No such object/i.test(r.err) ? 'não existe' : r.err.split('\n')[0] || 'o Docker não respondeu (está a correr?)' };
	const [estado, saude] = r.out.split('|');
	if (estado !== 'running') return { ok: false, txt: `parado (${estado})` };
	if (saude && saude !== 'healthy') return { ok: false, txt: `a correr, saúde: ${saude}` };
	return { ok: true, txt: saude ? 'a correr, saudável' : 'a correr' };
}

async function endereco(u) {
	const t0 = Date.now();
	try {
		const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
		const ms = Date.now() - t0;
		return { ok: r.status < 500, txt: `${r.status} em ${ms} ms` };
	} catch (e) {
		return { ok: false, txt: e.name === 'TimeoutError' ? 'sem resposta em 15 s' : e.cause?.code || e.message };
	}
}

export async function ambiente({ containers = [], urls = [], log = console.log } = {}) {
	if (!containers.length && !urls.length) {
		log('Nada para verificar: usa --container <nome> e/ou --url <endereço>.');
		return 2;
	}
	const res = await Promise.all([...containers.map(async (c) => ['container', c, await container(c)]), ...urls.map(async (u) => ['site', u, await endereco(u)])]);
	for (const [tipo, nome, r] of res) log(`${r.ok ? '✓' : '✗'} ${tipo} ${nome}: ${r.txt}`);
	const maus = res.filter(([, , r]) => !r.ok).length;
	log('');
	log(maus ? `${maus} de ${res.length} por pôr de pé` : `Ambiente de pé: ${res.length} de ${res.length}`);
	return maus ? 1 : 0;
}
