# Changelog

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
