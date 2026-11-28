// pm2 (process manager) முறை:
//   npm ci && npm run build
//   set -a && . /etc/test-shop.env && set +a      (env மதிப்புகள் — கோப்பில், இங்கே அல்ல)
//   pm2 start deploy/ecosystem.config.cjs && pm2 save
//   pm2 logs test-shop
module.exports = {
  apps: [
    {
      name: "test-shop",
      script: "backend/dist/server.js",
      cwd: __dirname + "/..",
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "300M",
      kill_timeout: 15000,
      env: { NODE_ENV: "production" },
      time: true,
    },
  ],
};
