# Configuração — `faststunt.config.json`

O faststunt procura o `faststunt.config.json` a subir a partir da pasta atual, tal
como o git procura o `.git`. Também se pode indicar com `--config <ficheiro>`.
Os caminhos relativos são relativos à pasta onde está o ficheiro.

Só é preciso escrever o que muda. O resto usa os valores por omissão de
`src/config.js`. A página `faststunt ui` edita este ficheiro.

## Exemplo

```json
{
  "projeto": "loja",
  "dados": "data/faststunt",
  "codigo": {
    "repo": ".",
    "pastas": ["src"],
    "extensoes": [".php"],
    "ignorar": ["vendor", "node_modules", ".git"]
  },
  "adaptador": { "nome": "php-mvc", "views": "src/View" },
  "rag": {
    "ativo": true,
    "chroma": "http://localhost:8000",
    "ollama": "http://localhost:11434",
    "modelo": "bge-m3",
    "manifesto": "data/rag",
    "colecoes": { "loja_codigo": ["src", "docs"] }
  },
  "hooks": { "git": true, "ragEmSegundoPlano": true },
  "backup": {
    "nome": "LOJA_BACKUP",
    "local": ".",
    "destinos": ["E:/Backups/loja"],
    "manter": 14,
    "saltarSemAlteracoes": true,
    "itens": [
      { "origem": "*.env" },
      { "origem": "config", "destino": "config" },
      { "origem": "storage/uploads", "destino": "uploads", "excluir": ["cache"], "opcional": true }
    ],
    "dumpBd": { "ativo": true, "container": "loja-db", "envSenha": "MARIADB_ROOT_PASSWORD" }
  },
  "agendamento": {
    "backupRapido": { "ativo": true, "tipo": "horas", "intervaloHoras": 4, "hora": "09:00" },
    "backupCompleto": { "ativo": true, "tipo": "diario", "hora": "02:00" }
  }
}
```

## Referência

### Geral

| Chave | Omissão | Descrição |
|---|---|---|
| `projeto` | `"projeto"` | nome curto; aparece nos nomes das tarefas agendadas |
| `dados` | `"data/faststunt"` | onde ficam grafo, logs, histórico e estado. Pode apagar-se: regenera-se |
| `ui.porta` | `4777` | porta do painel (só em 127.0.0.1) |
| `ui.tema` | `"escuro"` | tema inicial (`escuro` ou `claro`); o botão «Tema» muda-o por navegador |
| `ui.editor` | `"vscode://file/{ficheiro}:{linha}"` | endereço para abrir um ficheiro no editor a partir do mapa. Outros exemplos: `cursor://file/{ficheiro}:{linha}`, `phpstorm://open?file={ficheiro}&line={linha}`. `javascript:`/`data:` são recusados |

### `ui.mapa`: o mapa do projeto

O mapa guarda aqui as escolhas feitas no painel com «Guardar como padrão» e «Guardar vista».

| Chave | Omissão | Descrição |
|---|---|---|
| `dimensoes` | `3` | `3` ou `2` |
| `agrupar` | `"comunidade"` | `comunidade` (subsistemas detetados pelas ligações), `tipo` ou `pasta` |
| `colorir` | `"tipo"` | `tipo` ou `grupo` |
| `ocultar` | `["migracao","teste"]` | tipos escondidos ao abrir (`controller`, `model`, `service`, `helper`, `classe`, `tabela`, `view`, `rota`, ...) |
| `tamanho` | `1` | escala dos nós |
| `etiquetas` | `true` | nomes dos nós mais ligados sempre visíveis |
| `hub` | `25` | a partir de quantas ligações um nó é «ponte»: não entra na deteção de subsistemas, para não juntar tudo num só |
| `cores` | `{}` | cor por tipo, ex. `{ "controller": "#4f8cff" }` (só `#rrggbb`) |
| `tipos` | `[]` | tipos extra pelo caminho do ficheiro, testados antes dos padrões: `[{ "tipo": "repositorio", "padrao": "/Repositories?/i" }]` |
| `vistas` | `[]` | vistas guardadas: `{ nome, pesquisa, ocultar, agrupar, colorir }` |

### `codigo`: o que entra no grafo

| Chave | Omissão | Descrição |
|---|---|---|
| `repo` | `"."` | repositório git onde instalar os hooks |
| `pastas` | `["src"]` | pastas analisadas |
| `extensoes` | `[".php"]` | extensões analisadas |
| `ignorar` | `vendor`, `node_modules`, `.git`, ... | nomes de pastas a saltar |

### `adaptador`

Pode ser `null`, `"php-mvc"`, `{ "nome": "php-mvc", ...opções }` ou o caminho para
um módulo teu (`"./meu-adaptador.js"`). Ver [adaptadores.md](adaptadores.md).
Opções do `php-mvc`:

| Opção | Descrição |
|---|---|
| `rotas` | regex do caminho dos ficheiros de rotas. Omissão: `(^\|/)Routes/[^/]+\.php$` |
| `modelBase` | classes-base dos Models. Omissão: `["DataLayer"]` |
| `views` | pasta das views. Serve para o relatório listar as views em falta |

### `rag`

