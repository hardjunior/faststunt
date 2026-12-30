# faststunt — regras para agentes

## O que o faststunt é

O **segurança**, o **assistente** e o **organizador** dos projetos de que cuida (vários, não
um só). Por esta ordem:

1. **Segurança**: mostrar primeiro o que deixa alguém entrar ou mexer onde não deve: SQL
   injection, endereços sem autorização, acesso a dados de outros, ficheiros expostos,
   segredos no código, acesso por robôs e IA.
2. **Assistente**: explicar cada ponto em linguagem simples — o que é, o que pode
   acontecer, como se confirma e como se corrige — e passá-lo pronto a uma conversa.
3. **Organizador**: tudo o que há por corrigir num só sítio, a página «Por corrigir».
   Uma origem nova de pontos entra ali.

O faststunt **mostra, não corrige**: nunca altera o código nem a base de dados dos projetos.
Confirmar e corrigir é trabalho de uma conversa do próprio projeto. Uma pista é uma pista:
não se apresenta como falha provada.

## Regras

- **Não deixar o painel a correr.** O painel (`faststunt ui`) é arrancado pela pessoa
  (STARTUP.bat ou à mão). Se o arrancares para testar, para-o no fim:
  `node bin/faststunt.js ui --parar --config <ficheiro>`. Se já estava a correr antes
  de começares, volta a deixá-lo como estava (`ui --fundo --sem-abrir`).
- **Programas lançados escondem a consola**: todo o `spawn`/`execFile` leva
  `windowsHide: true` (o teste `test/janelas.test.js` verifica). Uma janela pedida de
  propósito leva o comentário «janela visível de propósito».
- **Páginas sem relógios**: as páginas do painel não perguntam de tantos em tantos
  segundos; reagem aos avisos de `/api/eventos` (`ctx.aoAviso`). Quem muda algo no
  processo do painel chama `avisar(tipo)` de `src/avisos.js`. O teste
  `test/eventos.test.js` falha se aparecer um `setInterval` ou um `setTimeout` a
  recarregar dados.
- Sem dependências novas sem autorização.
- **Commit sempre que houver mudanças** (decisão do dono, 2026-12-30): acabada uma
  alteração, com os testes a passar, faz-se logo o commit na `main`, sem perguntar.
  - Um commit por assunto, com a mensagem a dizer o que muda para quem usa.
  - Antes: correr todos os testes e procurar segredos e nomes dos projetos cuidados. Este
    repositório é **público**: nada de tokens, caminhos pessoais, schemas ou tabelas reais.
  - Autor com o e-mail `noreply` do GitHub, como nos commits anteriores.
  - **Push, tags e publicação no npm continuam a ser só a pedido.**
  - Vale só para o faststunt. Nos projetos de que ele cuida mandam as regras de cada um.
