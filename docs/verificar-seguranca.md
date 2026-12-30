# Página «Segurança»

Mostra, por risco, o que alguém podia tentar e o que se encontrou no projeto. Só lê
ficheiros: não envia pedidos ao site, não corre código do projeto e não altera nada.
Como o próprio faststunt se protege está em [seguranca.md](seguranca.md).

Os pontos tratam-se em [«Por corrigir»](pontos.md), onde a segurança vem primeiro dentro
de cada gravidade. Cada um diz **o que é**, **o que pode acontecer**, **como confirmar** e
**como corrigir**, quase sempre com um exemplo.

| Risco | O que se procura |
| --- | --- |
| Injeção | valores do pedido que chegam a SQL, comandos, `eval`/`unserialize` ou a um endereço que o servidor abre |
| Entrar sem autorização | endereços sem sessão que não foram declarados públicos; gravações sem sessão, ou só com a sessão |
| Dados de outras pessoas | procuras pelo código tal como vem no pedido, sem ver o dono nem o nível |
| Ficheiros expostos | nomes de ficheiros que vêm do pedido, envios sem ver o tipo, cópias e configurações na pasta pública, PHP que se abre diretamente |
| Senhas no código | senhas, chaves e `.env` no repositório. **O valor nunca é mostrado nem guardado**, só o ficheiro e a linha |
| Ataques pelo browser | valores do pedido escritos na página (XSS), GET que gravam, redirecionamentos, CORS aberto, cookies sem proteção |
| Robôs e IA | falta de limite de pedidos, de `robots.txt` e de `X-Robots-Tag` |
| Defesas do servidor | cabeçalhos do browser, certificados por confirmar, erros à vista, senhas em MD5, códigos previsíveis |

A página mostra também **todos os endereços que se abrem sem sessão** (os declarados
públicos e os outros) e o **estado de cada projeto** de que o faststunt cuida.

## Como se segue um valor

O faststunt lê o PHP e acompanha o que vem de `$_GET`, `$_POST`, `$_REQUEST`, `$_COOKIE`,
`$_FILES`, dos parâmetros das rotas e do endereço, de variável em variável e de método em
método, até ao sítio perigoso. Cala-se quando o valor passa por uma conversão para número,
por uma lista de valores aceites (`in_array`, `LISTA[$x] ?? null`), por uma expressão presa
ao início (`preg_match('/^…')`), por um parâmetro da consulta ou por uma função de escape.

## O que não vê

- Um valor que foi guardado na base de dados e só depois aparece na página.
- Permissões decididas por regras do negócio: diz onde não se vê a verificação, não se ela
  está certa.
- O que está só no servidor ou num serviço à frente dele (firewall, limite de pedidos).
- Injeções em código que não seja PHP.

«Nada encontrado» quer dizer isso mesmo, não é garantia. O que não deu para verificar
aparece como **não verificado**, com a razão.

## Configuração

Só no ficheiro. Sem nada, procura a pasta pública e usa as pastas de `codigo`.

```json
"seguranca": {
  "publica": ["public"],
  "pastas": [],
  "ignorar": ["legado/"],
  "limpa": ["soNumero"],
  "limite": ["rateLimit"]
}
```

| Campo | Para quê |
| --- | --- |
| `publica` | a pasta que o servidor mostra a todos (vazio = `public`, `public_html`, `www`, `htdocs` ou `web` com um index) |
| `pastas` | onde está o código (vazio = `codigo.pastas`) |
| `ignorar` | pedaços de caminho a saltar |
| `limpa` | funções do projeto que limpam ou confirmam um valor |
| `limite` | nomes que mostram que há limite de pedidos |

Os nomes das verificações de sessão, de nível e de CSRF, e os ficheiros de rotas públicas,
são os de `diagrama.raias` (ver [diagramas.md](diagramas.md)).

## No terminal

```
faststunt seguranca              # por risco; --todos mostra tudo, --json para programas
faststunt projetos               # o estado de cada projeto; --atualizar verifica-os de novo
```

`seguranca` sai com 0 (em ordem), 1 (pontos graves ou médios em aberto) ou 2 (não conseguiu
verificar): serve de ferramenta com `"avisoSe": [1]`, ou de passo antes de publicar.

Um projeto entra na lista na primeira vez que o painel, `seguranca` ou `pontos` correm nele.
A lista (`~/.faststunt/projetos.json`) guarda só os caminhos.
