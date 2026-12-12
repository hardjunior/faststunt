// Análise de um ficheiro PHP com tree-sitter (WASM — sem compilação nativa).
// Produz símbolos (classes, métodos, funções) e arestas (chamadas, new,
// herança). Os nomes de classe ficam em forma curta (sem namespace): é assim
// que o código do projeto se refere a elas e é o que um agente procura.
import { createRequire } from 'node:module';
import { Parser, Language } from 'web-tree-sitter';

const require = createRequire(import.meta.url);
let parserPromise = null;

export function getParser() {
	if (!parserPromise) {
		parserPromise = (async () => {
			await Parser.init();
			const wasm = require.resolve('tree-sitter-php/tree-sitter-php.wasm');
			const PHP = await Language.load(wasm);
			const p = new Parser();
			p.setLanguage(PHP);
			return p;
		})();
	}
	return parserPromise;
}

const CLASS_TYPES = new Set(['class_declaration', 'interface_declaration', 'trait_declaration', 'enum_declaration']);
const KIND_OF = {
	class_declaration: 'class',
	interface_declaration: 'interface',
	trait_declaration: 'trait',
	enum_declaration: 'enum',
};

export function shortName(n) {
	if (!n) return n;
	const s = n.replace(/^\\+/, '');
	const i = s.lastIndexOf('\\');
	return i === -1 ? s : s.slice(i + 1);
}

/**
 * @param {import('web-tree-sitter').Parser} parser
 * @param {string} src
 * @returns {{namespace:string|null, classes:any[], methods:any[], edges:any[]}}
 */
export function analyzePhp(parser, src) {
	const tree = parser.parse(src);
	const out = { namespace: null, classes: [], methods: [], edges: [] };
	const aliases = new Map(); // alias(lower) -> nome curto real
	try {
		walk(tree.rootNode, { cls: null, parent: null, fn: null }, out, aliases);
	} finally {
		tree.delete();
	}
	return out;
}

function typeName(node) {
	if (!node) return null;
	const s = node.text.replace(/^\?/, '');
	// só tipos de classe simples: int/string/array/union não interessam
	if (!/^\\?[A-Za-z_][\w\\]*$/.test(s)) return null;
	if (/^(int|float|string|bool|array|mixed|void|null|callable|iterable|object|self|static|false|true|never)$/i.test(s)) return null;
	return s;
}

/**
 * Classe do recetor de uma chamada, quando se consegue saber sem executar.
 * @param {boolean} soCriacao só "new X" (para atribuições)
 */
function receiverClass(obj, ctx, aliases, soCriacao) {
	let o = obj;
	while (o && o.type === 'parenthesized_expression') o = o.namedChildren[0];
	if (!o) return null;
	if (o.type === 'object_creation_expression') {
		const cn = o.namedChildren.find((c) => c.type === 'name' || c.type === 'qualified_name');
		return cn ? resolveClass(cn.text, ctx, aliases) : null;
	}
	if (soCriacao) return null;
	if (o.type === 'variable_name') {
		if (o.text === '$this') return ctx.cls;
		return ctx.vars?.get(o.text.toLowerCase()) || null;
	}
	if (o.type === 'member_access_expression') {
		const base = o.childForFieldName('object');
		const n = o.childForFieldName('name');
		if (base && base.text === '$this' && n) return ctx.props?.get(n.text.toLowerCase()) || null;
	}
	return null;
}

function text(node) {
	return node ? node.text : null;
}

function resolveClass(raw, ctx, aliases) {
	if (!raw) return null;
	const low = raw.toLowerCase();
	if (low === 'self' || low === 'static') return ctx.cls;
	if (low === 'parent') return ctx.parent || null;
	const sn = shortName(raw);
	return aliases.get(sn.toLowerCase()) || sn;
}

// Iterativo: cadeias longas de concatenação (SQL montado à mão) geram árvores
// muito fundas e uma versão recursiva rebentava a pilha.
function walk(root, ctx0, out, aliases) {
	const stack = [[root, ctx0]];
	while (stack.length) {
		const [node, ctx] = stack.pop();
		const childCtx = visit(node, ctx, out, aliases);
		const kids = node.namedChildren;
		for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], childCtx]);
	}
}

