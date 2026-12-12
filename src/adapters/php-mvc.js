// Adaptador "php-mvc": convenções de projetos PHP MVC com
//   - router CoffeeCode (coffeecode/router e forks):
//       $route->namespace("App\Controllers"); $route->group("api");
//       $route->get("/x/{id}", "ProdutoController:ver", "produto.ver");
//     -> símbolo "rota" + aresta rota -> Controller::metodo
//   - Models DataLayer (coffeecode/datalayer e forks):
//       parent::__construct("produto", ...)  ou  parent::__construct($pre . "produto" . $pos, ...)
//       docblock da classe: @tabela produto   @usa outra_tabela   @ambito <texto livre>
//     -> aresta Model -> tabela:produto
//   - Views Plates chamadas por $this->view('pasta/ficheiro', ...) -> aresta metodo -> view:pasta/ficheiro
//
// Opções (config "adaptador"): rotas (regex do caminho dos ficheiros de rotas),
// modelBase (classes-base dos Models), views (pasta das views, para o relatório).
// O texto em comentários é ignorado pela máscara do lexer (rotas comentadas
// não contam), exceto os docblocks, onde vivem @tabela/@usa/@ambito.

import { lineIndex, lineOf } from '../php/lexer.js';

const ROUTE_CALL = /\$route->(namespace|group|get|post|put|patch|delete)\s*\(/g;
// aceita barras invertidas: "App\Controllers" é o caso normal do namespace
const STR = String.raw`(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')`;
const ARGS = new RegExp(String.raw`^\(\s*(?:${STR}|(null))\s*(?:,\s*(?:${STR}|(function|fn\b)))?\s*(?:,\s*${STR})?`);

function strAt(m, a, b) {
	return m[a] !== undefined ? m[a] : m[b];
}

function enclosing(methods, pos) {
	let best = null;
	for (const m of methods) if (m.start <= pos && pos < m.end && (!best || m.start > best.start)) best = m;
	return best;
}


export function createAdapter(opts = {}) {
	const routeFile = new RegExp(opts.rotas || String.raw`(^|/)Routes/[^/]+\.php$`, 'i');
	const modelBase = new Set((opts.modelBase || ['DataLayer']).map((s) => s.toLowerCase()));

	return {
		nome: 'php-mvc',
		analyze({ rel, src, mask, classes, methods }) {
			const symbols = [];
			const edges = [];
			const starts = lineIndex(src);
			const lineAt = (_s, pos) => lineOf(starts, pos);

			// ---------------------------------------------------------- rotas
			if (routeFile.test(rel)) {
				let ns = null;
				let group = null;
				ROUTE_CALL.lastIndex = 0;
				let m;
				while ((m = ROUTE_CALL.exec(src)) !== null) {
					if (!mask[m.index]) continue; // rota comentada
					const verb = m[1];
					const open = m.index + m[0].length - 1;
					const a = ARGS.exec(src.slice(open, open + 400));
					if (!a) continue;
					// grupos: 1|2 = 1.º texto, 3 = null, 4|5 = handler, 6 = closure, 7|8 = nome
					const first = a[3] ? null : (strAt(a, 1, 2) ?? null);
					if (verb === 'namespace') {
						ns = first;
						continue;
					}
					if (verb === 'group') {
						group = first;
						continue;
					}
					const handler = strAt(a, 4, 5);
					const nome = strAt(a, 7, 8);
					const caminho = '/' + [group, (first || '').replace(/^\/+/, '')].filter(Boolean).join('/');
					const line = lineAt(src, m.index);
					const rotaNome = nome || `${verb.toUpperCase()} ${caminho}`;
					const meta = { verbo: verb.toUpperCase(), caminho, namespace: ns, handler: handler || '(closure)' };
					symbols.push({ kind: 'rota', name: `rota:${rotaNome}`, cls: null, sline: line, eline: line, meta });
					if (handler && handler.includes(':')) {
						const [ctrl, metodo] = handler.split(':');
						const c = ctrl.split('\\').pop();
						edges.push({ src: `rota:${rotaNome}`, dst: `${c}::${metodo}`, kind: 'rota', line });
					}
				}
			}

			// --------------------------------------------- models -> tabelas
			for (const cls of classes) {
				const body = src.slice(cls.start, cls.end);
				const isModel = cls.parent && modelBase.has(cls.parent.toLowerCase());
				const head = src.slice(Math.max(0, cls.start - 3000), cls.start);
				const doc = head.lastIndexOf('/**') !== -1 ? head.slice(head.lastIndexOf('/**')) : '';
				const tabelas = new Set();
				for (const t of doc.matchAll(/@tabela\s+([\w.]+)/g)) tabelas.add(t[1]);
				if (isModel) {
					const pc = /parent::__construct\s*\(([^;]*?)(?:,|\))/.exec(body);
					if (pc) {
						const lit = /["']([A-Za-z_][\w]*)["']/.exec(pc[1]);
						if (lit) tabelas.add(lit[1]);
					}
				}
				const ambito = /@ambito\s+(\w+)/.exec(doc)?.[1] || null;
				for (const t of tabelas) edges.push({ src: cls.name, dst: `tabela:${t}`, kind: 'tabela', line: cls.sline });
				for (const u of doc.matchAll(/@usa\s+([\w.]+)/g)) edges.push({ src: cls.name, dst: `tabela:${u[1]}`, kind: 'usa', line: cls.sline });
				if (isModel || tabelas.size || ambito) {
					symbols.push({ kind: 'model', name: `model:${cls.name}`, cls: cls.name, sline: cls.sline, eline: cls.eline, meta: { ambito, tabelas: [...tabelas] } });
				}
			}

			// ------------------------------------------------------- views
			const VIEW = /\$this->view\s*\(\s*["']([^"']+)["']/g;
			let v;
			while ((v = VIEW.exec(src)) !== null) {
				if (!mask[v.index]) continue;
				const fn = enclosing(methods, v.index);
				if (!fn) continue;
				edges.push({ src: fn.name, dst: `view:${v[1]}`, kind: 'view', line: lineAt(src, v.index) });
			}

			return { symbols, edges };
		},
	};
}
