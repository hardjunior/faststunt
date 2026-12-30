// Página "Segurança": o que alguém de fora (ou de dentro) podia tentar, visto no código,
// nas rotas, na pasta pública e nas defesas do servidor. Só lê ficheiros do projeto.
//
// Cada achado é uma pista a confirmar, com o que pode acontecer, como confirmar e como
// corrigir. Uma senha encontrada nunca é mostrada nem guardada: só o ficheiro e a linha.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { seguirPedido } from './fluxo.js';

/** Os riscos, pela ordem em que se devem tratar. */
export const RISCOS = {
	injecao: { nome: 'Injeção', pergunta: 'Alguém consegue pôr comandos seus na base de dados ou no servidor?', perigo: 'Com SQL injection lê-se, altera-se ou apaga-se a base de dados toda a partir de um campo ou de um endereço.' },
	acesso: { nome: 'Entrar sem autorização', pergunta: 'Há endereços que se abrem sem sessão ou sem o nível certo?', perigo: 'Quem souber ou adivinhar o endereço vê dados, ou grava, sem ter permissão.' },
	donos: { nome: 'Dados de outras pessoas', pergunta: 'Trocar o número no endereço mostra os dados de outro?', perigo: 'Uma pessoa com sessão normal muda o código no pedido e chega a registos que não são seus.' },
	ficheiros: { nome: 'Ficheiros expostos', pergunta: 'Dá para abrir, descarregar ou enviar ficheiros que não devia?', perigo: 'Descarregam-se cópias da base de dados ou configurações, ou envia-se um ficheiro que corre no servidor.' },
	segredos: { nome: 'Senhas no código', pergunta: 'Há senhas ou chaves escritas nos ficheiros do projeto?', perigo: 'Quem vir o código (repositório, cópia de segurança, computador de alguém) fica com a senha.' },
	browser: { nome: 'Ataques pelo browser', pergunta: 'Um link ou uma página armadilhada consegue agir em nome de quem está ligado?', perigo: 'Rouba-se a sessão, mostra-se conteúdo falso ou grava-se sem a pessoa saber (XSS, CSRF e links que desviam).' },
	robos: { nome: 'Robôs e IA', pergunta: 'Robôs e IA conseguem recolher as páginas ou tentar senhas sem parar?', perigo: 'Copiam-se dados em massa, experimentam-se senhas aos milhares e o servidor fica lento.' },
	defesas: { nome: 'Defesas do servidor', pergunta: 'As proteções que o servidor e o browser oferecem estão ligadas?', perigo: 'Não abrem a porta sozinhas, mas sem elas um ataque pequeno torna-se grande.' },
};

