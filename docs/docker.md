# A página Docker e `faststunt docker`

Arranca, para e acompanha o `docker compose` do projeto sem abrir o terminal.

## O que a página tem

- **Motor e pasta**:
  - mostra se o Docker está a correr e qual o compose que está a usar;
  - se o motor estiver parado, tem um botão «Abrir o Docker Desktop». A página
    acompanha até o motor responder;
  - mostra também as ligações configuradas (site, phpMyAdmin, Mailpit...).
- **Acompanhar ao vivo** (interruptor, desligado por omissão):
  - desligado, a página não corre nada em repouso. Atualiza quando a abres, quando
    voltas a ela e depois de cada ação feita aqui. Enquanto o Docker Desktop abre ou
    um contentor está «a arrancar», volta a ver de 5 em 5 s, no máximo 3 minutos;
  - ligado, abre um único `docker events` (só lê eventos dos contentores desta pasta)
    e a página atualiza no momento em que um contentor arranca, pára ou muda de saúde;
  - com ele ligado, a página mostra o que está a gastar: memória do processo
    `docker events` (medida a cada 30 s), memória e CPU do painel (a cada 10 s),
    eventos recebidos e tempo ligado, com linhas dos últimos 10 minutos;
  - desliga-se sozinho 15 minutos depois de fechares o painel (ou de nenhuma página
    estar aberta), quando o Docker pára e quando o painel fecha. Ao desligar, mostra
    o resumo: quanto tempo esteve ligado, eventos e memória máxima.
- **Serviços**: um por linha, com estado, saúde (healthcheck) e portas. As portas web
  abrem no browser. Cada serviço tem:
  - Arrancar ou Parar;
  - Reiniciar;
  - Registo, com as últimas 300 linhas;
  - Terminal, que abre uma janela do Windows Terminal (ou da consola clássica) já
    dentro do contentor, para comandos interativos como `bash` ou `mysql`.
- **Arrancar tudo, Reiniciar tudo, Parar tudo, Reconstruir**:
  - correm `compose up -d`, `restart`, `stop` e `up -d --build`;
  - «Parar tudo» e «Reconstruir» pedem que se escreva a palavra antes de correr.
- **Comandos rápidos**: os do dia a dia (`npm run build`, `composer install`...),
  definidos no ficheiro de configuração.
- **Consola**: escreve um comando e vê o resultado na página. Vem desligada (ver em
  baixo).
- **Configuração**: muda a pasta do compose (verifica enquanto escreves), liga o
  arranque automático e edita as ligações.

Cada ação, comando rápido e comando da consola fica no Histórico, com o log
completo (filtro «Docker»).

## Configuração

```json
"docker": {
  "pasta": "docker",
  "arrancarNoInicio": false,
  "ligacoes": [
    { "nome": "Site", "url": "http://localhost:8080" },
    { "nome": "phpMyAdmin", "url": "http://localhost:8081" }
  ],
  "terminal": { "php": "bash", "mailpit": "sh" },
  "comandos": [
    {
      "id": "build",
      "nome": "Build do frontend",
      "descricao": "npm run build dentro do contentor php",
      "servico": "php",
      "pasta": "/var/www/html",
      "comando": ["npm", "run", "build"],
      "tempoMax": 900
    },
    {
      "id": "composer-install",
      "nome": "composer install",
      "servico": "php",
      "comando": ["composer", "install", "--no-interaction"],
      "confirmar": "composer"
    }
  ],
  "consolaLivre": false,
  "desktop": ""
}
```

| Campo | Para quê | Onde se muda |
|---|---|---|
| `pasta` | pasta do `docker-compose.yml` (ou `compose.yaml`). Vazio = `backup.composeDir`. O backup também usa esta pasta | página ou ficheiro |
| `arrancarNoInicio` | `faststunt start` abre o Docker Desktop, se for preciso (espera até 2 min), e faz `compose up -d` antes do resto | página ou ficheiro |
| `ligacoes` | atalhos no cartão «Motor e pasta». Só `http://` e `https://` | página ou ficheiro |
| `terminal` | shell do botão Terminal por serviço. Por omissão `bash`; imagens alpine costumam só ter `sh` | só ficheiro |
| `comandos` | comandos rápidos: `servico` do compose, `comando` como lista de argumentos, `pasta` absoluta dentro do contentor (opcional), `confirmar` (palavra a escrever antes de correr), `tempoMax` em segundos (5 a 7200, por omissão 600) | só ficheiro |
| `consolaLivre` | `true` liga a consola da página | só ficheiro |
| `desktop` | caminho do executável do Docker Desktop. Vazio = `C:\Program Files\Docker\Docker\Docker Desktop.exe` | só ficheiro |

O que corre comandos (`comandos`, `consolaLivre`, `terminal`, `desktop`) só se muda no
ficheiro: o `PUT /api/config` recusa a gravação se a página tentar mudar qualquer um.

## Linha de comando

```
faststunt docker [estado]                          motor, serviços, estado e portas
faststunt docker arrancar|parar|reiniciar|reconstruir [serviço]
faststunt docker registo <serviço> [--linhas 200]
faststunt docker desktop                           abre o Docker Desktop e espera até 2 min
```

`faststunt docker estado` termina com 0 se o motor estiver a correr e a pasta tiver o
compose, e com 1 se não. As ações terminam com o código do `docker compose`.

`faststunt docker arrancar` sem serviço abre o Docker Desktop, se o motor estiver
parado (espera até 2 min), e depois faz `compose up -d`. Num script de arranque (por
exemplo um `.bat`) substitui o `cd docker && docker compose up -d`.

## Segurança

- Sem shell no Windows: cada comando é uma lista de argumentos (`spawn` com
  `shell: false`).
- O serviço tem de constar do `docker compose config --services` da pasta
  configurada. Nomes com espaços, `;` ou que comecem por `-` são recusados.
- Não há `down`, `down -v`, `rm` nem `prune`: nada que apague contentores com volumes
  ou os dados da base de dados.
- Uma ação de cada vez (arrancar, parar, reiniciar, reconstruir).
- A **consola livre** vem desligada:
  - ligada, corre `docker compose exec -T <serviço> sh -lc "<comando>"`. O comando é
    interpretado pelo `sh` **dentro do contentor**, nunca no Windows;
  - aceita uma linha só, até 2000 caracteres, com 10 minutos de limite e botão Parar;
  - só para serviços que estejam a correr.
- **Terminal**:
  - abre `docker compose exec <serviço> <shell>` com o Windows Terminal (`wt.exe`) ou,
    sem ele, com `start` da consola clássica;
  - o serviço e o shell são validados;
  - uma pasta com `; & | < > ^ % " !` é recusada, porque o terminal lê a linha tal e qual.
- Fora do Windows, o botão Terminal não abre janelas: copia o comando para colares.
