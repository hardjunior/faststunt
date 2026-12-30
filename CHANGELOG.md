# Changelog

## 0.7.4 — por publicar

- **Página «Segurança»**: por risco (injeção, entrar sem autorização, dados de outras pessoas,
  ficheiros expostos, senhas no código, ataques pelo browser, robôs e IA, defesas do servidor),
  o que se encontrou, o que está em ordem e o que não deu para verificar. Segue o que vem no
  pedido pelo código PHP até ao SQL, aos ficheiros e à página. Lista os endereços que se
  abrem sem sessão e o estado de todos os projetos. Os pontos entram em «Por corrigir», à
  frente dos outros, com o que é, o que pode acontecer, como confirmar e como corrigir.
  Comandos `faststunt seguranca` e `faststunt projetos`. Ver `docs/verificar-seguranca.md`.
- **Página «Por corrigir»**: junta num só sítio os pontos das Raias, das Melhorias, do
  Esquema e das Ferramentas, com estado (por ver, por corrigir, não é problema, corrigido),
  nota, filtros, decisões em grupo e «Passar ao chat». O que se corrige sai sozinho; o que
  «não é problema» reabre se o código mudar. O menu mostra quantos há em aberto. Comando
  `faststunt pontos`, que também serve de ferramenta. Ver `docs/pontos.md`.
- **Página «Diagramas»**:
  - **Tabelas**: colunas, chaves estrangeiras e ligações prováveis (uma vista junta-as, ou
    o nome da coluna diz para onde aponta), por área do negócio ou à volta de uma tabela;
  - **Vistas e procedimentos**: o que cada vista lê e une, o que cada procedimento e
    trigger grava, com o código;
  - **Classes (UML)**: atributos, métodos, herança e uso, tirados do código;
  - **Melhorias**: tabelas sem chave primária, tipos diferentes na mesma ligação, índices
    em falta ou repetidos, MyISAM, triggers repetidos, vistas partidas… com o motivo, o
    que fazer e SQL (nunca corrido pelo painel), e «Passar ao chat»;
  - **Raias**: o percurso de cada endereço (proteção, controller, serviço, model, tabela,
    resposta), com pistas a rever: gravações só com sessão, GET que gravam, base de dados
    em ciclos, gravações sem transação…;
  - tabelas sem chave primária a vermelho (e filtro só para elas); o que começa por
    `apagar` é ignorado; painel lateral que se oculta e ecrã inteiro;
  - exporta em SVG e Mermaid. Configura-se só no ficheiro (`diagrama`). Ver `docs/diagramas.md`.
- **Página «Entender»** (o modo de entendimento, ao estilo do Understand-Anything):
  - **Estrutura**: as camadas do projeto em cartões (Rotas → Controllers/Ecrãs →
    Serviços/Suporte → Models → Tabelas, mais Migrações e Testes), com o papel de cada
    uma, o n.º de peças, a complexidade e as ligações entre camadas; duplo clique entra
    na camada, com as peças agrupadas por área do negócio; Esc volta;
  - **Áreas do negócio**: Via Verde, Oficina, Presença… (regras em `entender.dominios`,
    o resto herda pelas ligações), com resumo, etiquetas, tabelas e as áreas a que se
    liga; por dentro, a fatia da área camada a camada;
  - **painel** de cada peça: o que faz em linguagem simples, o comentário do autor,
    «Abrir código», conceito de programação, etiquetas e as ligações explicadas
    («chama», «lê e grava», «é mostrado por»…); nas tabelas, «para que serve» vem do
    model que as usa;
  - **tour** guiado: visão geral, o caminho de um pedido, a base comum, cada área e
    onde ficam os dados, com as peças do passo realçadas;
  - procura por nome, explicação ou etiqueta.
- **`faststunt entender`**: o Ollama local escreve as explicações (por omissão
  `qwen2.5-coder:1.5b`), em segundo plano e incremental: guarda uma impressão digital
  do que enviou e só refaz o que mudou. Sem ele, os textos vêm do próprio código. A
  página mostra o progresso e o tempo que falta, e pode parar. Ver `docs/entender.md`.