// tipo -> [risco, gravidade, grupo, o que é, como confirmar, como corrigir, exemplo?]
const T = {
	sql: ['injecao', 'alta', 'Dados do pedido dentro do SQL', 'Um valor que vem do pedido é colado ao texto da consulta. Quem o enviar pode acabar a consulta e escrever outra.', 'Seguir o valor desde o pedido até à consulta. Se não passar por uma lista de valores aceites nem por uma conversão para número, é mesmo uma injeção.', 'Pôr o valor num parâmetro. Nomes de colunas e tabelas não cabem em parâmetros: escolhê-los de uma lista fixa.', "Mal:  find(\"nome = '{$nome}'\")\nBem:  find(\"nome = :nome\", \"nome=\" . urlencode($nome))\nColuna: if (!in_array($coluna, ['nome', 'data'], true)) recusar"],
	comando: ['injecao', 'alta', 'Dados do pedido num comando do servidor', 'Um valor do pedido chega a um comando que corre no servidor.', 'Ver se o valor pode ter espaços, «;» ou «&».', 'Não construir comandos com texto do pedido. Se for inevitável, escapeshellarg() em cada valor.', "Mal:  shell_exec(\"convert $nome\")\nBem:  shell_exec('convert ' . escapeshellarg($nome))"],
	codigo: ['injecao', 'alta', 'Dados do pedido tratados como código', 'eval, assert, extract ou unserialize recebem um valor do pedido: podem criar objetos, trocar variáveis ou correr código.', 'Ver se o valor vem mesmo de fora sem uma lista de valores aceites.', 'Trocar unserialize por json_decode; tirar eval e extract.'],
	ssrf: ['injecao', 'media', 'O servidor abre um endereço que vem do pedido', 'O pedido escolhe a que endereço o servidor se liga: serve para chegar a máquinas internas.', 'Ver se o servidor de destino é fixo ou se vem do pedido.', 'Aceitar só servidores de uma lista fixa.'],
	ficheiro: ['ficheiros', 'alta', 'O pedido escolhe o ficheiro', 'O nome de um ficheiro vem do pedido. Com «../» pode-se sair da pasta e chegar a outros ficheiros.', 'Experimentar, no ambiente de testes, um nome com «../» e ver se sai da pasta.', 'Usar só o nome (basename) e confirmar com realpath() que o resultado fica dentro da pasta certa.', "$f = realpath($pasta . '/' . basename($nome));\nif (!$f || !str_starts_with($f, realpath($pasta) . DIRECTORY_SEPARATOR)) recusar"],
	upload: ['ficheiros', 'media', 'Envio de ficheiros sem ver o tipo', 'Um ficheiro enviado é guardado e, neste método, não se vê a confirmação do tipo.', 'Ver se o tipo é confirmado noutro sítio e se a pasta de destino corre PHP.', 'Aceitar só extensões de uma lista, confirmar o conteúdo com finfo e guardar fora da pasta pública, com nome novo.'],
	exposto: ['ficheiros', 'alta', 'Ficheiros que não deviam estar na pasta pública', 'Está dentro da pasta que o servidor mostra a todos, e não se encontrou uma regra que o bloqueie.', 'Abrir o endereço do ficheiro no browser, sem sessão.', 'Tirar o ficheiro da pasta pública, ou bloquear esse tipo de ficheiro no servidor.'],
	'php-solto': ['ficheiros', 'media', 'PHP que se abre diretamente', 'Este ficheiro responde pelo seu próprio endereço, sem passar pelas rotas. Não se vê nele uma verificação de sessão.', 'Abrir o endereço sem sessão e ver o que mostra.', 'Passar para uma rota, ou confirmar a sessão logo no início do ficheiro.'],
	listagem: ['ficheiros', 'media', 'As pastas podem mostrar a lista de ficheiros', 'O .htaccess da pasta pública não desliga a listagem de pastas.', 'Abrir no browser uma pasta sem index.', 'Juntar ao .htaccess: Options -Indexes'],
	'le-sem-sessao': ['acesso', 'media', 'Abre-se sem sessão', 'Não se vê nenhuma verificação de sessão neste endereço, nem antes de entrar nem no código, e ele não está na lista dos públicos.', 'Abrir o endereço numa janela privada, sem sessão, e ver se responde com dados.', 'Se não for público de propósito, exigir sessão. Se for, juntar o ficheiro de rotas a diagrama.raias.semSessao, ou marcar «Não é problema» e dizer porquê.'],
	'codigo-cru': ['donos', 'media', 'Procura pelo código que vem no pedido', 'O registo é procurado com o código tal como vem no pedido, e não se vê verificação de nível nem de quem é o dono.', 'Com uma sessão sem privilégios, trocar o código por outro e ver se responde.', 'Procurar pelo código e também pelo dono (ou pela empresa) que está na sessão, e recusar se não bater certo.', "find('id = :id AND empresa = :e', …)  em vez de  findById($pedido['id'])"],
	segredo: ['segredos', 'alta', 'Senha ou chave escrita no código', 'Há um valor que parece uma senha ou uma chave. Por segurança não se mostra aqui.', 'Abrir a linha e ver se é real ou só um exemplo.', 'Passar o valor para um ficheiro de configuração fora do repositório e trocar a senha: a antiga continua no histórico.'],
	'segredo-publico': ['segredos', 'baixa', 'Chave que o browser também vê', 'Uma chave deste tipo costuma ir para o browser. Não é secreta, mas pode ser usada por outros se não tiver limites.', 'Ver, na consola do fornecedor, se a chave só aceita os teus endereços.', 'Limitar a chave aos teus domínios e às funções de que precisas.'],
	'env-git': ['segredos', 'alta', 'Ficheiro de senhas no repositório', 'Este ficheiro costuma ter senhas e está guardado no git.', 'Ver se tem valores reais ou só exemplos.', 'Tirá-lo do git (git rm --cached), juntá-lo ao .gitignore e trocar as senhas que lá estavam.'],
	xss: ['browser', 'media', 'Dados do pedido escritos na página', 'Um valor do pedido é escrito na página sem ser limpo: pode trazer código que corre no browser de quem abrir o link.', 'Enviar <b>teste</b> nesse valor e ver se aparece a negrito.', 'Escrever sempre com htmlspecialchars() (ou a função de escape das vistas).', "Mal:  echo $nome;\nBem:  echo htmlspecialchars($nome, ENT_QUOTES);"],
	redirect: ['browser', 'media', 'O pedido escolhe para onde a página vai', 'O endereço de destino vem do pedido: um link do teu site pode levar a uma página falsa.', 'Pôr https://example.com nesse valor e ver se sai do site.', 'Aceitar só caminhos que começam por uma única «/», ou destinos de uma lista.'],
	cors: ['browser', 'media', 'Qualquer site pode ler as respostas', 'Access-Control-Allow-Origin: * deixa qualquer página ler o que este endereço responde.', 'Ver se as respostas têm dados que não são públicos.', 'Indicar só os sites que precisam.'],
	cookie: ['browser', 'media', 'Cookie sem proteção', 'Não se vê HttpOnly nem Secure neste cookie: um script na página pode lê-lo, ou ele pode viajar sem cifra.', 'Ver se o cookie identifica a pessoa ou a sessão.', "Usar as opções: ['httponly' => true, 'secure' => true, 'samesite' => 'Lax']"],
	robots: ['robos', 'baixa', 'Sem regras para robôs', 'A pasta pública não tem um robots.txt que recuse os robôs de IA.', 'Decidir se as páginas públicas podem ser recolhidas por IA.', 'Criar um robots.txt que recuse o que não é público. Os robôs mal-educados ignoram-no: para esses é preciso o limite de pedidos.'],
	limite: ['robos', 'media', 'Nada trava muitos pedidos seguidos', 'Não se encontrou no código nenhum limite de pedidos. Um robô pode tentar senhas ou copiar páginas sem parar.', 'Ver se o limite está no servidor ou no serviço à frente dele (por exemplo a Cloudflare). Se estiver, marcar «Não é problema».', 'Juntar um limite por dispositivo e por conta, pelo menos na entrada e nos endereços públicos.'],
	noindex: ['robos', 'baixa', 'Os motores de busca não são avisados', 'Não se encontrou X-Robots-Tag nem noindex: páginas internas que se abram sem sessão podem aparecer nas pesquisas.', 'Procurar site:oteudominio num motor de busca.', 'Enviar X-Robots-Tag: noindex, nofollow, noai nas páginas que não são públicas.'],
	cabecalho: ['defesas', 'baixa', 'Proteções do browser desligadas', '', 'Ver os cabeçalhos da resposta nas ferramentas do browser (separador Rede).', 'Juntar o cabeçalho na configuração do servidor.'],
	tls: ['defesas', 'media', 'Certificado que não é confirmado', 'O servidor liga-se a outro sem confirmar que é mesmo ele: alguém no meio pode ler ou trocar os dados.', 'Ver se é uma ligação para fora ou só dentro da mesma máquina.', 'Ligar CURLOPT_SSL_VERIFYPEER e, se faltar, instalar os certificados no servidor.'],
	debug: ['defesas', 'media', 'Erros mostrados a quem visita', 'Os erros do PHP aparecem na página: mostram caminhos, consultas e às vezes senhas.', 'Ver se esta linha também corre em produção.', 'Ligar só no ambiente de testes; em produção, escrever os erros num log.'],
	hash: ['defesas', 'media', 'Senhas guardadas com um método fraco', 'MD5 e SHA1 descobrem-se em segundos.', 'Ver se é mesmo para guardar ou comparar senhas.', 'Usar password_hash() e password_verify(). Quem ainda tem a antiga passa para a nova na próxima entrada.'],
	aleatorio: ['defesas', 'media', 'Código secreto que se adivinha', 'rand, mt_rand e uniqid são previsíveis: não servem para códigos de acesso.', 'Ver se o valor protege alguma coisa.', 'Usar bin2hex(random_bytes(16)) ou random_int().'],
};
export const TIPOS = Object.fromEntries(Object.entries(T).map(([k, [risco, , grupo]]) => [k, { risco, grupo }]));
/** Sinais das Raias que são de segurança. */
export const RISCO_RAIAS = { 'sem-sessao': 'acesso', 'so-sessao': 'acesso', 'get-grava': 'browser' };
export const CONFIRMAR_RAIAS = {
	'sem-sessao': 'Enviar o pedido sem sessão, no ambiente de testes, e ver se grava.',
	'so-sessao': 'Entrar com um utilizador sem privilégios e ver se consegue gravar.',
	'get-grava': 'Abrir o endereço duas vezes e ver se os dados mudam.',
};

