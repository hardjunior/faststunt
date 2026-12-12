// API para usar o faststunt a partir de outro script Node.
export { loadConfig, findConfig } from './config.js';
export { buildGraph } from './graph/build.js';
export { openGraph } from './graph/store.js';
export { onde, quemChama, chama, rota, impacto, percorrer } from './graph/query.js';
export { relatorio, relatorioMarkdown } from './graph/report.js';
export { actionMap, actionGrep, actionExtract, collectPhpFiles } from './php/extract.js';
export { indexar } from './rag/index.js';
export { perguntar } from './rag/query.js';
export { runBackup } from './backup/run.js';
