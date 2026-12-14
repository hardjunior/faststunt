// Docker "ao vivo": um único "docker events" aberto que avisa quando um contentor
// do projeto arranca, pára ou muda de saúde. Desligado por omissão; liga-se na
// página Docker e mostra o que está a gastar (memória do processo, eventos, tempo).
//
// Desliga-se sozinho: ao fechar o painel (o processo acaba), quando não há nenhuma
// página ligada durante 15 minutos, ou quando o Docker pára (o "docker events" sai).
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const EVENTOS = ['create', 'start', 'restart', 'stop', 'die', 'kill', 'pause', 'unpause', 'destroy', 'health_status'];
const AMOSTRA_MS = 10000; // memória do painel e CPU: o Node mede-se a si próprio
const AMOSTRA_DOCKER = 3; // memória do "docker events": uma consulta ao sistema a cada 3 amostras (30 s)
const MAX_AMOSTRAS = 60; // 10 minutos
export const SEM_PAGINAS_MS = 15 * 60 * 1000;

const vazio = () => ({ ligado: false, filho: null, pasta: null, desde: null, eventos: 0, amostras: [], memDocker: null, n: 0, cpuAnt: null, tAnt: 0, relogio: null, fecho: null, resumo: null });
let st = vazio();
let aoMudar = () => {};

/** Argumentos do "docker events" (puros, testados). */
export function argsEventos() {
	return ['events', '--format', '{{json .}}', '--filter', 'type=container', ...EVENTOS.flatMap((e) => ['--filter', `event=${e}`])];
}

const norm = (p) => path.resolve(String(p || '')).replace(/[\\/]+$/, '').toLowerCase();

/** Uma linha do "docker events": devolve { servico, acao } se for um contentor desta pasta, senão null. */
export function lerEvento(linha, pasta) {
	let e;
	try {
		e = JSON.parse(linha);
	} catch {
		return null;
	}
	const at = e?.Actor?.Attributes || {};
	const dir = at['com.docker.compose.project.working_dir'];
	if (!dir || norm(dir) !== norm(pasta)) return null;
	return { servico: at['com.docker.compose.service'] || at.name || '?', acao: String(e.Action || e.status || '').replace(/^exec_.*/, 'exec') };
}

/** Memória (bytes) de um processo, sem shell. Windows: tasklist; Linux: /proc. */
function memoriaDe(pid) {
	return new Promise((resolve) => {
		if (!pid) return resolve(null);
		if (process.platform === 'linux') {
			try {
				const m = /VmRSS:\s+(\d+)\s*kB/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf-8'));
				return resolve(m ? Number(m[1]) * 1024 : null);
			} catch {
				return resolve(null);
			}
		}
		if (process.platform !== 'win32') return resolve(null);
		execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000 }, (e, out) => {
			const campos = String(out || '').match(/"([^"]*)"/g) || [];
			const kb = Number(String(campos[4] || '').replace(/\D/g, ''));
			resolve(!e && kb ? kb * 1024 : null);
		});
	});
}

function amostrar() {
	const agora = Date.now();
	const cpu = process.cpuUsage();
	const usado = st.cpuAnt ? cpu.user - st.cpuAnt.user + (cpu.system - st.cpuAnt.system) : 0;
	const cpuPct = st.tAnt ? Math.round((usado / 1000 / (agora - st.tAnt)) * 1000) / 10 : 0;
	st.cpuAnt = cpu;
	st.tAnt = agora;
	const juntar = () => {
		st.amostras.push({ t: agora, painel: process.memoryUsage().rss, docker: st.memDocker, cpu: cpuPct, eventos: st.eventos });
		if (st.amostras.length > MAX_AMOSTRAS) st.amostras.shift();
		aoMudar('docker-vivo', estadoVivo());
	};
	if (st.n++ % AMOSTRA_DOCKER === 0)
		memoriaDe(st.filho?.pid).then((m) => {
			if (!st.ligado) return;
			st.memDocker = m;
			juntar();
		});
	else juntar();
}

/** O que a página mostra: ligado, desde quando, eventos, amostras dos últimos 10 min e o resumo da última vez. */
export function estadoVivo() {
	return { ligado: st.ligado, desde: st.desde, eventos: st.eventos, memDocker: st.memDocker, amostras: st.amostras, resumo: st.resumo };
}

/** Liga o acompanhamento. aoEvento(tipo, dados) recebe 'docker' (um contentor mudou) e 'docker-vivo' (o gasto). */
export function ligar(pasta, aoEvento) {
	if (st.ligado) return estadoVivo();
	aoMudar = aoEvento || (() => {});
	const filho = spawn('docker', argsEventos(), { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
	st = { ...vazio(), ligado: true, filho, pasta, desde: new Date().toISOString(), resumo: st.resumo };
	let resto = '';
	filho.stdout.on('data', (b) => {
		resto += b.toString('utf-8');
		const ls = resto.split(/\r?\n/);
		resto = ls.pop();
		for (const l of ls) {
			const ev = lerEvento(l, pasta);
			if (!ev) continue;
			st.eventos++;
			aoMudar('docker', ev);
		}
	});
	filho.stderr.on('data', () => {});
	filho.on('error', (e) => desligar(e.code === 'ENOENT' ? 'o comando docker não está instalado' : e.message));
	filho.on('close', () => st.filho === filho && desligar('o Docker parou'));
	amostrar();
	st.relogio = setInterval(amostrar, AMOSTRA_MS);
	st.relogio.unref();
	aoMudar('docker-vivo', estadoVivo());
	return estadoVivo();
}

/** Desliga e guarda o resumo (tempo ligado, eventos, memória máxima). */
export function desligar(motivo = 'desligado na página') {
	if (!st.ligado) return estadoVivo();
	const { filho } = st;
	clearInterval(st.relogio);
	clearTimeout(st.fecho);
	const mems = st.amostras.map((a) => a.docker).filter(Boolean);
	const resumo = { motivo, desde: st.desde, ate: new Date().toISOString(), duracaoMs: Date.now() - new Date(st.desde).getTime(), eventos: st.eventos, memDockerMax: mems.length ? Math.max(...mems) : null };
	st = { ...vazio(), resumo };
	try {
		filho?.kill();
	} catch {
		/* já tinha saído */
	}
	aoMudar('docker-vivo', estadoVivo());
	aoMudar('docker', null);
	return estadoVivo();
}

/** O canal de eventos avisa quando a última página se desliga ou volta uma. */
export function semPaginas() {
	if (!st.ligado || st.fecho) return;
	st.fecho = setTimeout(() => desligar('15 minutos sem o painel aberto'), SEM_PAGINAS_MS);
	st.fecho.unref();
}

export function comPaginas() {
	clearTimeout(st.fecho);
	st.fecho = null;
}
