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

## Página de configuração (`faststunt ui`)

- Escuta só em `127.0.0.1`.
- A cada arranque gera um **código de acesso aleatório**. Vai no fragmento do URL
  (`#t=...`), que nunca é enviado ao servidor nem fica em logs, e passa para o
  `sessionStorage`. Toda a API exige esse código no cabeçalho `X-Faststunt-Token`,
  comparado em tempo constante.
- O cabeçalho `Host` é verificado, o que impede ataques de *DNS rebinding*.
- Tem CSP restritiva (sem scripts inline, `frame-ancestors 'none'`) e só aceita
  pedidos com corpo em JSON, até 1 MB.
- Todo o conteúdo dinâmico entra na página por `textContent`, nunca `innerHTML`.
- Os ids de log são validados (`^[\w-]+$`), o que impede *path traversal*.
- As ações da página só lançam comandos fixos do faststunt, nunca comandos livres.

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
