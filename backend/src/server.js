const env = require('./config/env');
const app = require('./app');
const pool = require('./config/db');

async function startServer() {
  try {
    await pool.query('SELECT 1');
    console.log('MySQL connection pool established.');

    app.listen(env.port, () => {
      console.log(`SlotSure backend listening on port ${env.port} (${env.nodeEnv}, TZ=${env.tz})`);
    });
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
}

startServer();
