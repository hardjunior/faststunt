// Grafo em SQLite (node:sqlite, incluído no Node >= 22.5 — sem servidor nem
// compilação). Nomes comparados em minúsculas: o PHP não distingue
// maiúsculas em classes e métodos.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_VERSION = 1;

export function openGraph(dados) {
	fs.mkdirSync(dados, { recursive: true });
	const db = new DatabaseSync(path.join(dados, 'graph.db'));
	db.exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA synchronous = NORMAL;
		CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
		CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, stamp TEXT NOT NULL);
		CREATE TABLE IF NOT EXISTS symbols (
			id INTEGER PRIMARY KEY,
			file TEXT NOT NULL,
			kind TEXT NOT NULL,
			name TEXT NOT NULL,
			name_l TEXT NOT NULL,
			cls TEXT,
			cls_l TEXT,
			sline INTEGER, eline INTEGER,
			meta TEXT
		);
		CREATE TABLE IF NOT EXISTS edges (
			file TEXT NOT NULL,
			src TEXT NOT NULL, src_l TEXT NOT NULL,
			dst TEXT NOT NULL, dst_l TEXT NOT NULL,
			kind TEXT NOT NULL,
			line INTEGER
		);
		CREATE INDEX IF NOT EXISTS ix_sym_name ON symbols(name_l);
		CREATE INDEX IF NOT EXISTS ix_sym_cls ON symbols(cls_l);
		CREATE INDEX IF NOT EXISTS ix_sym_file ON symbols(file);
		CREATE INDEX IF NOT EXISTS ix_edge_src ON edges(src_l);
		CREATE INDEX IF NOT EXISTS ix_edge_dst ON edges(dst_l);
		CREATE INDEX IF NOT EXISTS ix_edge_file ON edges(file);
	`);
	const v = db.prepare('SELECT v FROM meta WHERE k = ?').get('schema');
	if (v && Number(v.v) !== SCHEMA_VERSION) {
		db.exec('DELETE FROM files; DELETE FROM symbols; DELETE FROM edges;');
	}
	db.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)').run('schema', String(SCHEMA_VERSION));
	return db;
}

export function prepared(db) {
	return {
		getStamps: db.prepare('SELECT path, stamp FROM files'),
		setStamp: db.prepare('INSERT OR REPLACE INTO files (path, stamp) VALUES (?, ?)'),
		delFile: db.prepare('DELETE FROM files WHERE path = ?'),
		delSyms: db.prepare('DELETE FROM symbols WHERE file = ?'),
		delEdges: db.prepare('DELETE FROM edges WHERE file = ?'),
		addSym: db.prepare('INSERT INTO symbols (file, kind, name, name_l, cls, cls_l, sline, eline, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
		addEdge: db.prepare('INSERT INTO edges (file, src, src_l, dst, dst_l, kind, line) VALUES (?, ?, ?, ?, ?, ?, ?)'),
	};
}

export function setMeta(db, k, v) {
	db.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)').run(k, String(v));
}

export function getMeta(db, k) {
	return db.prepare('SELECT v FROM meta WHERE k = ?').get(k)?.v ?? null;
}
