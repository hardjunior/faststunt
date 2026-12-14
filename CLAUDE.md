# faststunt — regras para agentes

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
- Sem dependências novas sem autorização. Commit, push e publicação só a pedido.
