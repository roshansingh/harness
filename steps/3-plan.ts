// Step 3: pass context from one stage to the next, and let the user steer.
import { clarify } from "../src/clarify.ts";
import { makePlan } from "../src/plan.ts";
import { askUser, print } from "../src/terminal.ts";

const request = await askUser("What do you want to research?\n> ");
if (!request) throw new Error("Please type something to research");

const clarifications = await clarify(request);
const plan = await makePlan(request, clarifications);

print("\nApproved plan, ready for the research stage:");
print(JSON.stringify(plan, null, 2));
