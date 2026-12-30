# Página «Esquema»

Mostra onde os schemas de um projeto multi-tenant ainda não estão iguais: um grafo
que explica, um painel em linguagem simples por ponto, um percurso guiado pela ordem
de resolução e uma passagem pronta para entregar a uma conversa do projeto.

O painel **só lê**: corre um comando do ficheiro de configuração e nunca altera a
base de dados.

## Configuração (só no ficheiro)

```json
"esquema": {
  "comando": ["docker", "exec", "app-php", "php", "tools/consola.php", "schema:check", "--json"],
  "cwd": "{repo}",
  "regras": [
    "Esperar aprovação antes de alterar a base de dados.",
    "PHP só via Docker."
  ]
}
```

- `comando`: lista de argumentos, sem shell. `node` usa o Node do faststunt. Aceita
  `{raiz}`, `{dados}` e `{repo}`.
- `regras`: seguem na passagem ao chat, na secção «Regras do projeto».
- A página de configuração não pode mudar esta secção (como as ferramentas).

## O JSON que o comando devolve

Avisos antes do JSON são ignorados: a leitura começa na primeira linha que abre com `{`.

```json
{
  "gerado": "2026-12-18T22:52:39+00:00",
  "ambitos": [
    {
      "ambito": "central",
      "schemas": ["s_a", "s_b"],
      "tipo":   { "tabela.coluna": { "s_a": "varchar(50) NULL", "s_b": "varchar(80) NULL" } },
      "coluna": { "tabela.coluna": ["s_b"] },
      "so_em":  { "tabela": ["s_a"] },
      "fix": {
        "alterar": [{ "schema": "s_b", "tabela": "t", "coluna": "c", "de": "…", "para": "…", "sql": "ALTER TABLE …" }],
        "mao":     [{ "coluna": "tabela.coluna", "motivo": "…" }]
      }
    }
  ],
  "vistas_alheias": { "schema.vista": ["outro_schema"] }
}
```

- `coluna`: colunas em falta → schemas onde faltam.
- `so_em`: tabelas que não estão em todos → schemas onde existem.
- `fix` é opcional: o que uma correção automática faria (só simulação) e o que fica à mão.

## Quem usa cada tabela

Vem do grafo do Mapa do projeto (`faststunt grafo`): as ligações de Models,
Controllers e rotas às tabelas. Uma tabela sem uso exato, mas cujo nome sem prefixo
(`app_menu` → `menu`) é usado, aparece como «versão nova no código». Código fora das
pastas indexadas não entra.

## Ordem do percurso

1. Colunas em falta · 2. Tipos diferentes · 3. Vistas com schemas alheios ·
4. Tabelas só nalguns schemas, usadas · 5. com versão nova · 6. sem uso (provável legado).

## Passar ao chat

`POST /api/esquema/passagem` (`{ "ids": [...] }` opcional, para só alguns pontos) gera
o Markdown e grava-o em `<dados>/passagens/esquema-AAAAMMDD-HHMM.md`. Na página:
«Copiar texto» ou «Copiar pedido» (uma frase a pedir que a conversa leia o ficheiro).