| Chave | Omissão | Descrição |
|---|---|---|
| `ativo` | `false` | liga o RAG |
| `chroma` / `ollama` | `localhost:8000` / `localhost:11434` | serviços locais |
| `modelo` | `bge-m3` | modelo de embeddings no Ollama. Mudar obriga a `indexar --force` |
| `manifesto` | `data/rag` | estado incremental, um JSON por coleção |
| `colecoes` | `{}` | `{ "nome": ["pasta", ...] }` |
| `extensoes` | `.php .js .ts .md .json` | o que se indexa |

### `hooks`

| Chave | Omissão | Descrição |
|---|---|---|
| `git` | `true` | o `init` e o `start` instalam os hooks |
| `ragEmSegundoPlano` | `true` | reindexa o RAG depois de cada commit/merge/checkout |

### `backup`

| Chave | Omissão | Descrição |
|---|---|---|
| `nome` | `"BACKUP"` | prefixo do zip: `<nome>_AAAAMMDD_HHMMSS.zip` |
| `local` | `"."` | onde o zip é criado. É apagado depois de chegar a todos os destinos |
| `destinos` | `[]` | pastas de destino (disco externo, Google Drive, rede) |
| `manter` | `0` | quantos zips manter em cada destino. `0` = todos |
| `saltarSemAlteracoes` | `true` | não gera zip se nenhum ficheiro mudou desde o último backup com sucesso |
| `pararDocker` | `false` | faz `docker compose down/up` em `composeDir` à volta do zip |
| `itens[]` | `[]` | o que entra no zip (ver abaixo) |
| `preflight` | `{ativo, comando, cwd}` | comando corrido antes do backup (modo completo). Nunca bloqueia |
| `sync` | `{ativo, script, env}` | script bash corrido com o git-bash (modo completo). `env` = variáveis extra |
| `gitEspelho` | `{ativo, origem, destino, excluir}` | espelha `origem` para `destino` e faz commit local (push se houver remote) |
| `dumpBd` | `{ativo, container, utilizador, envSenha, bases}` | `mariadb-dump` a quente dentro do container, guardado em `bd/dump.sql` no zip |
| `modos` | `rapido`, `completo` | que passos corre cada modo |

**Itens**: `{ "origem": "...", "destino": "...", "excluir": [...], "opcional": true }`

- `origem` pode ser uma pasta, um ficheiro ou um padrão no nome (`*.ini`, `env/*.ini`).
- `destino` é o caminho dentro do zip. Por omissão: o nome da pasta, ou a raiz do zip para padrões.
- `excluir` são nomes de pastas ou ficheiros a saltar.
- `opcional: true` não avisa se a origem não existir.
- Os links simbólicos e as junctions ficam de fora.

**`dumpBd`**: `envSenha` é o **nome** da variável de ambiente *dentro do container*
que tem a senha (ex.: `MYSQL_ROOT_PASSWORD`). A senha nunca é lida pelo faststunt.

### `agendamento`

Três tarefas: `backupRapido`, `backupCompleto` e `indexar`. Cada uma aceita:

| Chave | Valores |
|---|---|
| `ativo` | `true`/`false` |
| `tipo` | `"horas"` (a cada N horas), `"diario"`, `"semanal"` |
| `hora` | `"HH:MM"`: hora da execução, ou hora de início no tipo `horas` |
| `intervaloHoras` | 1–23 (tipo `horas`) |
| `dias` | `["seg","qua","sex"]` (tipo `semanal`) |

`faststunt agendar --aplicar` (ou o botão na página) cria, atualiza e remove as
tarefas no Windows conforme o que estiver ligado.

### `ferramentas`: a página «Ferramentas»

Comandos de uso diário do projeto. Formato, argumentos, marcadores e regras de
segurança: [ferramentas.md](ferramentas.md). Só se mudam no ficheiro: a página
recusa guardar alterações a `ferramentas`.

### `docker`: a página «Docker»

```json
"docker": { "pasta": "docker", "arrancarNoInicio": false, "ligacoes": [], "comandos": [], "consolaLivre": false }
```

Pasta do compose, arranque automático, ligações, comandos rápidos, consola e
terminal: [docker.md](docker.md). A página muda `pasta`, `arrancarNoInicio` e
`ligacoes`; `comandos`, `consolaLivre`, `terminal` e `desktop` só no ficheiro.

### `ia`: o separador «Git e IA»

```json
"ia": { "ativo": true, "dias": 14, "fontes": [] }
```

- `ativo: false` mostra só o estado do git, sem ler conversas.
- `dias` (1–365): só entram as conversas com atividade nesse período.
- `fontes`: onde procurar. Vazio usa as pastas por omissão:
  - Claude Code: `CLAUDE_CONFIG_DIR/projects` ou `~/.claude/projects`
    (os subagentes contam para a conversa que os lançou);
  - Codex: `CODEX_HOME` ou `~/.codex` (`sessions/` e `session_index.jsonl`).

  Para outras pastas: `[{ "tipo": "claude", "pasta": "D:/.claude/projects" }, { "tipo": "codex", "pasta": "..." }]`.

O repositório é o de `codigo.repo`. Uma edição conta como «por commitar» quando o
ficheiro ainda está por commitar e a edição é posterior ao último commit desse
ficheiro. Ficheiros «sem conversa» foram editados à mão, por um script ou por uma
conversa fora do período.