export const OPCOES = {
	publica: [], // pasta que o servidor mostra a todos (vazio = procura public, www, htdocs… com um index)
	pastas: [], // pastas com código a ler (vazio = codigo.pastas)
	ignorar: [], // pedaços de caminho a saltar
	limpa: [], // funções do projeto que limpam ou confirmam um valor
	limite: ['rateLimit', 'throttle', 'RateLimiter', 'limit_req', 'mod_evasive'], // nomes que mostram que há limite de pedidos
};

const digerir = (...xs) => crypto.createHash('sha1').update(xs.map((x) => String(x ?? '').replace(/\s+/g, ' ').trim()).join('\0')).digest('hex').slice(0, 16);
const barras = (p) => p.replace(/\\/g, '/');

function ponto(tipo, { titulo, detalhe = '', ficheiro, linha, motivo, extra = '', chave, grav, base }) {
	const [risco, g, grupo, oque, confirmar, corrigir, exemplo] = T[tipo];
	return { id: `seguranca:${tipo}:${chave ?? titulo}`, origem: 'seguranca', tipo, risco, grav: grav || g, titulo, grupo, detalhe, area: '', motivo: [motivo ?? oque, extra].filter(Boolean).join(' '), perigo: RISCOS[risco].perigo, confirmar, sugestao: corrigir, exemplo, ficheiro, linha, ver: { pagina: 'seguranca', foco: risco }, impressao: digerir(tipo, base ?? titulo) };
}

