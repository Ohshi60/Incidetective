import { buildApp } from "./app.js";
import { runMigrations } from "./db/migrate.js";
import { failInterruptedInvestigations } from "./investigations/investigation-store.js";

const app = buildApp();

try {
  await runMigrations();
  app.log.info("Database migrations applied");
  const interrupted = await failInterruptedInvestigations();
  if (interrupted > 0) {
    app.log.warn(`Marked ${interrupted} interrupted investigation(s) failed`);
  }
  await app.listen({ port: 3000, host: "0.0.0.0" });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