- **Página «Esquema»** (inspirada no estilo do Understand-Anything: grafos que explicam):
  - grafo por âmbito, com os schemas em cima e, por baixo, as tabelas e colunas que
    ainda não estão iguais, ligadas aos schemas onde existem (tracejado vermelho onde
    faltam);
  - cores por tipo de ponto (coluna em falta, tipo diferente, vista alheia, tabela só
    nalguns schemas usada, com versão nova ou sem uso), legenda que filtra e
    pesquisa aproximada;
  - painel em linguagem simples: o que se passa, onde existe, quem a usa no código
    (do Mapa do projeto), o que se pode fazer e o SQL do `schema:fix` quando há;
  - percurso guiado pela ordem de resolução (colunas → tipos → vistas → tabelas);
  - **«Passar ao chat»**: gera um Markdown com o estado, as regras do projeto e os
    pontos (todos ou só um), guardado em `<dados>/passagens/`, com «Copiar texto» e
    «Copiar pedido» para colar numa conversa do projeto.
  - Configura-se só no ficheiro (`esquema.comando`, `esquema.cwd`, `esquema.regras`):
    um comando só de leitura que devolve JSON. Ver `docs/esquema.md`.
- **Corrigido**: no pedido de confirmação (ex.: «escreve: migrate») não se conseguia
  escrever no campo.

## 0.7.3 — 2026-12-14

- **Git e IA, «Por commitar» legível**: num cartão estreito (menos de ~720 px) cada
  ficheiro passa a duas linhas, com o nome e a pasta inteiros em cima e estado,
  linhas, conversa e data por baixo. Com espaço, continua a tabela de 5 colunas.
- **Agrupar por conversa** (seletor «Por estado | Por conversa», fica guardado):
  - um bloco por conversa só com os ficheiros que ela editou, com mensagem de commit
    sugerida e editável e «Copiar comandos» (`git add` + `git commit`; o painel nunca
    corre o git);
  - ficheiros de várias conversas ficam «A decidir», com um seletor da conversa;
  - os sem conversa agrupam-se pelo domínio, também com mensagem sugerida;
  - `GET /api/git/commits?por=conversa` (o «Propor commits» continua a juntar os sem
    conversa ao domínio da conversa).
- **Conversas recolhem e abrem**: recolhidas ficam numa faixa estreita com o número de
  conversas e um ponto verde se há uma ativa; a escolha fica guardada.

## 0.7.2 — 2026-12-14

- **Painel sem relógios.** As páginas deixaram de perguntar de 20 em 20 s (Início),
  15 s (Git), 10 s e 2 s (Docker) e 20 s e 1,5 s (Ferramentas). Ficam ligadas a
  `/api/eventos` (Server-Sent Events) e o servidor avisa quando algo muda:
  - git e conversas de IA, histórico e configuração: `fs.watch`, sem lançar programas;
  - ferramentas, Docker e agendamento: avisam quando começam ou acabam;
  - os vigias só existem com uma página aberta; escondida mais de 1 min, a página
    desliga-se e recarrega ao voltar.
- **Agendador do Windows numa só consulta**, sem bloquear o servidor, guardada até
  se aplicar ou correr uma tarefa ou uma execução acabar. Antes eram várias consultas
  síncronas a cada atualização, que paravam o painel até ~3 s.
- **Docker**: `docker version` guardado 60 s e a lista de serviços guardada enquanto
  o compose e o `.env` não mudam; o `compose ps` continua sempre fresco.
- **Acompanhar ao vivo** (página Docker, desligado por omissão): um só
  `docker events` que atualiza a página no momento em que um contentor muda. Mostra
  o que gasta (memória do processo, memória e CPU do painel, eventos, tempo ligado)
  e desliga-se sozinho (15 min sem páginas, Docker parado, painel fechado).
- `faststunt ui --parar` pede ao painel para sair antes de o terminar, para fechar o
  `docker events`.
- A pasta dos hooks do git é lida uma vez (antes, um `git rev-parse` a cada atualização).
- Medido no projeto GTFS, 2 min por página, com outra página antiga do painel
  aberta ao mesmo tempo (conta para os dois lados):

  | Página | Programas lançados (0.7.1 → 0.7.2) | Tempo com o painel parado |
  |---|---|---|
  | Início | 24,5/min → 7,2/min | 2,8 s → 1,1 s |
  | Docker | 74/min → 4,5/min | 5,6 s → 0,6 s |
  | Git | 79/min → 8,5/min | 8,8 s → 1,3 s |

  Consultas ao Agendador: 149 em 6 min → 1 em 8 min. O `docker events` ligado
  ocupou 22–25 MB.

## 0.7.1 — 2026-12-14

- **Corrigido:** no Windows piscava uma janela de comandos a cada atualização do
  painel (de 20 em 20 s). O pedido ao git da pasta dos hooks não escondia a consola.
  Também escondidas as chamadas ao git do espelho do backup.
