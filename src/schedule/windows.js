// Agendamento no Agendador de Tarefas do Windows (sobrevive a reinícios e não
// precisa de nenhuma janela aberta). Cada tarefa é criada a partir de XML
// para ligar opções que o "schtasks /SC" não dá:
//   - StartWhenAvailable: se o PC estava desligado à hora, corre quando ligar;
//   - corre também com bateria; nunca duas instâncias ao mesmo tempo;
//   - lançador .vbs: sem janela de consola a piscar.
// Corre com a sessão do utilizador (InteractiveToken): sem pedir senha e com
// acesso às mesmas unidades (ex.: G: do Google Drive).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TAREFAS = {
	backupRapido: { args: ['backup', '--modo', 'rapido', '--silencioso'], titulo: 'Backup rápido' },
	backupCompleto: { args: ['backup', '--modo', 'completo', '--silencioso'], titulo: 'Backup completo' },
	indexar: { args: ['indexar', '--silencioso'], titulo: 'Indexação RAG' },
};

const DIAS = { seg: 'Monday', ter: 'Tuesday', qua: 'Wednesday', qui: 'Thursday', sex: 'Friday', sab: 'Saturday', dom: 'Sunday' };

function nomeTarefa(ctx, chave) {
	const proj = String(ctx.cfg.projeto).replace(/[^\w-]/g, '_');
	return `faststunt\\${proj}-${chave}`;
}

function binPath() {
	return fileURLToPath(new URL('../../bin/faststunt.js', import.meta.url));
}

export function descrever(ag) {
	if (!ag?.ativo) return 'desligada';
	if (ag.tipo === 'horas') return `a cada ${ag.intervaloHoras} h a partir das ${ag.hora}`;
	if (ag.tipo === 'semanal') return `às ${ag.hora} em ${(ag.dias || []).join(', ') || '(sem dias)'}`;
	return `todos os dias às ${ag.hora}`;
}

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function gerarXml(ag, vbs, descricao) {
	const hoje = new Date();
	const p = (n) => String(n).padStart(2, '0');
	const inicio = `${hoje.getFullYear()}-${p(hoje.getMonth() + 1)}-${p(hoje.getDate())}T${ag.hora || '00:00'}:00`;
	let trigger;
	if (ag.tipo === 'semanal') {
		const dias = (ag.dias || []).map((d) => DIAS[d]).filter(Boolean);
		if (!dias.length) throw new Error('agendamento semanal sem dias');
		trigger = `<CalendarTrigger><StartBoundary>${inicio}</StartBoundary><Enabled>true</Enabled><ScheduleByWeek><WeeksInterval>1</WeeksInterval><DaysOfWeek>${dias.map((d) => `<${d} />`).join('')}</DaysOfWeek></ScheduleByWeek></CalendarTrigger>`;
	} else {
		const rep = ag.tipo === 'horas' ? `<Repetition><Interval>PT${ag.intervaloHoras}H</Interval><Duration>P1D</Duration><StopAtDurationEnd>false</StopAtDurationEnd></Repetition>` : '';
		trigger = `<CalendarTrigger>${rep}<StartBoundary>${inicio}</StartBoundary><Enabled>true</Enabled><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger>`;
	}
	return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>${xmlEsc(descricao)}</Description><Author>faststunt</Author></RegistrationInfo>
  <Triggers>${trigger}</Triggers>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <ExecutionTimeLimit>PT4H</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>wscript.exe</Command><Arguments>"${xmlEsc(vbs)}"</Arguments></Exec></Actions>
</Task>`;
}

function escreverLancador(ctx, chave) {
	const dir = path.join(ctx.dados, 'tarefas');
	fs.mkdirSync(dir, { recursive: true });
	const vbs = path.join(dir, `${chave}.vbs`);
	const q = (s) => `""${s}""`; // aspas dentro de uma string VBScript
	const cmd = [q(process.execPath), q(binPath()), ...TAREFAS[chave].args, '--config', q(ctx.file)].join(' ');
	// Run(..., 0, False): janela escondida, não espera
	fs.writeFileSync(vbs, `' gerado pelo faststunt - nao editar\r\nCreateObject("WScript.Shell").Run "${cmd}", 0, False\r\n`, 'latin1');
	return vbs;
}

/** O que seria criado (sem tocar no sistema). */
export function planear(ctx) {
	return Object.keys(TAREFAS).map((k) => {
		const ag = ctx.cfg.agendamento[k] || { ativo: false };
		return {
			chave: k,
			tarefa: nomeTarefa(ctx, k),
			titulo: TAREFAS[k].titulo,
			ativo: !!ag.ativo,
			descricao: descrever(ag),
			comando: `faststunt ${TAREFAS[k].args.join(' ')}`,
		};
	});
}

