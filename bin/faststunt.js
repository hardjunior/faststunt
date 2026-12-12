#!/usr/bin/env node
import { main } from '../src/cli.js';

main(process.argv.slice(2)).then(
	(code) => {
		process.exitCode = code ?? 0;
	},
	(err) => {
		console.error(`faststunt: ${err.message}`);
		if (process.env.FASTSTUNT_DEBUG) console.error(err.stack);
		process.exitCode = err.code === 'NO_CONFIG' ? 3 : 1;
	},
);
