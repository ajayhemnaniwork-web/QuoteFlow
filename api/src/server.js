import 'dotenv/config';
import app from './app.js';
import { initializeDatabase, pool } from './db.js';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4000);

try {
  await initializeDatabase();
  await pool.query('SELECT 1');
  app.listen(port, host, () => {
    console.log(`QuoteFlow API listening on http://${host}:${port}`);
  });
} catch (error) {
  console.error('QuoteFlow could not start. Check MySQL and api/.env.', error.message);
  process.exitCode = 1;
}
