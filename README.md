# faststunt

[![Testes](https://github.com/hardjunior/faststunt/actions/workflows/testes.yml/badge.svg)](https://github.com/hardjunior/faststunt/actions/workflows/testes.yml) [![npm](https://img.shields.io/npm/v/faststunt)](https://www.npmjs.com/package/faststunt)

> **EN:** Code map for AI agents (tree-sitter AST graph + RAG + PHP method slicing),
> scheduled backups and git hooks — one installable CLI with a local config page.
> Docs are in Portuguese.

Um só comando para dar autonomia a agentes de IA num projeto de código, e para
proteger esse projeto:

- **Mapa do código**: grafo por AST (tree-sitter) em SQLite. Responde a "quem chama
  isto?", "o que parte se eu mudar esta tabela?" ou "por onde passa esta rota?" sem
  ler ficheiros inteiros.
- **Recorte de métodos PHP**: só o método de que precisas, com linhas e tokens estimados.
- **RAG incremental**: ChromaDB + Ollama, tudo local.
- **Backup** em zip, para um ou mais destinos, com retenção, dump da BD a quente e
  espelho git.
- **Agendamento automático** (Agendador de Tarefas do Windows) e **hooks do git** que
  mantêm tudo atualizado.
- **Painel local** (`faststunt ui`):
  - saúde do ambiente com dicas de correção;
  - backups com gráfico de tamanhos, espaço nos destinos e sugestão de retenção;
  - agenda do dia, incluindo as tarefas do Windows já existentes;
  - histórico com logs.
- **Mapa do projeto em 3D/2D**:
  - classes, tabelas, views e rotas agrupadas por subsistema;
  - pesquisa, «impacto de mudar», caminho entre dois nós e avisos;
  - cores, tipos visíveis e vistas guardadas personalizáveis;
  - abre o ficheiro no editor.
- **Git e IA**:
  - o que está staged, modificado ou novo, com linhas +/- e ramo à frente/atrás;
  - que conversa do Claude Code ou do Codex mexeu em cada ficheiro desde o último
    commit, e os ficheiros mexidos por mais de uma conversa;
  - só leitura: nunca faz add, commit nem push, e não lê o texto das conversas;
  - **plano de commits**: agrupa por conversa, junta os ficheiros sem conversa pelo
    domínio e ordena pelas dependências do código; copias os comandos e decides;
  - **agrupar por conversa**: um bloco por conversa, só com o que ela fez, com uma
    mensagem de commit sugerida e editável e «Copiar comandos»; os ficheiros de várias
    conversas escolhem o bloco, os sem conversa agrupam-se pelo domínio;
  - o cartão das conversas recolhe numa faixa estreita; num cartão estreito, cada
    ficheiro ocupa duas linhas (nome inteiro em cima).
- **Entender o projeto**:
  - as camadas (rotas → controllers → serviços → models → tabelas) e as áreas do
    negócio em cartões, com drill-down (duplo clique) e Esc para voltar;
  - o que cada peça faz em linguagem simples, as ligações explicadas e «Abrir código»;
  - tour guiado pelo projeto e procura por nome, explicação ou etiqueta;
  - explicações escritas pelo Ollama local (`faststunt entender`), incrementais.
- **Diagramas**:
  - as tabelas e como se ligam (chaves reais e ligações prováveis), as vistas com UNION,
    os procedimentos e os triggers, por área do negócio ou à volta de uma peça;
  - as classes em UML, com atributos, métodos e herança;
  - o percurso de cada pedido em raias, do endereço até aos dados, com pistas a rever;
  - melhorias sugeridas por gravidade, com motivo e SQL (que o painel nunca corre);
  - exporta em SVG e Mermaid.
- **Segurança**: injeção, endereços sem autorização, dados de outros, senhas no código, robôs
  e IA…, com o que pode acontecer e como corrigir, e o estado de todos os teus projetos
  (`faststunt seguranca` e `faststunt projetos` no terminal).
- **Por corrigir**: tudo o que as outras páginas encontraram, num só sítio, com o que se
  decidiu sobre cada ponto (`faststunt pontos` no terminal).
- **Esquema da base de dados**:
  - grafo dos schemas e das tabelas ou colunas que ainda não estão iguais em todos,
    com explicação em linguagem simples e quem usa cada tabela no código;
  - percurso guiado pela ordem de resolução, legenda que filtra e pesquisa;
  - «Passar ao chat»: um Markdown com o estado, as regras do projeto e os pontos,
    pronto a entregar a uma conversa do projeto. Só leitura.
- **Ferramentas e saúde do projeto**:
  - as ferramentas de uso diário do projeto (testes, auditorias, complexidade,
    sintaxe, estado da BD) num clique, com log ao vivo e histórico;
  - «Validar o projeto» corre todas as verificações e resume em «Saúde do projeto»;
  - `faststunt sintaxe` verifica JS (`node --check`) e PHP (`php -l`, também em Docker).
  - operações que alteram dados (migrate, criar tenants...) mostram o comando exato e
    pedem confirmação; começam em «só mostrar» (`--pretend`);
  - `faststunt ambiente` verifica containers e sites.
- **Docker** (página e `faststunt docker`):
  - motor, serviços do compose com estado, saúde e portas; abre o Docker Desktop se
    estiver parado;
  - arrancar, parar, reiniciar e reconstruir um serviço ou todos, registo de cada
    serviço e um botão Terminal que abre uma janela já dentro do contentor;
  - comandos rápidos do dia a dia e, se a ligares, uma consola para comandos soltos;
  - `docker.arrancarNoInicio` põe o `faststunt start` a arrancar o Docker.

Inspirado no [Graphify](https://github.com/Graphify-Labs/graphify): grafo por AST,
perguntas `callers`/`callees`/`path`, relatório de hubs e hooks do git.

## Instalar

Requer **Node ≥ 22.5**, porque usa o `node:sqlite` incluído no Node. Não compila
nada: o tree-sitter vem em WASM.

```bash
npm install -g faststunt
# ou, sem instalar:
npx faststunt help
```

Na raiz do projeto:

```bash
faststunt init --adaptador php-mvc   # cria faststunt.config.json e instala os hooks do git
faststunt doctor                     # verifica o ambiente
faststunt start                      # grafo + relatório + RAG em segundo plano
faststunt                            # abre o painel: saúde, mapa 3D, backups e agenda
                                     # (de qualquer pasta: lembra-se do último projeto)
```

## Comandos

| Comando | O que faz |
|---|---|
| `init [--adaptador php-mvc]` | cria `faststunt.config.json` e instala os hooks |
| `start [--sem-painel]` | arranque: verifica, atualiza o grafo e o relatório, lança o RAG e o painel em segundo plano |
| `doctor` | Node, git, hooks, Chroma, Ollama, destinos do backup, Docker, container da BD — com dica para cada falha |
| `ui [--fundo] [--sem-abrir] [--porta N]` | painel em `http://127.0.0.1:4777`. Se já estiver a correr, reaproveita-o. `--fundo` deixa-o a correr sem janela |
| `ui --parar` / `ui --novo-codigo` | para o painel / gera um novo código de acesso |
| `mapa <ficheiro\|pasta>` | métodos com linhas e tokens; numa pasta, o peso de cada ficheiro |
| `metodo <ficheiro> <m>... [--skeleton] [--no-doc]` | só o(s) método(s), com ou sem esqueleto da classe |
| `grep <regex> [pasta]` | métodos cujo nome ou corpo casa o padrão |
| `onde <nome>` | onde está definido (classe, método, rota, model) |
| `quem-chama <Classe::m\|m\|Classe\|tabela:x\|view:x> [--certos]` | quem usa |
| `chama <Classe::m\|Classe>` | o que esse código chama |
| `rota <nome\|/caminho>` | rota → controller → métodos → models → tabelas → views |
| `impacto <Classe\|Classe::m\|tabela:x> [--profundidade 3]` | o que é afetado (inclui rotas) |
| `relatorio` | `GRAPH_REPORT.md`: hubs, rotas partidas, views em falta, métodos sem chamada |
| `indexar [--colecao X] [--force] [--fundo]` | RAG incremental |
| `perguntar "texto" [--n 5]` | pergunta semântica ao RAG |
| `backup [--modo rapido\|completo] [--simular] [--sem-sync] [--sem-preflight]` | backup |
| `agendar [--aplicar\|--remover]` | tarefas no Agendador do Windows |
| `hooks instalar\|remover\|estado` | hooks do git |
| `docker [estado]` | motor, serviços do compose, estado e portas |
| `docker arrancar\|parar\|reiniciar\|reconstruir [serviço]` | ação no compose, de um serviço ou de todos |
| `docker registo <serviço>` / `docker desktop` | últimas linhas do registo / abre o Docker Desktop |

Todos aceitam `--json` (saída para agentes) e `--config <ficheiro>`.
Códigos de saída: **0** ok · **1** erro · **2** não encontrado · **3** sem configuração.

### Exemplo

```text
$ faststunt rota produto.listar
rota produto.listar  GET /produto  (src/Routes/web.php:46)
  handler: ProdutoController::listar
  ProdutoController::listar  src/Controllers/ProdutoController.php:39-52
    ProdutoController::filtros  src/Controllers/ProdutoController.php:60-81
    Produto::ativos  src/Models/Produto.php:22-35
  models: Produto -> produto | Stock -> stock
  views: produto/lista
```

## Para agentes de IA

Acrescenta ao `CLAUDE.md` ou `AGENTS.md` do projeto:

```markdown
Antes de ler ficheiros PHP inteiros, usa o faststunt (saída curta, --json disponível):
- `faststunt onde X` / `faststunt quem-chama Classe::metodo` / `faststunt rota nome`
- `faststunt impacto tabela:x` antes de mudar uma tabela ou classe muito usada
- `faststunt metodo <ficheiro> <metodo>` para ler só um método
- `faststunt perguntar "..."` para procurar por significado
```

## Como funciona

- **Grafo**: tree-sitter PHP → SQLite (`<dados>/graph.db`). É incremental por
  mtime+tamanho, e cada pergunta atualiza o grafo antes de responder. Num projeto
  real com 1644 ficheiros: ~2 s do zero, ~50 ms incremental.
  - Chamadas `$this->m()`, `Classe::m()` e `new Classe` são **certas**.
  - `$obj->m()` também é certa quando o tipo se infere: `$v = new X`, parâmetro
    tipado, propriedade tipada ou atribuída. O resto fica como **provável**.
  - Os métodos herdados resolvem-se pela cadeia `extends`.
- **Adaptadores** acrescentam o que é próprio de um framework (rotas, tabelas,
  views). Vem incluído o `php-mvc`, para o router CoffeeCode, o DataLayer e o Plates.
  Escrever um novo: [docs/adaptadores.md](docs/adaptadores.md).
- **Recorte de métodos**: lexer que respeita strings, heredocs e comentários, por
  isso as chavetas dentro de texto não confundem as fronteiras dos métodos.
- **RAG**: só re-embeda ficheiros alterados e apaga os chunks de ficheiros que
  desapareceram. Usa um trinco por coleção. Os embeddings vêm do Ollama local,
  sem chaves de API.
- **Hooks do git** (`post-commit`, `post-merge`, `post-checkout`, `post-rewrite`):
  - atualizam o grafo logo a seguir e o RAG em segundo plano;
  - ficam num bloco marcado, por isso hooks que já existam ficam intactos;
  - nunca fazem falhar a operação do git.
- **Backup**:
  - zip em streaming a partir das origens, sem pasta temporária;
  - não gera zip quando nada mudou;
  - cópia para cada destino via `.part`, com verificação de tamanho;
  - retenção opcional, espelho git de uma pasta;
  - dump da BD a quente: o `mariadb-dump` corre dentro do container e a senha não sai de lá.
- **Agendamento**: tarefas `faststunt\<projeto>-*` criadas a partir de XML. Correm
  quando o PC ligar se falharam a hora marcada, também com bateria, sem janela e
  uma de cada vez.
- **Página** (`faststunt ui`): ver [docs/seguranca.md](docs/seguranca.md).
  - **Sem relógios**: a página não pergunta de tantos em tantos segundos. Fica ligada
    a `/api/eventos` (Server-Sent Events) e o servidor avisa quando algo muda. Em
    repouso não corre nada: o git, o histórico e a configuração chegam pelo próprio
    sistema de ficheiros (`fs.watch`), as ferramentas, o Docker e o agendamento
    avisam quando acabam. Os vigias só existem com uma página aberta; escondida mais
    de 1 minuto, a página desliga-se e recarrega ao voltar.
  - A lista do Agendador do Windows é uma só consulta, sem bloquear o servidor, e
    fica guardada até se aplicar ou correr uma tarefa, ou até uma execução acabar.

## Documentação

- [docs/configuracao.md](docs/configuracao.md): todas as opções do `faststunt.config.json`
- [docs/adaptadores.md](docs/adaptadores.md): como escrever um adaptador
- [docs/ferramentas.md](docs/ferramentas.md): a página Ferramentas e `faststunt sintaxe`
- [docs/docker.md](docs/docker.md): a página Docker e `faststunt docker`
- [docs/entender.md](docs/entender.md): a página Entender, as áreas do negócio e o `faststunt entender`
- [docs/diagramas.md](docs/diagramas.md): a página Diagramas e o formato JSON que ela lê
- [docs/verificar-seguranca.md](docs/verificar-seguranca.md): a página Segurança: os riscos, o que se verifica, o que não se vê e a configuração;
- [docs/pontos.md](docs/pontos.md): a página Por corrigir, os estados e o comando `pontos`
- [docs/esquema.md](docs/esquema.md): a página Esquema e o formato JSON que ela lê
- [docs/publicar.md](docs/publicar.md): como sai uma versão (tag → testes → npm → release)
- [docs/seguranca.md](docs/seguranca.md): o que o faststunt faz com credenciais e dados
- [CHANGELOG.md](CHANGELOG.md)

## Testes

```bash
npm test
```

O teste de paridade com um `extract_php.py` de referência só corre com
`FASTSTUNT_PARIDADE=<pasta>` definido e com Python instalado.

## Limitações conhecidas

- A análise de código é só PHP, por agora. O RAG indexa qualquer texto.
- O agendamento está implementado para Windows. O resto funciona em qualquer SO.
- O `npm audit` assinala `minimatch` (via `archiver` → `readdir-glob`). Só é usado
  por `archiver.glob()`/`directory()`, que o faststunt não chama: os ficheiros são
  sempre passados um a um.

## Licença

[MIT](LICENSE)