- Teste novo garante que todos os programas lançados levam `windowsHide`, exceto as
  janelas pedidas de propósito (Terminal e Docker Desktop).
- `faststunt docker arrancar` sem serviço abre o Docker Desktop, se o motor estiver
  parado, e depois arranca os serviços.

## 0.7.0 — 2026-12-14

- **Página Docker** e `faststunt docker`:
  - motor e serviços do compose, com estado, saúde e portas; botão para abrir o
    Docker Desktop quando o motor está parado;
  - arrancar, parar, reiniciar e reconstruir um serviço ou todos; registo de cada
    serviço; botão Terminal que abre uma janela já dentro do contentor;
  - comandos rápidos (`docker.comandos`) e consola livre (`docker.consolaLivre`,
    desligada por omissão);
  - configuração da pasta do compose na página, com verificação enquanto se escreve;
  - `docker.arrancarNoInicio`: o `faststunt start` abre o Docker Desktop, se for
    preciso, e arranca os serviços.
- O backup usa `docker.pasta` quando está definida.
- Histórico com filtro «Docker». Ver [docs/docker.md](docs/docker.md).

## 0.6.2 — 2026-12-13

- A 0.6.1 foi a primeira versão publicada pelo GitHub Actions; retirado o passo
  temporário de diagnóstico do `publicar.yml`.
- [docs/publicar.md](docs/publicar.md) explica o 404 na publicação e a aprovação em
  Staged Packages.

## 0.6.1 — 2026-12-13

- **Publicação por tag:** enviar `vX.Y.Z` corre os testes, publica no npm por trusted
  publishing (sem token, com proveniência) e cria a release no GitHub com esta secção
  do CHANGELOG. Ver [docs/publicar.md](docs/publicar.md).
- **Testes no GitHub Actions** em cada push e pull request: Linux e Windows, Node 22 e 24.
- Corrigido o travessão da descrição do pacote, que aparecia como «â€”» no npm.

## 0.6.0 — 2026-12-13

- **Operações de desenvolvimento na página Ferramentas:**
  - `opcoesDe`: a lista de uma escolha vem de um comando, por exemplo os schemas de
    `gtfs migrate:status`. Fica em cache 5 minutos;
  - a confirmação mostra o **comando exato**, já validado, antes de pedir a palavra
    (`POST /api/ferramentas/previa`);
  - `semConfirmar` num interruptor (`--pretend`): ligado, o botão diz «Simular» e não
    pede confirmação;
  - um interruptor com `padrao: true` desligado pela pessoa fica desligado;
  - os erros de formato dizem o que se esperava (`dica`).
- Novo comando `faststunt ambiente --container <nome> --url <endereço>`: containers
  a correr e saudáveis, sites a responder.

## 0.5.0 — 2026-12-12

- **Plano de commits** no separador «Git e IA» («Propor commits»):
  - um grupo por conversa; os ficheiros sem conversa juntam-se pelo domínio
    (MapaVolta*, View/mapavolta, ...) ou pela pasta;
  - os ficheiros mexidos por várias conversas ou em conflito ficam «a decidir»;
  - ordem segura dentro do grupo (migrations → models → services → controllers →
    rotas → views → assets → testes) e, entre grupos, pelas dependências do grafo;
  - mensagem sugerida no estilo do histórico («Fix/Feat Domínio - resumo», sem
    acentos), editável. Podes mudar ficheiros de grupo e copiar os comandos;
    o painel nunca corre o git.
- **Página «Ferramentas»** com **Saúde do projeto**:
  - comandos de uso diário definidos em `ferramentas.lista` no config, com
    argumentos validados, sem shell, log ao vivo, histórico e relatório HTML;
  - «Validar o projeto» corre todas as `validar: true`, uma de cada vez;
  - estados: em ordem, com pontos a ver (`avisoSe`) e a corrigir;
  - a página não pode criar nem alterar ferramentas.
- Novos comandos: `faststunt ferramentas`, `faststunt ferramenta <id>` e
  `faststunt sintaxe --js/--php [--docker]`.

## 0.4.0 — 2026-12-12

