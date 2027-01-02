// The run viewer: `npm run ui`, then open the address it prints. It only reads from the database.
import { createServer } from "node:http";
import { config } from "./config.ts";
import { openDb } from "./db.ts";
import { createLogger } from "./logger.ts";
import { listRuns, loadRun } from "./store.ts";
import { runPage, runsPage } from "./views.ts";

const log = createLogger("ui");
const sql = await openDb(config.DATABASE_URL);

// Returns undefined if there's no such page.
async function render(path: string): Promise<string | undefined> {
  if (path === "/") return runsPage(await listRuns(sql));
  const id = path.match(/^\/runs\/(\d{1,9})$/)?.[1];
  const run = id && (await loadRun(sql, Number(id)));
  return run ? runPage(run) : undefined;
}

const server = createServer(async (request, response) => {
  try {
    const body = await render(new URL(request.url ?? "/", "http://localhost").pathname);
    response.writeHead(body ? 200 : 404, {
      "Content-Type": "text/html; charset=utf-8",
      // A second lock on the door: even if something slipped past escaping, the browser won't run it.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    });
    response.end(body ?? "There's no page here. Go back to <a href='/'>all runs</a>.");
  } catch (error) {
    log.error("couldn't show the page", { error });
    response.writeHead(500).end("Something went wrong. The terminal running `npm run ui` has the details.");
  }
});

// 127.0.0.1 means only this computer can open it.
server.listen(config.UI_PORT, "127.0.0.1", () => log.info(`open http://localhost:${config.UI_PORT}`));
