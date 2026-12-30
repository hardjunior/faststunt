# Diagramas

Página do painel que desenha a base de dados e as classes do projeto, e sugere melhorias.
**Só lê**: nunca altera a base de dados e nunca corre o SQL que sugere.

| Separador | O que mostra |
|---|---|
| Tabelas | Colunas, chaves e ligações, por área do negócio ou à volta de uma tabela |
| Vistas e procedimentos | Que tabelas cada vista lê e une (UNION), o que os procedimentos e triggers gravam |
| Classes (UML) | Atributos, métodos, herança e uso, por área ou à volta de uma classe |
| Raias | O percurso de um pedido, do endereço até aos dados, por quem trata de cada passo |
| Melhorias | Pontos por gravidade, com o motivo, o que fazer e o SQL quando existe |

Clicar numa caixa mostra o detalhe; duplo clique (ou Enter) desenha só o que está à volta dela.
As tabelas sem chave primária têm a caixa vermelha; em «Área» há a opção que desenha só essas.
«Ocultar detalhes» recolhe o painel lateral (fica guardado) e «Ecrã inteiro» dá o espaço todo ao diagrama (Esc para sair).
Exporta em SVG e em Mermaid. «Passar melhorias ao chat» grava um `.md` em `<dados>/passagens`.

## Tipos de ligação

- **Linha cheia:** chave estrangeira real.
- **Traço longo:** não há chave, mas uma vista junta as duas colunas.
- **Pontos:** não há chave; deduzida pelo nome (`cod_x`, `codigo_x`, `x_id`…) ou por `mestres`. É um palpite: confirmar antes de agir.

## Raias

Cada coluna é quem trata do passo: Utilizador, Proteção, Controller, Serviço e apoio, Model, Tabela e Resposta.
Os passos vêm pela ordem em que aparecem no código. As respostas são saídas (tracejado): o pedido pode terminar ali. Sem endereço escolhido, a página lista os que têm pontos a rever.

| Sinal | Quando aparece |
|---|---|
| Grava sem confirmar quem é | Grava e não se vê verificação de sessão |
| Grava só com a sessão | Não se vê verificação de nível nem CSRF |
| Um GET que grava | O próprio método grava num GET |
| Base de dados dentro de um ciclo | Lê ou grava uma vez por linha |
| Grava em vários sítios sem transação | Dois ou mais models, sem transação à vista |
| SQL no controller, controller que chama outro | Arrumação |

**São pistas a confirmar, nunca falhas provadas.** Limites: os «se» não são separados; o percurso vai até 4 níveis; as
chamadas a objetos de classe desconhecida ficam de fora (o painel diz quantas); o que o JavaScript da página faz não é seguido.

A proteção lê-se do `->middleware([...])` em vigor na linha da rota e do código. Os nomes são do projeto, em `diagrama.raias`:
`sessao`, `nivel`, `csrf`, `resposta`, `transacao` (funções ou métodos), `registos` (models de auditoria, que não contam como
gravação), `semSessao` (ficheiros de rotas públicos de propósito) e `noCodigo` (expressões regulares para verificações escritas à mão).

## Configuração

Só no ficheiro (a página Configuração recusa mudá-la, porque é um comando que corre na máquina):

```json
"diagrama": {
  "comando": ["docker", "exec", "app", "php", "consola.php", "schema:diagrama"],
  "cwd": "{repo}",
  "schema": "empresa_centro",
  "mestres": { "num_func": "registo", "matricula": "geral.viatura" }
}
```

`mestres` diz para que tabela aponta uma coluna que não segue o padrão `cod_x`. Aceita uma lista: vale a primeira que existir.
As áreas são as da secção `entender`. As regras do projeto (`esquema.regras`) vão na passagem ao chat.

O comando devolve (a leitura fica guardada 15 minutos; «Atualizar» volta a ler):

```json
{ "geral": "geral", "schemas": { "empresa_centro": {
  "tabelas": [{ "nome": "", "motor": "InnoDB", "collation": "", "linhas": 0, "lixo": false,
    "colunas": [{ "nome": "", "tipo": "int(11)", "nulo": false, "extra": "", "collation": null }],
    "indices": [{ "nome": "PRIMARY", "unico": true, "tipo": "BTREE", "parcial": false, "colunas": [""] }],
    "chaves": [{ "nome": "", "colunas": [""], "schema": "", "tabela": "", "refs": [""], "ao_apagar": "", "ao_mudar": "" }] }],
  "vistas": [{ "nome": "", "sql": "" }],
  "rotinas": [{ "nome": "", "tipo": "PROCEDURE", "sql": "", "parametros": [""] }],
  "triggers": [{ "nome": "", "tabela": "", "quando": "BEFORE", "evento": "INSERT", "ordem": 1, "sql": "" }] } } }
```

`lixo` marca as tabelas a apagar. Essas, e tudo o que comece por `apagar` (tabelas, vistas, procedimentos, triggers), é ignorado.
Só se avisa quando uma tabela ou vista em uso ainda depende de uma delas.

## Limites

- As melhorias vêm só da estrutura; ninguém lê as linhas das tabelas. O número de linhas é a estimativa da base de dados.
- Uma ligação sem chave nunca sugere criar a chave: sugere medir primeiro as linhas sem correspondência.
- O diagrama de classes mostra até 40 classes, as mais ligadas.