- **Separador «Git e IA»** no painel:
  - ramo, à frente/atrás do remoto e ficheiros staged, modificados, novos e em
    conflito, com linhas +/-;
  - que conversa do Claude Code ou do Codex mexeu em cada ficheiro desde o último
    commit (os subagentes contam para a conversa-mãe);
  - destaca ficheiros mexidos por mais de uma conversa; escolher uma conversa
    filtra os seus ficheiros; botão para copiar o comando de retomar;
  - só leitura e só metadados: o texto das conversas nunca é lido para o painel;
  - leitura incremental: só processa o que cada registo cresceu
    (~10 ms depois da primeira vez).
- Novo bloco `ia` no config (`ativo`, `dias`, `fontes`).

## 0.3.0 — 2026-12-12

- **`faststunt` sozinho abre o painel**, de qualquer pasta. O faststunt lembra-se
  do último projeto em `~/.faststunt/ultimo.json`, que só guarda o caminho do config.
- **Mapa muito mais leve:**
  - deixa de desenhar quando está parado (0 chamadas à GPU) e acorda ao mexer o rato;
  - passar o rato por cima já não repinta o grafo inteiro;
  - os nomes só são recalculados quando a câmara mexe;
  - ligações só em linhas finas (sem cilindros nem partículas);
  - menos polígonos acima de 600 nós e pixel ratio limitado a 1,5.
- **Design afinado** com as diretrizes do [Impeccable](https://github.com/pbakaus/impeccable)
  para painéis de ferramenta:
  - ícones SVG próprios, de um só traço, em vez de emoji e caracteres;
  - sem gradientes decorativos, barras de um só lado nem vidro desfocado;
  - a cor de destaque só nas ações primárias e na seleção;
  - saúde do ambiente com os problemas primeiro e o que está bem em linhas compactas;
  - contraste ≥ 4,5:1 nos textos secundários, números tabulares, cores de seleção,
    foco e barras de rolagem;
  - respeita «reduzir movimento»;
  - em ecrã estreito, a barra lateral fica só com ícones.
- O impacto de uma tabela inclui o model que a declara.

## 0.2.0 — 2026-12-12

- **Painel novo**, com navegação lateral e tema escuro/claro:
  - **Início**: último e próximo backup, espaço livre no destino e saúde do
    ambiente. Cada falha traz uma dica de correção.
  - **Backups**: gráfico de tamanhos, destinos com espaço e retenção com sugestão.
  - **Agenda**: linha do dia, com as tarefas do Windows que já chamam o projeto.
  - **Código e RAG**, **Histórico** (logs) e **Avançado** (JSON).
- **Mapa do projeto em 3D/2D** (`3d-force-graph`, servido localmente):
  - classes, tabelas, views e grupos de rotas;
  - subsistemas detetados pelas ligações, sem os nós-ponte;
  - pesquisa, detalhe (usa / usado por / métodos / rotas), «impacto de mudar»,
    caminho entre dois nós e avisos (views em falta, métodos sem chamada);
  - cores, tipos visíveis, vistas guardadas e abrir no editor (`ui.editor`).
- **Servidor do painel residente**:
  - `ui --fundo`, `--parar`, `--novo-codigo`;
  - reaproveita um painel já a correr;
  - o código de acesso mantém-se entre arranques;
  - `start` lança-o (`--sem-painel` para não lançar).
- A página avisa quando perde a ligação, mostra o comando para relançar e volta a
  ligar-se sozinha. Antes, mostrava «Failed to fetch».
- `doctor`: cada verificação tem uma dica de correção. Verifica também o container
  da BD do dump.
- O teste do backup usa o `tar` do sistema no Windows: o do Git Bash não lê zip.

## 0.1.0 — 2026-12-12

Primeira versão.

- Grafo de código PHP com tree-sitter (WASM) em SQLite, incremental, com
  inferência de tipos simples e resolução de herança.
- Comandos `onde`, `quem-chama`, `chama`, `rota`, `impacto` e `relatorio`
  (GRAPH_REPORT.md), todos com saída `--json`.
- Adaptador `php-mvc`: rotas CoffeeCode, Models DataLayer → tabelas, views Plates.
- Recorte de métodos PHP: `mapa`, `metodo`, `grep`.
- RAG incremental com ChromaDB e Ollama: `indexar` e `perguntar`.
- Hooks do git que convivem com hooks já existentes.
- Backup em zip:
  - streaming a partir das origens;
  - não gera zip quando nada mudou;
  - verificação no destino;
  - retenção;
  - espelho git;
  - dump da BD a quente.
- Agendamento no Windows (XML): executa ao ligar se falhou a hora, sem janela.
- Página de configuração local, com código de acesso, CSP e verificação de `Host`.
