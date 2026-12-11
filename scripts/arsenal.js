process.env.DEMO_MODE = '1';
process.env.DB_PATH ??= 'data/arsenal-demo.sqlite';
process.env.PUBLIC_PREFIX ??= '/agenda-facil';
process.env.PORT ??= '4122';
process.env.HOST ??= '127.0.0.1';
await import('../src/server.js');
