import app from './app.js';
import connectDB from './config/db.js';
import { env } from './config/env.js';
import { startCronJobs, stopCronJobs } from './jobs/scheduler.js';

const startServer = () => {
  const server = app.listen(env.port, async () => {
    console.log(`Server is running on port ${env.port}`);
    await connectDB();
    startCronJobs();
  });

  const handleShutdown = (signal) => {
    console.log(`[SERVER] Received ${signal}, stopping cron jobs and shutting down...`);
    stopCronJobs();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
};

startServer();
