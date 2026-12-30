# Página «Por corrigir»

Um só sítio para tudo o que há por corrigir. Junta o que as outras páginas encontram e
guarda o que se decidiu sobre cada ponto.

| Origem | O que traz |
|---|---|
| Segurança | um ponto por falha provável, com o risco, como confirmar e como corrigir; vem primeiro ([segurança](verificar-seguranca.md)) |
| Raias | um ponto por endereço e tipo de pista |
| Melhorias | um ponto por melhoria; o mesmo ponto em vários schemas conta uma vez |
| Esquema | as diferenças entre schemas |
| Ferramentas | as de validação (`validar: true`) cujo último resultado foi «com pontos a ver» ou «falhou» |

Não se repete a própria `pontos` nem a ferramenta que corre o mesmo comando de
`esquema.comando`: essa já vem ponto a ponto.

## Estados

- **Por ver**: todos começam aqui. São pistas, não falhas provadas.
- **Por corrigir**: alguém confirmou que é um problema.
- **Não é problema**: pede o motivo e sai das listas. Se o código onde a pista aparece
  mudar, volta a «Por ver», com o motivo antigo à vista.
- **Corrigido**: é automático, quando a origem é lida e já não encontra o ponto. Se voltar
  a aparecer, reabre.

Uma origem que não se consegue ler (Docker parado, por exemplo) não dá nada por
corrigido: os pontos dela ficam como estavam e a página avisa.

Marcar um ponto **não corrige nada**. As decisões ficam em `<dados>/pontos.json`; se o
ficheiro estiver estragado, a página dá erro em vez de o substituir.

As Raias e as Melhorias mostram o mesmo estado e deixam mudá-lo lá.

## No terminal e em Ferramentas

```bash
faststunt pontos            # resumo; --todos mostra tudo, --json para programas
```

Sai com 0 (em ordem), 1 (pontos graves ou médios em aberto) ou 2 (uma origem não se leu).
Os pequenos contam-se, mas não dão aviso. Para a ter na página Ferramentas:

```json
{ "id": "pontos", "nome": "Pontos por corrigir", "grupo": "Validar o projeto", "validar": true,
  "comando": ["faststunt", "pontos"], "avisoSe": [1] }
```
