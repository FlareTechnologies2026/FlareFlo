/**
 * PM2 runs two apps per stage. The settings come from a file that Node reads itself, so PM2 never
 * writes them to its own dump file. `current` is a link to the newest release (see docs/deploy.md).
 *
 *   STAGE=production pm2 reload ecosystem.config.js
 */
const stage = process.env.STAGE || 'production';
const dev = stage === 'dev';
const suffix = dev ? '-dev' : '';

const shared = {
  cwd: `/srv/flareflo/${stage}/current`,
  node_args: `--env-file=/etc/flareflo/${stage}.env`,
  env: { NODE_ENV: 'production' },
  exec_mode: 'fork',
  exp_backoff_restart_delay: 200,
};

module.exports = {
  apps: [
    {
      ...shared,
      name: `flareflo-web${suffix}`,
      script: 'node_modules/next/dist/bin/next',
      // Only Nginx on this server can reach it.
      args: `start -p ${dev ? 3101 : 3100} -H 127.0.0.1`,
      max_memory_restart: '700M',
      kill_timeout: 10_000,
    },
    {
      ...shared,
      name: `flareflo-worker${suffix}`,
      script: 'dist/worker.js',
      max_memory_restart: '500M',
      // An email on its way may take 35 seconds to finish. Killing it means nobody knows if it went.
      kill_timeout: 45_000,
    },
  ],
};
