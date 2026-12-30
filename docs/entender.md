# Página «Entender»

O projeto explicado a quem chega: as camadas, as áreas do negócio, o que faz cada
peça em linguagem simples e um tour guiado. É a vista de *entendimento*; o «Mapa do
projeto» continua a ser a vista de *exploração* (o grafo completo, em 3D).

## O que se vê

| Vista | Topo | Duplo clique |
|---|---|---|
| **Estrutura** | as camadas em cartões: Rotas → Controllers e Ecrãs → Serviços e Suporte → Models → Tabelas (mais Migrações e Testes), com as ligações entre elas | as peças da camada, agrupadas por área do negócio |
| **Áreas do negócio** | uma carta por área, com resumo, etiquetas e contagens; ao escolher uma, as linhas às áreas a que se liga | a fatia da área, camada a camada |

- **Clicar** numa peça abre o painel:
  - o que faz;
  - o comentário do autor;
  - «Abrir código» (o editor de `ui.editor`);
  - o conceito de programação;
  - as etiquetas;
  - as ligações explicadas: «chama», «cria», «herda de», «lê e grava», «é mostrado por»…

  As outras peças ficam esbatidas e aparecem as linhas às vizinhas.
- **Esc** volta um nível. Também tira a seleção ou sai do tour.
- **Procurar** encontra por nome (também aproximado), por explicação e por etiqueta.
- **Tour**:
  1. visão geral;
  2. o caminho de um pedido;
  3. a base comum;
  4. cada área, da maior para a menor (até 10);
  5. onde ficam os dados.

  Cada passo realça as peças de que fala.
- Nas **tabelas**, o «Para que serve» vem do model que as usa.

A estrutura sai do grafo (`faststunt grafo`): é sempre atual e não precisa de rede.

## As explicações: `faststunt entender`

```bash
faststunt entender            # escreve o que falta ou mudou
faststunt entender --force    # reescreve tudo
faststunt entender --limite 20   # só as primeiras 20 peças (para experimentar)
```

O botão «Escrever explicações» da página faz o mesmo, em segundo plano.

- **Quem escreve.** O **Ollama local** escreve, por omissão com o `qwen2.5-coder:1.5b`. Explica uma peça de cada vez. Recebe só o nome, o comentário do autor, os métodos públicos e o «quem usa / o que usa». Nunca recebe o ficheiro inteiro.
- **O que escreve.** Escreve também um resumo por área, um resumo do projeto e o texto de cada passo do tour.
- **Incremental.** Para cada texto fica guardada uma impressão digital do que foi enviado. Se nada mudou, o texto fica como está. Parar a meio não perde nada: a vez seguinte continua de onde ficou.
- **Tempo.** No CPU são cerca de 6 a 10 s por peça. Num projeto com 460 classes, a primeira vez leva cerca de uma hora. Depois só refaz o que mudou.
- **Progresso.** A página mostra o progresso e o tempo que falta, e tem o botão «Parar». Avisa-se pelo `entender.json`, sem relógios.
- **Sem explicações.** Enquanto não correr, os textos vêm do próprio código: o comentário do autor e as ligações.

O modelo pequeno pode errar. Por isso cada texto diz de onde veio («Explicação escrita pela IA local» ou «Tirado do código»). Antes de usar o texto, o faststunt:
- troca o português do Brasil mais comum («gerenciamento» → «gestão», «usuário» → «utilizador»…);
- tira o markdown e as listas;
- aproveita as frases completas quando a resposta chega cortada.

Os textos ficam em `<dados>/entender.json`:

```json
{
  "modelo": "qwen2.5-coder:1.5b",
  "nos": { "kmdiarioregras": { "resumo": "…", "etiquetas": ["km diário"], "conceito": "…", "imp": "…" } },
  "dominios": { "Frota e viaturas": { "resumo": "…", "etiquetas": [], "imp": "…" } },
  "projeto": { "resumo": "…", "imp": "…" },
  "tour": { "passo:visao": { "texto": "…", "imp": "…" } },
  "progresso": { "estado": "ok", "fase": "fim", "feitos": 29, "total": 29 }
}
```

## Configuração

```json
"entender": {
  "ollama": "",
  "modelo": "qwen2.5-coder:1.5b",
  "descricao": "Sistema interno de gestão de frota, motoristas e oficina.",
  "ocultar": ["migracao", "teste"],
  "dominios": [
    { "nome": "Via Verde", "padrao": "viaverde|baliza|portagem", "resumo": "opcional: entra no pedido à IA" },
    { "nome": "Frota e viaturas", "padrao": "viatura|kmdiario|abastecimento" }
  ]
}
```

- **`ollama`**: o endereço do Ollama. Vazio usa o `rag.ollama`.
- **`modelo`**: qualquer modelo *instruct* instalado (`ollama pull …`). Um modelo maior escreve melhor e mais devagar. Modelos que «pensam» (deepseek-r1) não servem: gastam os tokens a pensar.
- **`descricao`**: uma ou duas frases sobre o projeto. Ancoram o resumo geral, porque sem elas o modelo pequeno tende a inventar o tipo de empresa.
- **`dominios`**: as áreas do negócio.
  - O `padrao` é uma expressão regular testada contra o nome de cada peça (classe, tabela, ecrã, grupo de rotas) e ganha a primeira que casar. Por isso as mais específicas vêm primeiro.
  - As peças que nenhuma regra apanha herdam a área das vizinhas, pelo peso das ligações.
  - As «pontes» (muito ligadas) ficam em «Base comum» e as soltas em «Outros».
  - Sem regras, cada grupo de rotas com pelo menos 8 endereços vira uma área.
- **`ocultar`**: tipos que ficam fora das áreas, do tour e da IA. Continuam a ser contados na sua camada.
