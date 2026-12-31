// Step 2: get data from the model that our code can use, not just text to read.
import { clarify } from "../src/clarify.ts";
import { askUser, print } from "../src/terminal.ts";

const request = await askUser("What do you want to research?\n> ");
if (!request) throw new Error("Please type something to research");

const clarifications = await clarify(request);

print("\nWhat the next stage will receive:");
print(JSON.stringify({ request, clarifications }, null, 2));
