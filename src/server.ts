// The viewer's web server, without its pages: it gets those from `render`.
import { createServer, type Server } from "node:http";
import { describeError } from "./errors.ts";
import { createLogger } from "./logger.ts";

const log = createLogger("ui");

// `render` returns undefined if there's no such page.
export function createViewer(render: (path: string) => Promise<string | undefined>): Server {
  return createServer(async (request, response) => {
    // A website can point its own name at this computer and read our answers. It can't fake the name, though.
    if (!isThisComputer(request.headers.host)) {
      response.writeHead(403).end("Open the viewer as localhost.");
      return;
    }
    try {
      const body = await render(new URL(request.url ?? "/", "http://localhost").pathname);
      response.writeHead(body ? 200 : 404, {
        "Content-Type": "text/html; charset=utf-8",
        // A second lock on the door: even if something slipped past escaping, the browser won't run it.
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      });
      response.end(body ?? "There's no page here. Go back to <a href='/'>all runs</a>.");
    } catch (error) {
      log.error("couldn't show the page", { error: describeError(error) });
      response.writeHead(500).end("Something went wrong. The terminal running `npm run ui` has the details.");
    }
  });
}

const isThisComputer = (host = "") => /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
