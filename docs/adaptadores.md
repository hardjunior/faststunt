# Adaptadores

O núcleo do faststunt percebe PHP genérico: classes, métodos, chamadas, `new`,
herança e imports. Um **adaptador** acrescenta o que é próprio de um framework,
como as rotas, as tabelas de cada Model ou as views de cada método. É isso que
torna possível responder a `rota`, `impacto tabela:x` e às views em falta do
`relatorio`.

## Usar um adaptador

```json
{ "adaptador": { "nome": "./faststunt-adaptador.js", "qualquerOpcao": 1 } }
```

O objeto inteiro chega como `opts` ao `createAdapter(opts)`.

## Escrever um adaptador

Um módulo ES que exporta `createAdapter(opts)`. Este devolve um objeto com
`analyze(info)`, que é chamado para cada ficheiro analisado:

```js
// faststunt-adaptador.js
export function createAdapter(opts = {}) {
	return {
		nome: 'meu-framework',
		/**
		 * @param {object} info
		 * @param {string} info.rel        caminho relativo à raiz, com "/"
		 * @param {string} info.src        conteúdo do ficheiro
		 * @param {Uint8Array} info.mask   1 = código, 0 = string/comentário (para ignorar texto)
		 * @param {Array} info.classes     [{name, kind, parent, implements, sline, eline, start, end}]
		 * @param {Array} info.methods     [{name: "Classe::m", short, cls, kind, sline, eline, start, end}]
		 * @param {string|null} info.namespace
		 * @returns {{symbols: Array, edges: Array}}
		 */
		analyze({ rel, src, mask, classes, methods }) {
			const symbols = [];
			const edges = [];
			// Exemplo: Route::get('/x', [ProdutoController::class, 'listar'])->name('produto.listar')
			for (const m of src.matchAll(/Route::(get|post)\(\s*'([^']+)'\s*,\s*\[(\w+)::class,\s*'(\w+)'\]\)(?:->name\('([^']+)'\))?/g)) {
				if (!mask[m.index]) continue; // comentado
				const nome = m[5] || `${m[1].toUpperCase()} ${m[2]}`;
				symbols.push({ kind: 'rota', name: `rota:${nome}`, cls: null, sline: 1, eline: 1, meta: { verbo: m[1].toUpperCase(), caminho: m[2], handler: `${m[3]}:${m[4]}` } });
				edges.push({ src: `rota:${nome}`, dst: `${m[3]}::${m[4]}`, kind: 'rota', line: 1 });
			}
			return { symbols, edges };
		},
	};
}
```

## Convenções de nomes

| O quê | `name` / `src` / `dst` | `kind` |
|---|---|---|
| rota | `rota:<nome>` | símbolo `rota`, aresta `rota` → `Classe::metodo` |
| tabela | `tabela:<nome>` | aresta `tabela` (dona) ou `usa` (só lê), a partir da classe |
| view | `view:<caminho>` | aresta `view`, a partir de `Classe::metodo` |
| model | `model:<Classe>` | símbolo `model`, com `meta: { tabelas: [...] }` |

Seguindo estas convenções, os comandos `rota`, `impacto`, `quem-chama tabela:x` e o
`relatorio` funcionam sem mais nada. Os `meta` aceitam qualquer JSON.

Referência completa: `src/adapters/php-mvc.js`.
