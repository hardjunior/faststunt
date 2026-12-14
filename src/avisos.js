// Avisos dentro do processo do painel: "algo mudou em X".
//
// Os módulos que já sabem quando algo muda (ferramentas, Docker, agendamento)
// chamam avisar(tipo); o canal de eventos do painel (ui/eventos.js) passa o aviso
// às páginas ligadas, que vão buscar os dados pelas rotas de sempre.
// Fora do painel (CLI) ninguém está à escuta e avisar() não faz nada.
import { EventEmitter } from 'node:events';

export const avisos = new EventEmitter();
avisos.setMaxListeners(50);

/** tipo: 'git' | 'ia' | 'runs' | 'ferramentas' | 'tarefas' | 'docker' | 'docker-vivo' */
export function avisar(tipo, dados) {
	avisos.emit('aviso', { tipo, dados });
}