// ------------------------------------------------------------------ verificações (puras: recebem texto)
/** Achados do que se segue pelo código, um por método e tipo. */
export function pontosFluxo(achados, textoDe) {
	const por = new Map();
	for (const a of achados) {
		const nome = a.metodo === '(ficheiro)' ? a.ficheiro.split('/').pop() : a.metodo;
		const k = `${a.tipo}|${a.ficheiro}|${a.metodo}`;
		if (!por.has(k)) por.set(k, { ...a, nome, linhas: [], destinos: new Set() });
		const p = por.get(k);
		p.linhas.push(a.linha);
		if (a.em) p.destinos.add(`${a.em} (linha ${a.linhaEm})`);
	}
	return [...por.values()].map((p) => {
		const l = (textoDe(p.ficheiro) || '').split('\n');
		return ponto(p.tipo, {
			titulo: p.nome, chave: `${p.ficheiro}:${p.metodo}`, ficheiro: p.ficheiro, linha: p.linhas[0], detalhe: p.linhas.length > 1 ? `linhas ${p.linhas.join(', ')}` : '',
			extra: p.destinos.size ? `Daqui o valor segue para ${[...p.destinos].slice(0, 3).join(', ')}.` : '',
			base: p.linhas.map((n) => l[n - 1]).join('\n') + [...p.destinos].map((d) => d.replace(/ \(linha.*/, '')).join(),
		});
	});
}

const CHAVES = [/\bAKIA[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{36,}\b/, /\bgithub_pat_\w{40,}/, /\bsk-(?:ant-|proj-)?[\w-]{32,}/, /\bsk_live_\w{16,}/, /\bxox[abprs]-[\w-]{20,}/, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, /\b\d{8,10}:AA[\w-]{33}\b/, /\b\w{3,10}:\/\/[^\s:@/'"$<{]+:[^\s@/'"$<{]{6,}@[\w.-]+/];
const NOME_SENHA = /(?:^|[^A-Za-z])((?:[\w-]*(?:senha|password|passwd|pwd|secret|segredo|api_?key|apikey|access_?token|auth_?token|client_?secret|private_?key))[\w-]*)["'\]]*\s*(?:=>?|:)\s*(["'])((?:(?!\2).)+)\2/i;
const DEFINE = /\bdefine\s*\(\s*["'](\w*(?:SENHA|PASSWORD|PASSWD|SECRET|API_?KEY|TOKEN)\w*)["']\s*,\s*(["'])((?:(?!\2).)+)\2/i;
const EXEMPLO = /^(?:x+|\*+|\.+|test[e]?\w*|exempl\w*|example\w*|change.?me\w*|your\w*|senha\w*|password\w*|secret\w*|token\w*|null|none|true|false|root|admin)$|[\s<>{}$()]|^[a-z_.-]+$|^[A-Z_]+$|^#|^[a-z_]+(?::\w+)?\||^\/|^https?:|^\.|(?:_|-)(?:id|name|field)$/i;
const TESTE = /(^|\/)(tests?|spec|fixtures?|exemplos?|examples?)\//i;

/** Nunca devolve o valor: só o nome e a linha. */
export function pontosSegredos(ficheiro, texto) {
	const out = [];
	if (TESTE.test(ficheiro)) return out;
	texto.split('\n').forEach((l, i) => {
		if (l.length > 2000) return;
		let nome = null;
		if (CHAVES.some((r) => r.test(l))) nome = 'chave';
		else {
			const m = NOME_SENHA.exec(l) || DEFINE.exec(l);
			// um valor a sério mistura letras com números ou sinais; «min_length» ou «Palavra-passe» não
			if (m && m[3].length >= 8 && !EXEMPLO.test(m[3]) && /\d/.test(m[3]) && /[A-Za-z]/.test(m[3])) nome = m[1];
		}
		const publica = !nome && /\bAIza[\w-]{35}\b/.test(l);
		if (nome || publica) out.push(ponto(nome ? 'segredo' : 'segredo-publico', { titulo: `${ficheiro.split('/').pop()}${nome && nome !== 'chave' ? ` · ${nome}` : ''}`, chave: `${ficheiro}:${nome || 'publica'}:${out.length}`, ficheiro, linha: i + 1, base: `${ficheiro}|${nome}` }));
	});
	return out;
}

const semComentarios = (t) => t.replace(/\/\*[\s\S]*?\*\/|(^|[\s;{}])(?:\/\/|#(?!\[))[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
/** O que se vê num ficheiro PHP sem seguir valores. */
export function pontosTexto(ficheiro, texto) {
	const out = [];
	if (TESTE.test(ficheiro)) return out;
	const t = semComentarios(texto);
	const linhas = t.split('\n');
	const linhaDe = (i) => t.slice(0, i).split('\n').length;
	const curto = ficheiro.split('/').pop();
	const add = (tipo, i, o = {}) => {
		const n = out.filter((x) => x.tipo === tipo).length;
		const linha = linhaDe(i);
		out.push(ponto(tipo, { titulo: curto, chave: `${ficheiro}:${n}`, ficheiro, linha, base: linhas[linha - 1], ...o }));
	};
	const todos = (re, tipo, quando = () => true) => {
		for (const m of t.matchAll(re)) if (quando(m)) add(tipo, m.index);
	};
	todos(/CURLOPT_SSL_VERIFYPEER\s*(?:,|=>)\s*(?:false|0)\b|['"]verify['"]\s*=>\s*false|['"]verify_peer['"]\s*=>\s*false/gi, 'tls');
	todos(/ini_set\s*\(\s*['"]display_errors['"]\s*,\s*['"]?(?:1|on|true)\b/gi, 'debug');
	todos(/\b(?:md5|sha1)\s*\(\s*(?:\$\w*(?:senha|password|passwd|pwd)\w*|\$[\w>\-[\]'"]*(?:senha|password|passwd|pwd)['"\]]*\s*\))/gi, 'hash');
	todos(/\$\w*(?:token|senha|password|secret|otp|nonce)\w*\s*=\s*[^;\n]{0,40}\b(?:rand|mt_rand|uniqid)\s*\(/gi, 'aleatorio');
	todos(/Access-Control-Allow-Origin:\s*\*/gi, 'cors');
	for (const m of t.matchAll(/(?<![\w>:])setcookie\s*\(/gi)) {
		let n = 0;
		let f = m.index + m[0].length - 1;
		for (; f < t.length; f++) if (t[f] === '(') n++;
		else if (t[f] === ')' && --n === 0) break;
		const args = t.slice(m.index, f);
		const apaga = /time\(\)\s*-|,\s*(?:1|-\d+)\s*[,)]|,\s*['"]{2}\s*,/.test(args);
		const seguro = /httponly/i.test(args) || (args.match(/,/g) || []).length >= 6 || /,\s*(?:\$\w+|[\w\\]+::\w+\([^)]*\)|\$this->\w+(?:\([^)]*\))?)\s*$/.test(args);
		if (!apaga && !seguro) add('cookie', m.index);
	}
	return out;
}
/** Envio de ficheiros: por função, porque a confirmação do tipo costuma estar umas linhas acima. */
export function pontosUpload(ficheiro, texto, metodos) {
	const l = semComentarios(texto).split('\n');
	return metodos.filter((m) => m.ficheiro === ficheiro).map((m) => ({ m, c: l.slice(m.linha - 1, m.fim).join('\n') }))
		.filter(({ c }) => /\bmove_uploaded_file\s*\(/.test(c) && !/finfo|mime_content_type|getimagesize|PATHINFO_EXTENSION|in_array|isAllowed|exif_imagetype|valida\w*\(|isPdf|::\w*(?:safe|valid)\w*\(/i.test(c))
		.map(({ m, c }) => ponto('upload', { titulo: `${m.classe}::${m.nome}`, ficheiro, linha: m.linha + c.split('\n').findIndex((x) => /move_uploaded_file/.test(x)), base: c }));
}

const PERIGOSO = /\.(sql|sqlite|db|bak|old|orig|log|env|ini|pem|key|p12|pfx|swp|htpasswd|dump)$|(^|\/)\.env(\.|$)|\.(zip|rar|7z|tar|gz|tgz)$|(^|\/)(composer|package-lock)\.(json|lock)$|(^|\/)phpinfo\.php$|(^|\/)\.git\/config$/i;
/** Os tipos de ficheiro que o .htaccess recusa. */
export function recusados(htaccess) {
	const out = [];
	for (const m of (htaccess || '').matchAll(/<Files(?:Match)?\s+(?:~\s*)?"?([^>]+?)"?\s*>([\s\S]*?)<\/Files/gi)) {
		if (!/Require\s+all\s+denied|Deny\s+from\s+all/i.test(m[2])) continue;
		try {
			out.push(/<FilesMatch|~/i.test(m[0].slice(0, 14)) ? new RegExp(m[1], 'i') : new RegExp(`^${m[1].replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i'));
		} catch {
			/* expressão que o JavaScript não lê: conta como se não houvesse regra */
		}
	}
	for (const m of (htaccess || '').matchAll(/^\s*RewriteRule\s+(\S+)\s+-\s+\[[^\]]*\bF\b/gim)) {
		try {
			out.push(new RegExp(m[1], 'i'));
		} catch {
			/* idem */
		}
	}
	return out;
}
/** ficheiros: caminhos relativos à pasta pública. */
export function pontosPublica(pasta, ficheiros, { htaccess = null, temSessao = () => false } = {}) {
	const out = [];
	const nao = recusados(htaccess);
	for (const f of ficheiros) {
		const nome = f.split('/').pop();
		const c = { titulo: f, ficheiro: `${pasta}/${f}`, linha: 1, chave: `${pasta}/${f}` };
		if (PERIGOSO.test(f)) {
			if (!nao.some((r) => r.test(nome) || r.test(f))) out.push(ponto('exposto', { ...c, grav: /\.(zip|rar|7z|tar|gz|tgz|json|lock)$/i.test(f) ? 'media' : 'alta' }));
		} else if (/\.(php|phtml)$/i.test(f) && !/(^|\/)index\.php$/i.test(f) && !temSessao(`${pasta}/${f}`)) out.push(ponto('php-solto', c));
	}
	if (htaccess !== null && !/^\s*Options\b[^\n]*-Indexes/im.test(htaccess)) out.push(ponto('listagem', { titulo: `${pasta}/.htaccess`, ficheiro: `${pasta}/.htaccess`, linha: 1 }));
	return out;
}

const CABECALHOS = [
	['Content-Security-Policy', /content-security-policy/i, 'Diz ao browser que código pode correr: sem ele, um XSS faz o que quiser.'],
	['X-Frame-Options', /x-frame-options|frame-ancestors/i, 'Impede que outro site mostre o teu dentro de uma moldura para enganar quem clica.'],
	['X-Content-Type-Options', /x-content-type-options/i, 'Impede o browser de tratar um ficheiro como se fosse de outro tipo.'],
	['Strict-Transport-Security', /strict-transport-security/i, 'Obriga o browser a usar sempre a ligação cifrada (https).'],
	['Referrer-Policy', /referrer-policy/i, 'Evita que os teus endereços internos vão parar a outros sites.'],
];
/** O que se procura uma vez no projeto todo. tem(re): existe em algum ficheiro? */
export function pontosDefesas({ tem, robots, publica, limite }) {
	const out = [];
	for (const [nome, re, porque] of CABECALHOS) if (!tem(re)) out.push(ponto('cabecalho', { titulo: nome, motivo: `Não se encontrou este cabeçalho no projeto. ${porque}`, extra: 'Pode estar no servidor ou num serviço à frente dele, que daqui não se vê.' }));
	if (!tem(new RegExp(`\\b(?:${limite.map((x) => x.replace(/[^\w]/g, '\\$&')).join('|')})\\b`, 'i'))) out.push(ponto('limite', { titulo: 'Limite de pedidos' }));
	if (publica) {
		if (!robots || !(/user-agent:\s*(?:\*|GPTBot|ClaudeBot|CCBot|Google-Extended)[\s\S]*?^\s*disallow:\s*\/\s*$/im.test(robots))) out.push(ponto('robots', { titulo: 'robots.txt', ficheiro: robots ? `${publica}/robots.txt` : undefined, linha: robots ? 1 : undefined }));
		if (!tem(/x-robots-tag|noindex/i)) out.push(ponto('noindex', { titulo: 'X-Robots-Tag' }));
	}
	return out;
}

/** Endereços sem sessão e procuras pelo código cru. g e percurso vêm das Raias. */
export function pontosRotas(g, percurso) {
	const out = [];
	const abertos = [];
	for (const r of g.rotas) {
		const p = percurso(g, r);
		const ini = p.passos.find((x) => x.inicio);
		if (!ini) continue;
		const m = g.metodos.get(ini.titulo.toLowerCase());
		const corpo = m ? (g.texto(m.ficheiro) || '').split('\n').slice(m.linha - 1, m.fim).join('\n') : '';
		const onde = { ficheiro: ini.ficheiro, linha: ini.linha, detalhe: ini.titulo, titulo: r.id, base: r.antes.join() + corpo };
		if (!p.protecao.sessao.length) {
			const publica = (g.op.semSessao || []).some((f) => r.ficheiro.endsWith(f));
			const grava = p.passos.some((x) => x.grava);
			abertos.push({ id: r.id, tratado: ini.titulo, ficheiro: ini.ficheiro, linha: ini.linha, declarado: publica, grava, le: p.passos.some((x) => x.le) || /\b(?:readfile|fpassthru)\s*\(/.test(corpo) });
			// os que gravam já vêm das Raias («Grava sem confirmar quem é»)
			if (!publica && !p.sinais.some((s) => s.tipo === 'sem-sessao')) out.push(ponto('le-sem-sessao', onde));
		} else if (!p.protecao.nivel.length && !/_SESSION|->(?:num_func|user\w*|utilizador|auth)\b|\b(?:auth|user)\s*\(|permiss|autoriz/i.test(corpo)) {
			const cru = /findById\(\s*(?:\((?:int|string)\)\s*)?\(?\s*\$(?:dados|data|_GET|_POST|post|get|request|req)\b/i.test(corpo) || /["'](?:codigo|id)\s*=\s*:\w+["']\s*,\s*["']\w+=\{?\$(?:dados|data|_GET|_POST|post|get)\b/i.test(corpo);
			if (cru) out.push(ponto('codigo-cru', onde));
		}
	}
	return { pontos: out, abertos };
}

// ------------------------------------------------------------------ leitura do projeto
const SALTAR = new Set(['node_modules', 'vendor', '.git', 'dist', 'build', '.cache', 'coverage', 'bower_components', '__pycache__', '.venv', 'storage']);
const LE = /\.(php|phtml|inc|js|mjs|ts|vue|json|ya?ml|ini|env|sh|ps1|bat|py|conf|cnf|xml|html?)$|(^|\/)(\.htaccess|\.env[\w.]*|Dockerfile|robots\.txt)$/i;

function andar(raiz, { ignorar = [], max = 40000, tudo = false } = {}) {
	const out = [];
	const fila = [''];
	while (fila.length && out.length < max) {
		const d = fila.pop();
		let xs = [];
		try {
			xs = fs.readdirSync(path.join(raiz, d), { withFileTypes: true });
		} catch {
			continue;
		}
		for (const e of xs) {
			const f = d ? `${d}/${e.name}` : e.name;
			if (ignorar.some((x) => f.includes(x))) continue;
			if (e.isDirectory()) SALTAR.has(e.name) && !(tudo && e.name === '.git' && !d) ? null : e.name === '.git' ? out.push(`${f}/config`) : fila.push(f); // atalhos (junctions) não são pastas: não se seguem
			else if (e.isFile()) out.push(f);
		}
	}
	return out;
}
const doGit = (dir, args = ['-co', '--exclude-standard']) => {
	try {
		return execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-z', ...args], { cwd: dir, windowsHide: true, maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf-8').split('\0').filter(Boolean);
	} catch {
		return null;
	}
};

/** A pasta que o servidor mostra: a configurada, ou a primeira com um index. */
export function pastaPublica(raiz, repo, op) {
	if (op.publica.length) return op.publica.map(barras);
	const base = path.join(raiz, repo);
	for (const p of ['public', 'public_html', 'www', 'htdocs', 'web'])
		if (['index.php', 'index.html'].some((i) => fs.existsSync(path.join(base, p, i)))) return [barras(path.posix.join(barras(repo), p))];
	return fs.existsSync(path.join(base, 'index.php')) ? [barras(repo)] : [];
}

let memoria = null; // a última leitura, para não repetir quando nada mudou
/**
 * Lê o projeto e devolve { pontos, abertos, falta, publica, ficheiros }.
 * falta: { tipo: porquê } — o que não se conseguiu verificar neste projeto.
 * @param g grafo das Raias, ou null se o projeto não tiver rotas
 */
export function verificar(ctx, g, percurso) {
	const op = { ...OPCOES, ...(ctx.cfg.seguranca || {}) };
	const repo = ctx.cfg.codigo?.repo || '.';
	const dirRepo = path.resolve(ctx.raiz, repo);
	const ignorar = [...(ctx.cfg.codigo?.ignorar || []).filter((x) => !SALTAR.has(x)).map((x) => `${x}/`), ...op.ignorar];
	const rel = (f) => barras(path.relative(ctx.raiz, path.join(dirRepo, f)));
	const git = doGit(dirRepo);
	const nomes = (git || andar(dirRepo)).filter((f) => !f.split('/').some((x) => SALTAR.has(x)) && !ignorar.some((x) => `${f}/`.includes(x)));
	const publica = pastaPublica(ctx.raiz, repo, op);
	const naPublica = new Map(publica.map((p) => [p, andar(path.resolve(ctx.raiz, p), { ignorar, tudo: true })]));
	// nada mudou desde a última leitura: o resultado é o mesmo
	const marca = crypto.createHash('sha1').update(JSON.stringify([op, ctx.cfg.codigo, ctx.cfg.diagrama?.raias, g?.rotas.length]));
	for (const f of new Set([...nomes.map(rel), ...publica.map((p) => `${p}/.htaccess`), ...publica.flatMap((p) => naPublica.get(p).map((x) => `${p}/${x}`))])) {
		const s = fs.statSync(path.resolve(ctx.raiz, f), { throwIfNoEntry: false });
		if (s) marca.update(`${f}|${s.mtimeMs}|${s.size}\n`);
	}
	const assinatura = marca.digest('hex');
	if (memoria?.assinatura === assinatura && memoria.file === ctx.file) return memoria.r;
	const textos = new Map();
	const texto = (f) => {
		if (!textos.has(f)) {
			let t = null;
			try {
				if (fs.statSync(path.resolve(ctx.raiz, f)).size < 1.5e6) t = fs.readFileSync(path.resolve(ctx.raiz, f), 'utf-8').replace(/\r\n?/g, '\n');
			} catch {
				/* apagado entretanto */
			}
			textos.set(f, t);
		}
		return textos.get(f);
	};
	const lidos = nomes.filter((f) => LE.test(f) && !/\.min\.(js|css)$|(^|\/)(package-lock|composer)\.(json|lock)$/i.test(f)).map(rel);
	const pastas = (op.pastas.length ? op.pastas : ctx.cfg.codigo?.pastas || []).map((p) => barras(p).replace(/^\.\/|\/$/g, ''));
	const php = lidos.filter((f) => /\.(php|phtml|inc)$/i.test(f) && !TESTE.test(f) && (!pastas.length || [...pastas, ...publica].some((p) => p === '.' || f.startsWith(`${p}/`))) && texto(f));

	const pontos = [];
	const entradas = new Set((g?.rotas || []).map((r) => r.handler.split('\\').pop().replace(/[:@]+/, '::').toLowerCase()));
	pontos.push(...pontosFluxo(seguirPedido(php.map((f) => ({ ficheiro: f, texto: texto(f) })), { entradas, limpa: op.limpa }), texto));
	const metodos = [...(g?.metodos.values() || [])];
	for (const f of php) {
		pontos.push(...pontosTexto(f, texto(f)));
		if (/move_uploaded_file/.test(texto(f))) pontos.push(...pontosUpload(f, texto(f), metodos));
	}
	for (const f of lidos) if (texto(f)) pontos.push(...pontosSegredos(f, texto(f)));
	if (git) for (const f of doGit(dirRepo, ['--', '*.env', '*.env.*']) || []) if (/(^|\/)\.env(\.|$)/.test(f) && !/example|exemplo|sample|dist|template/i.test(f)) pontos.push(ponto('env-git', { titulo: f, ficheiro: rel(f), linha: 1 }));

	const sessao = g ? new RegExp(`\\b(?:${[...g.op.sessao, 'session_start'].join('|')})\\b`) : /session_start/;
	let robots = null;
	for (const p of publica) {
		robots ??= texto(`${p}/robots.txt`);
		pontos.push(...pontosPublica(p, naPublica.get(p), { htaccess: texto(`${p}/.htaccess`), temSessao: (f) => sessao.test(texto(f) || '') }));
	}
	const servidor = [...new Set([...php, ...lidos.filter((f) => /\.htaccess$|\.conf$|\.html?$|\.(m?js|ts)$/.test(f) && !/assets\/vendor/.test(f)), ...publica.map((p) => `${p}/.htaccess`)])];
	const tem = (re) => servidor.some((f) => re.test(texto(f) || ''));
	const temWeb = publica.length > 0 || entradas.size > 0;
	if (temWeb) pontos.push(...pontosDefesas({ tem, robots, publica: publica[0], limite: op.limite }));
	const rotas = g?.rotas.length ? pontosRotas(g, percurso) : { pontos: [], abertos: [] };
	pontos.push(...rotas.pontos);

	const semPhp = php.length ? '' : 'não encontrei código PHP nas pastas configuradas';
	const semRotas = g?.rotas.length ? '' : 'não encontrei as rotas do projeto';
	const semPublica = publica.length ? '' : 'não sei qual é a pasta pública: indica-a em seguranca.publica';
	const falta = { sql: semPhp, comando: semPhp, codigo: semPhp, ssrf: semPhp, ficheiro: semPhp, upload: semPhp || (metodos.length ? '' : 'falta o mapa do código'), xss: semPhp, redirect: semPhp, cors: semPhp, cookie: semPhp, tls: semPhp, debug: semPhp, hash: semPhp, aleatorio: semPhp, 'le-sem-sessao': semRotas, 'codigo-cru': semRotas, 'sem-sessao': semRotas, 'so-sessao': semRotas, 'get-grava': semRotas, exposto: semPublica, 'php-solto': semPublica, listagem: semPublica || (publica.some((p) => texto(`${p}/.htaccess`)) ? '' : 'a pasta pública não tem .htaccess'), robots: semPublica, noindex: semPublica, 'env-git': git ? '' : 'a pasta não está no git', limite: temWeb ? '' : 'não encontrei páginas nem rotas', cabecalho: temWeb ? '' : 'não encontrei páginas nem rotas' };
	const r = { pontos, abertos: rotas.abertos, falta: Object.fromEntries(Object.entries(falta).filter(([, v]) => v)), publica, ficheiros: lidos.length };
	memoria = { assinatura, file: ctx.file, r };
	return r;
}

/** A mesma verificação dita pela positiva, para quando não se encontrou nada. */
export const EM_ORDEM = {
	sql: 'Não se viu o pedido dentro do SQL', comando: 'Não se viu o pedido em comandos do servidor', codigo: 'Não se viu o pedido tratado como código', ssrf: 'O servidor não abre endereços vindos do pedido',
	'le-sem-sessao': 'Sem sessão só abrem os endereços públicos', 'sem-sessao': 'Tudo o que grava confirma quem é', 'so-sessao': 'As gravações confirmam o nível ou a origem', 'codigo-cru': 'Não se viram procuras só pelo código do pedido',
	ficheiro: 'O pedido não escolhe ficheiros', upload: 'Os envios confirmam o tipo do ficheiro', exposto: 'Sem cópias nem configurações na pasta pública', 'php-solto': 'Nenhum PHP se abre fora das rotas', listagem: 'As pastas não mostram a lista de ficheiros',
	segredo: 'Sem senhas escritas no código', 'segredo-publico': 'Sem chaves públicas no código', 'env-git': 'Sem ficheiros de senhas no repositório',
	xss: 'Não se viu o pedido escrito na página sem limpeza', redirect: 'O pedido não escolhe para onde a página vai', cors: 'As respostas não estão abertas a qualquer site', cookie: 'Os cookies têm proteção', 'get-grava': 'Abrir um endereço não altera dados',
	robots: 'Há regras para robôs (robots.txt)', limite: 'Há limite de pedidos no código', noindex: 'Os motores de busca são avisados',
	cabecalho: 'As proteções do browser estão ligadas', tls: 'Os certificados são confirmados', debug: 'Os erros não aparecem a quem visita', hash: 'Não se viram senhas com um método fraco', aleatorio: 'Os códigos secretos não se adivinham',
};
const NOME_RAIAS = { 'sem-sessao': 'Grava sem confirmar quem é', 'so-sessao': 'Grava só com a sessão', 'get-grava': 'Um GET que grava' };
/** Por risco: o que foi visto, com o n.º em aberto. pontos: os da página «Por corrigir», já com estado. */
export function resumoRiscos(pontos, falta = {}) {
	const nomes = { ...Object.fromEntries(Object.entries(TIPOS).map(([k, v]) => [k, v])), ...Object.fromEntries(Object.entries(RISCO_RAIAS).map(([k, risco]) => [k, { risco, grupo: NOME_RAIAS[k] }])) };
	const abertos = pontos.filter((p) => p.risco && (p.estado === 'ver' || p.estado === 'corrigir'));
	return Object.entries(RISCOS).map(([id, r]) => {
		const meus = abertos.filter((p) => p.risco === id);
		const grav = { alta: 0, media: 0, baixa: 0 };
		for (const p of meus) grav[p.grav]++;
		const provas = Object.entries(nomes).filter(([, v]) => v.risco === id).map(([tipo, v]) => {
			const n = meus.filter((p) => p.tipo === tipo).length;
			const estado = n ? 'ver' : falta[tipo] ? 'nao' : 'ok';
			return { tipo, nome: estado === 'ok' ? EM_ORDEM[tipo] : v.grupo, n, estado, porque: falta[tipo] };
		});
		return { id, ...r, abertos: meus.length, grav, provas, estado: grav.alta ? 'alta' : meus.length ? 'ver' : provas.every((p) => p.estado === 'nao') ? 'nao' : 'ok' };
	});
}
