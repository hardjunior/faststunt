# Segurança e dados

## O que o faststunt nunca faz

- **Não guarda nem lê senhas.**
  - O dump da BD usa uma variável de ambiente que já existe *dentro do container*
    (`dumpBd.envSenha` é só o nome dela). Nas mensagens de erro, `-p...` aparece
    como `-p***`.
  - Os embeddings vêm do Ollama local; não há chaves de API.
- **Não envia nada para fora da máquina.** Chroma e Ollama são locais e a página só
  escuta em `127.0.0.1`. Os destinos do backup são pastas escolhidas por ti; se uma
  delas for sincronizada para a nuvem (Google Drive, OneDrive), o zip vai junto.
- **Não mexe no histórico do teu repositório.** Os hooks só leem o código e
  atualizam o grafo. O único commit que faz é no **espelho** (`backup.gitEspelho`),
  que é um repositório separado, criado por ele.

## Painel (`faststunt ui`)

- Escuta só em `127.0.0.1`.
- **Código de acesso aleatório** (24 bytes):
  - Vai no fragmento do URL (`#t=...`), que nunca é enviado ao servidor nem fica
    em logs. O painel tira-o logo da barra de endereço.
  - Toda a API exige esse código no cabeçalho `X-Faststunt-Token`, comparado em
    tempo constante.
  - O código é **estável entre arranques**: fica em `<dados>/ui.json` (junto com a
    porta e o pid) e no `localStorage` do navegador. Assim, uma página aberta volta
    a ligar-se sozinha quando o painel reinicia.
  - Quem consegue ler a pasta `dados` consegue usar o painel. Para invalidar o
    código, corre `faststunt ui --novo-codigo`.
- **Avisos** (`GET /api/eventos`): a mesma proteção da API (código no cabeçalho;
  a página lê o canal com `fetch`, não com `EventSource`, para o código nunca ir no
  endereço). Cada aviso diz só o que mudou (`{ "tipo": "git" }`); os dados vêm pelas
  rotas de sempre.
- `faststunt ui --parar` pede primeiro ao painel para sair (`POST /api/desligar`),
  para ele fechar o `docker events` se o acompanhamento ao vivo estiver ligado.
- `~/.faststunt/ultimo.json` guarda só o caminho do último `faststunt.config.json`
  usado, para o comando funcionar fora da pasta do projeto. Não tem códigos nem
  configuração. `FASTSTUNT_NAO_LEMBRAR=1` desliga isto.
- `~/.faststunt/projetos.json` guarda, também só com os caminhos, os projetos de que o
  faststunt cuida. O estado de cada um lê-se da pasta `dados` dele; os códigos de acesso dos
  outros painéis nunca vão para a página.
- **Página Segurança**: quando encontra uma senha no código, guarda e mostra só o ficheiro, a
  linha e o nome da variável, nunca o valor.
- **Git e IA** (`ia` no config):
  - só leitura do git (`status`, `diff --numstat`, `log`): o painel nunca faz
    add, commit, push nem checkout;
  - dos registos do Claude Code e do Codex extrai só título, pasta, ramo, horas e
    caminhos editados. O texto das conversas e o conteúdo das edições nunca são
    guardados nem enviados à página;
  - `<dados>/ia-cache.json` guarda esses metadados e até onde cada registo foi lido;
  - `"ia": { "ativo": false }` desliga a leitura das conversas.
- **Ferramentas** (`ferramentas` no config):
  - só correm os comandos escritos no ficheiro de configuração. O `PUT /api/config`
    recusa qualquer mudança em `ferramentas`, por isso a página não pode criar nem
    alterar comandos;
  - correm sem shell (`spawn` com uma lista de argumentos), e os valores escolhidos
    na página são validados por lista fechada, padrão ou interruptor;
  - as que alteram dados (`confirmar`) pedem que se escreva uma palavra antes de correr;
  - o relatório HTML de uma ferramenta é mostrado num `iframe` com `sandbox`, sem scripts.
- **Docker** (`docker` no config), detalhe em [docker.md](docker.md):
  - sem shell no Windows; o serviço tem de existir no compose da pasta configurada;
  - nunca há `down`, `rm` nem `prune`, por isso os volumes (a base de dados) ficam;
  - `comandos`, `consolaLivre`, `terminal` e `desktop` só se mudam no ficheiro: o
    `PUT /api/config` recusa a gravação se a página os tentar mudar;
  - a consola livre vem desligada e, ligada, corre o comando com `sh` dentro do
    contentor.
- **Plano de commits**: o painel só propõe e copia comandos. Nunca corre `git add`
  nem `git commit`.
- O cabeçalho `Host` é verificado, o que impede ataques de *DNS rebinding*.
- CSP restritiva:
  - scripts só do próprio servidor (`script-src 'self'`, sem inline);
  - `frame-ancestors 'none'`, `form-action 'none'`, `base-uri 'none'`;
  - `style-src` aceita estilos inline, porque o motor do mapa injeta o CSS dele.
    Estilos não executam código.
- Só aceita pedidos com corpo em JSON, até 1 MB.
- O motor do mapa (`3d-force-graph`, MIT) é servido a partir do `node_modules`;
  não há CDN.
- Todo o conteúdo dinâmico entra na página por `textContent`, nunca `innerHTML`.
- Os ids de log são validados (`^[\w-]+$`), o que impede *path traversal*.
- As ações da página só lançam comandos fixos do faststunt ou escritos no ficheiro de
  configuração. A única exceção é a consola do Docker, desligada por omissão, que corre
  dentro de um contentor.

## Configuração

- O `faststunt.config.json` pode ter comandos (`backup.preflight.comando`) que são
  executados. Trata-o como código: só tu o deves poder editar.
- Os valores que vão parar a comandos de shell (container, utilizador, nome da
  variável, bases) são validados contra listas de caracteres permitidos.

## Backups com dados sensíveis

Se os `itens` incluírem ficheiros com credenciais (`.env`, `.ini`) ou se o dump da BD
estiver ligado, o zip **contém dados sensíveis**. Garante que:

- os destinos são privados (pasta pessoal do Drive, disco cifrado);
- a retenção (`manter`) está definida, para não acumular cópias antigas;
- os zips não ficam numa pasta servida por um servidor web: a pasta `local` deve
  estar fora do *document root*.

## Reportar um problema

Abre uma *issue* em https://github.com/hardjunior/faststunt/issues. Se o problema
for de segurança, não ponhas detalhes exploráveis na issue: pede um contacto privado.
