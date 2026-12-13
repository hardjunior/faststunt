# Ferramentas do projeto

A página **Ferramentas** do painel junta os comandos de uso diário do projeto:
testes, auditorias, verificação de sintaxe, estado da base de dados. Cada um corre
com um clique, o log aparece ao vivo e o resultado fica no **Histórico**. Também se
correm pelo terminal:

```powershell
faststunt ferramentas            # lista e último resultado de cada uma
faststunt ferramenta testes --filter=MapaVolta
```

## Só uso diário

Uma ferramenta entra se for usada no dia a dia: auditorias, testes, verificações,
consultas de estado. **Scripts de uso único ficam de fora**, por exemplo correções
de dados, migrações pontuais, limpezas e reconciliações. Uma lista curta é uma
lista que se usa.

## Configuração

No `faststunt.config.json`:

```json
"ferramentas": {
  "lista": [
    {
      "id": "testes",
      "nome": "Testes PHPUnit",
      "grupo": "Validar o projeto",
      "validar": true,
      "descricao": "Todos os testes, no container.",
      "comando": ["docker", "exec", "-w", "/var/www/html/public/src", "gtfs-php", "vendor/bin/phpunit"],
      "argumentos": [{ "nome": "filter", "rotulo": "Filtro", "tipo": "texto", "forma": "--filter={v}" }],
      "tempoMax": 900
    }
  ]
}
```

| Chave | O que faz |
|---|---|
| `id` | minúsculas, dígitos e hífen; usado em `faststunt ferramenta <id>` |
| `nome`, `grupo`, `descricao` | o que a página mostra; as ferramentas agrupam-se por `grupo` |
| `comando` | lista de argumentos. Corre **sem shell**, por isso não há aspas, pipes nem `&&` |
| `cwd` | pasta onde corre. Por omissão `{repo}` (a pasta de `codigo.repo`) |
| `validar` | `true`: faz parte da **Saúde do projeto** e corre em «Validar o projeto» |
| `avisoSe` | códigos de saída que querem dizer «há pontos a ver» em vez de «falhou» (ex.: `[1]` nas auditorias) |
| `relatorio` | ficheiro HTML que a ferramenta gera. A página mostra-o num quadro isolado, sem scripts |
| `argumentos` | campos na página (ver abaixo) |
| `confirmar` | para ferramentas que **alteram** dados: a página mostra o comando exato e pede que se escreva esta palavra antes de correr (`true` = «sim»). Ficam fora de «Validar o projeto» |
| `tempoMax` | segundos até a ferramenta ser parada (por omissão 600) |

**Marcadores** no `comando`, no `cwd` e no `relatorio`:
- `{raiz}`: a pasta do config;
- `{repo}`: o repositório;
- `{dados}`: a pasta de dados do faststunt;
- `{args}`: onde entram os argumentos. Sem este marcador, os argumentos vão no fim.

O primeiro elemento `node` usa o Node do faststunt e `faststunt` usa o próprio
faststunt.

### Argumentos

```json
{ "nome": "db", "rotulo": "Schema", "tipo": "escolha", "opcoes": ["a", "b"], "forma": "--db={v}" }
{ "nome": "filter", "rotulo": "Filtro", "tipo": "texto", "forma": "--filter={v}", "dica": "ex.: MapaVolta" }
{ "nome": "tudo", "rotulo": "Mostrar tudo", "tipo": "interruptor", "forma": "--tudo" }
```

- `escolha` só aceita um valor de `opcoes`. A lista também pode vir de um comando, com `opcoesDe`
  (ver abaixo).
- `texto` só aceita letras, números e `. _ - / : , + = @`. Para outra regra, usa
  `padraoValido`, que é uma expressão regular.
- `interruptor` acrescenta a `forma` quando está ligado.
- `padrao` é o valor inicial. `obrigatorio: true` não deixa correr sem valor.
  Um interruptor com `padrao: true` que a pessoa desliga fica desligado.
- `semConfirmar: true` num interruptor (tipicamente `--pretend`): ligado, a ferramenta
  só simula, por isso corre sem confirmação e o botão diz «Simular».

### Opções vindas de um comando

```json
{ "nome": "db", "rotulo": "Schema", "tipo": "escolha", "forma": "--db={v}",
  "opcoesDe": { "comando": ["docker", "exec", "gtfs-php", "php", "public/src/tools/gtfs.php", "migrate:status"],
                "padrao": "^\\s+(sgotpt_\\w+)\\s+\\d+" } }
```

O comando corre sem shell, no máximo 30 s. Cada linha da saída que bate com `padrao` dá
uma opção: o 1.º grupo da expressão, ou a linha toda se não houver grupo. A lista fica
em memória 5 minutos. Um valor fora da lista é recusado.

### Para operações que alteram dados

A receita das ferramentas de base de dados e tenants:
1. `confirmar` com uma palavra própria (`"migrate"`, `"criar"`, `"remover"`);
2. um interruptor `--pretend` com `padrao: true` e `semConfirmar: true`. Assim, o
   primeiro clique só mostra o que faria;
3. nomes validados por `padraoValido`, por exemplo `^[a-z][a-z0-9]{1,19}$`.

## Verificação do ambiente incluída

```powershell
faststunt ambiente --container gtfs-php --container gtfs-mysql --url http://localhost/
```

- Cada container tem de existir, estar a correr e, se tiver healthcheck, estar saudável.
- Cada endereço tem de responder com um código abaixo de 500.
- Termina com o código 1 se algo estiver em baixo.

## Verificação de sintaxe incluída

```powershell
faststunt sintaxe --js public/assets/js --php src --docker gtfs-php --docker-dir /var/www/html/public
```

- **JS:** `node --check` em cada ficheiro. Deteta sozinho se o ficheiro é um módulo ES.
- **PHP:** `php -l` em cada ficheiro.
  - Com `--docker`, a lista de ficheiros vai pelo stdin para **um** só `docker exec`
    e os ficheiros são verificados em paralelo.
  - Sem Docker, usa o `php` do PATH, ou o indicado em `--php-bin`.
- Salta `node_modules`, `vendor`, `.git`, `upload(s)` e `*.min.js`.
- Termina com o código 1 se houver erros.

## Segurança

- A página **não pode criar nem alterar ferramentas**: o `PUT /api/config` recusa
  qualquer mudança em `ferramentas`. Os comandos só mudam no ficheiro.
- O comando corre sem shell, e os valores escolhidos na página são validados antes
  de correr.
- O relatório HTML é mostrado num `iframe` com `sandbox`, sem scripts.
- «Parar» termina o processo que o faststunt lançou. Com `docker exec`, o processo
  dentro do container pode continuar até ao fim.
