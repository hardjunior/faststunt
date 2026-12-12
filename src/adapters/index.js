// Adaptadores por projeto. "adaptador" no config: null, "php-mvc", ou
// { "nome": "php-mvc", ...opções }, ou um caminho para um módulo próprio
// (relativo à raiz, ex. "./faststunt-adaptador.js") que exporte createAdapter(opts).
// Ver docs/adaptadores.md.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAdapter as phpMvc } from './php-mvc.js';

// "gtfs" fica como sinónimo: foi o nome com que o adaptador nasceu
const BUILTIN = { 'php-mvc': phpMvc, gtfs: phpMvc };

export async function loadAdapter(ctx) {
	const a = ctx.cfg.adaptador;
	if (!a) return null;
	const spec = typeof a === 'string' ? { nome: a } : a;
	if (BUILTIN[spec.nome]) return BUILTIN[spec.nome](spec);
	const mod = await import(pathToFileURL(path.resolve(ctx.raiz, spec.nome)).href);
	return mod.createAdapter(spec);
}