function schtasks(args) {
	const r = spawnSync('schtasks', args, { encoding: 'utf-8', windowsHide: true });
	return { ok: r.status === 0, saida: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}

/** Cria/atualiza as tarefas ligadas e remove as desligadas. */
export function aplicar(ctx) {
	if (process.platform !== 'win32') throw new Error('agendamento só implementado para Windows');
	const res = [];
	for (const p of planear(ctx)) {
		if (!p.ativo) {
			const r = schtasks(['/Delete', '/TN', p.tarefa, '/F']);
			res.push({ tarefa: p.tarefa, acao: 'remover', ok: true, existia: r.ok });
			continue;
		}
		try {
			const vbs = escreverLancador(ctx, p.chave);
			const xml = gerarXml(ctx.cfg.agendamento[p.chave], vbs, `${p.titulo} (${ctx.cfg.projeto}) — ${p.descricao}`);
			const tmp = path.join(os.tmpdir(), `faststunt-${process.pid}-${p.chave}.xml`);
			fs.writeFileSync(tmp, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]));
			const r = schtasks(['/Create', '/TN', p.tarefa, '/XML', tmp, '/F']);
			fs.rmSync(tmp, { force: true });
			res.push({ tarefa: p.tarefa, acao: 'criar', ok: r.ok, erro: r.ok ? null : r.saida });
		} catch (e) {
			res.push({ tarefa: p.tarefa, acao: 'criar', ok: false, erro: e.message });
		}
	}
	esquecerLista();
	return res;
}

export function removerTodas(ctx) {
	const r = planear(ctx).map((p) => ({ tarefa: p.tarefa, ok: schtasks(['/Delete', '/TN', p.tarefa, '/F']).ok }));
	esquecerLista();
	return r;
}

// ------------------------------------------------------------------ lista do Agendador (uma só consulta)
// "schtasks /Query /V" traz todas as tarefas de uma vez (~3 s): corre sem bloquear o
// servidor, e o resultado fica guardado até se aplicar ou correr uma tarefa, até uma
// execução acabar (o canal de avisos chama esquecerLista) ou, no máximo, 10 minutos.
const LISTA_MAX_MS = 10 * 60 * 1000;
let lista = { t: 0, promessa: null, linhas: null };

export function esquecerLista() {
	lista = { t: 0, promessa: null, linhas: null };
}

/** Todas as linhas do Agendador, já separadas em colunas (Windows; noutros sistemas, []). */
export function listaTarefas() {
	if (process.platform !== 'win32') return Promise.resolve([]);
	if (lista.linhas && Date.now() - lista.t < LISTA_MAX_MS) return Promise.resolve(lista.linhas);
	if (lista.promessa) return lista.promessa;
	const promessa = new Promise((resolve) => {
		execFile('schtasks', ['/Query', '/FO', 'CSV', '/V', '/NH'], { encoding: 'latin1', windowsHide: true, maxBuffer: 64 << 20, timeout: 20000 }, (_e, out) => {
			const linhas = String(out || '')
				.split(/\r?\n/)
				.filter((l) => l.startsWith('"'))
				.map(linhaCsv);
			if (lista.promessa === promessa) lista = { t: Date.now(), promessa: null, linhas };
			resolve(linhas);
		});
	});
	lista.promessa = promessa;
	return promessa;
}

/** Estado no Windows: existe? próxima execução? (colunas do /V: 1 nome, 2 próxima, 3 estado, 5 última, 6 resultado) */
export async function estadoTarefas(ctx) {
	const linhas = await listaTarefas();
	return planear(ctx).map((p) => {
		const c = linhas.find((l) => (l[1] || '').replace(/^\\/, '').toLowerCase() === p.tarefa.toLowerCase());
		if (!c) return { ...p, instalada: false };
		return { ...p, instalada: true, proxima: c[2] || null, estadoWindows: c[3] || null };
	});
}

function linhaCsv(l) {
	const out = [];
	let cur = '';
	let q = false;
	for (let i = 0; i < l.length; i++) {
		const c = l[i];
		if (q) {
			if (c === '"' && l[i + 1] === '"') (cur += '"'), i++;
			else if (c === '"') q = false;
			else cur += c;
		} else if (c === '"') q = true;
		else if (c === ',') out.push(cur), (cur = '');
		else cur += c;
	}
	out.push(cur);
	return out;
}

/**
 * Tarefas do Windows criadas fora do faststunt que correm algo da pasta do
 * projeto (ex.: um "Backup" antigo que chama o BACKUP.bat) — para a página
 * mostrar tudo o que está agendado e evitar duplicados.
 */
export async function tarefasExternas(ctx) {
	if (process.platform !== 'win32') return [];
	const raiz = ctx.raiz.toLowerCase();
	const vistas = new Map();
	for (const c of await listaTarefas()) {
		const nome = c[1] || '';
		const acao = c[8] || '';
		if (!nome || nome.toLowerCase().startsWith('\\faststunt\\') || !acao.toLowerCase().includes(raiz)) continue;
		if (!vistas.has(nome)) vistas.set(nome, { tarefa: nome.replace(/^\\/, ''), proxima: c[2] || null, estadoWindows: c[3] || null, ultima: c[5] || null, resultado: c[6] || null, acao });
	}
	return [...vistas.values()];
}

export function correrAgora(ctx, chave) {
	esquecerLista();
	return schtasks(['/Run', '/TN', nomeTarefa(ctx, chave)]);
}
