const { createInterface } = require("node:readline/promises");
const { Writable } = require("node:stream");
const sequelize = require("../src/config/db");
const { bootstrapAdmin } = require("../src/services/admin.service");

const main = async () => {
  let prompt;
  let hideInput = false;
  try {
    if (!process.stdin.isTTY) throw new Error("Run bootstrap:admin in an interactive terminal");
    const output = new Writable({
      write(chunk, encoding, callback) {
        if (!hideInput) process.stdout.write(chunk);
        callback();
      }
    });
    prompt = createInterface({ input: process.stdin, output, terminal: true });
    const name = await prompt.question("Administrator name: ");
    const email = await prompt.question("Administrator email: ");
    process.stdout.write("Password (hidden): ");
    hideInput = true;
    const password = await prompt.question("");
    hideInput = false;
    process.stdout.write("\nConfirm password (hidden): ");
    hideInput = true;
    const confirmation = await prompt.question("");
    hideInput = false;
    process.stdout.write("\n");
    if (password !== confirmation) throw new Error("Passwords do not match");
    const user = await bootstrapAdmin({ name, email, password });
    console.log(`First administrator created: ${user.email} (ID ${user.id})`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    if (prompt) prompt.close();
    await sequelize.close();
  }
};

main().catch(() => { process.exitCode = 1; });