/** Trata um nó e devolve o contexto para os filhos. */
function visit(node, ctx, out, aliases) {
	const t = node.type;

	if (t === 'namespace_definition') {
		out.namespace = text(node.childForFieldName('name'));
	} else if (t === 'namespace_use_clause') {
		const named = node.namedChildren;
		const target = named.find((c) => c.type === 'qualified_name' || c.type === 'name');
		const alias = node.childForFieldName('alias');
		if (target) {
			const real = shortName(target.text);
			const key = alias ? alias.text : real;
			aliases.set(key.toLowerCase(), real);
		}
	}

	if (CLASS_TYPES.has(t)) {
		const name = text(node.childForFieldName('name'));
		let parent = null;
		const impl = [];
		for (const c of node.namedChildren) {
			if (c.type === 'base_clause') {
				const b = c.namedChildren.find((x) => x.type === 'name' || x.type === 'qualified_name');
				parent = b ? resolveClass(b.text, ctx, aliases) : null;
			} else if (c.type === 'class_interface_clause') {
				for (const x of c.namedChildren) if (x.type === 'name' || x.type === 'qualified_name') impl.push(resolveClass(x.text, ctx, aliases));
			}
		}
		const cls = {
			name,
			kind: KIND_OF[t],
			parent,
			implements: impl,
			sline: node.startPosition.row + 1,
			eline: node.endPosition.row + 1,
			start: node.startIndex,
			end: node.endIndex,
		};
		out.classes.push(cls);
		if (parent) out.edges.push({ src: name, dst: parent, kind: 'extends', line: cls.sline });
		for (const i of impl) out.edges.push({ src: name, dst: i, kind: 'implements', line: cls.sline });
		return { cls: name, parent, fn: null, props: new Map(), vars: null };
	}

	// Inferência de tipo simples, para $obj->metodo() deixar de ser "provável":
	//   $v = new Viatura();      Viatura $v (parâmetro)      $this->v = new Viatura();
	//   private Viatura $v;      __construct(private Viatura $v)
	if (t === 'property_declaration' && ctx.props) {
		const ty = typeName(node.childForFieldName('type'));
		if (ty) {
			for (const el of node.namedChildren) {
				if (el.type !== 'property_element') continue;
				const v = el.namedChildren.find((x) => x.type === 'variable_name');
				if (v) ctx.props.set(v.text.slice(1).toLowerCase(), resolveClass(ty, ctx, aliases));
			}
		}
	} else if ((t === 'simple_parameter' || t === 'property_promotion_parameter') && ctx.vars) {
		const ty = typeName(node.childForFieldName('type'));
		const v = node.childForFieldName('name');
		if (ty && v) {
			const c = resolveClass(ty, ctx, aliases);
			ctx.vars.set(v.text.toLowerCase(), c);
			if (t === 'property_promotion_parameter' && ctx.props) ctx.props.set(v.text.slice(1).toLowerCase(), c);
		}
	} else if (t === 'assignment_expression' && ctx.fn) {
		const c = receiverClass(node.childForFieldName('right'), ctx, aliases, true);
		const left = node.childForFieldName('left');
		if (c && left) {
			if (left.type === 'variable_name' && ctx.vars) ctx.vars.set(left.text.toLowerCase(), c);
			else if (left.type === 'member_access_expression' && ctx.props) {
				const o = left.childForFieldName('object');
				const n = left.childForFieldName('name');
				if (o && o.text === '$this' && n) ctx.props.set(n.text.toLowerCase(), c);
			}
		}
	}

	if (t === 'method_declaration' || t === 'function_definition') {
		const name = text(node.childForFieldName('name'));
		const full = t === 'method_declaration' && ctx.cls ? `${ctx.cls}::${name}` : name;
		const m = {
			name: full,
			short: name,
			cls: t === 'method_declaration' ? ctx.cls : null,
			kind: t === 'method_declaration' ? 'method' : 'function',
			sline: node.startPosition.row + 1,
			eline: node.endPosition.row + 1,
			start: node.startIndex,
			end: node.endIndex,
		};
		out.methods.push(m);
		return { ...ctx, fn: full, vars: new Map() };
	}

	if (ctx.fn) {
		const line = node.startPosition.row + 1;
		if (t === 'member_call_expression' || t === 'nullsafe_member_call_expression') {
			const nm = node.childForFieldName('name');
			const obj = node.childForFieldName('object');
			if (nm && nm.type === 'name') {
				const recv = receiverClass(obj, ctx, aliases, false) || '*';
				out.edges.push({ src: ctx.fn, dst: `${recv}::${nm.text}`, kind: 'calls', line });
			}
		} else if (t === 'scoped_call_expression') {
			const nm = node.childForFieldName('name');
			const scope = node.childForFieldName('scope');
			if (nm && nm.type === 'name' && scope && (scope.type === 'name' || scope.type === 'qualified_name' || scope.type === 'relative_scope')) {
				const c = resolveClass(scope.text, ctx, aliases);
				if (c) out.edges.push({ src: ctx.fn, dst: `${c}::${nm.text}`, kind: 'static', line });
			}
		} else if (t === 'object_creation_expression') {
			const cn = node.namedChildren.find((c) => c.type === 'name' || c.type === 'qualified_name');
			if (cn) {
				const c = resolveClass(cn.text, ctx, aliases);
				if (c) out.edges.push({ src: ctx.fn, dst: c, kind: 'new', line });
			}
		} else if (t === 'function_call_expression') {
			const f = node.childForFieldName('function');
			if (f && (f.type === 'name' || f.type === 'qualified_name')) {
				out.edges.push({ src: ctx.fn, dst: shortName(f.text), kind: 'fn', line });
			}
		}
	}
	return ctx;
}
