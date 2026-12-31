// Step 1: the model has no memory. We create the illusion of one.
import { chat, type Message } from "../src/llm.ts";
import { print } from "../src/terminal.ts";

const system: Message = { role: "system", content: "Answer in one short sentence." };
const intro: Message = { role: "user", content: "Hi! I'm researching electric bikes." };
const question: Message = { role: "user", content: "What topic am I researching?" };

print("\n1. Tell the model something");
const reply = await chat([system, intro]);
print(`  model: ${reply.content}`);

print("\n2. Ask about it in a new call, without the history");
const forgot = await chat([system, question]);
print(`  model: ${forgot.content}`);

print("\n3. Ask again, sending the history too");
const remembered = await chat([system, intro, reply, question]);
print(`  model: ${remembered.content}`);
