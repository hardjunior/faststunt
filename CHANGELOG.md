# Changelog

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
