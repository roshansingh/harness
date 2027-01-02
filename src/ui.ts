// The run viewer: `npm run ui`, then open the address it prints. It only reads from the database.
import { config } from "./config.ts";
import { openDb } from "./db.ts";
import { createLogger } from "./logger.ts";
import { createViewer } from "./server.ts";
import { listRuns, loadRun } from "./store.ts";
import { runPage, runsPage } from "./views.ts";

const log = createLogger("ui");
const sql = await openDb(config.DATABASE_URL);

const viewer = createViewer(async (path) => {
  if (path === "/") return runsPage(await listRuns(sql));
  const id = path.match(/^\/runs\/(\d{1,9})$/)?.[1];
  const run = id && (await loadRun(sql, Number(id)));
  return run ? runPage(run) : undefined;
});

// 127.0.0.1 means only this computer can connect.
viewer.listen(config.UI_PORT, "127.0.0.1", () => log.info(`open http://localhost:${config.UI_PORT}`));
