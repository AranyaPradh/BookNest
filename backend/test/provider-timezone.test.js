const { test } = require("node:test");
const assert = require("node:assert/strict");

Object.assign(process.env, {
  NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_NAME: "booknest_test", DB_USER: "test",
  DB_PASSWORD: "", JWT_ACCESS_SECRET: "provider-timezone-test-secret-not-for-production",
});

const { providerApplicationSchema } = require("../src/validators/provider.validator");
const Provider = require("../src/models/provider.model");
const application = { business_name: "Test Salon", phone: "+919876543210", address: "Test Street, Kolkata" };

test("onboarding defaults to the supported timezone and rejects unsupported zones", () => {
  const defaults = providerApplicationSchema.validate(application);
  assert.equal(defaults.error, undefined);
  assert.equal(defaults.value.timezone, "Asia/Kolkata");
  const explicit = providerApplicationSchema.validate({ ...application, timezone: " Asia/Kolkata " });
  assert.equal(explicit.error, undefined);
  assert.equal(explicit.value.timezone, "Asia/Kolkata");
  for (const timezone of ["UTC", "Asia/Tokyo", "America/New_York", "Invalid/Zone", "", null]) {
    assert.ok(providerApplicationSchema.validate({ ...application, timezone }).error);
  }
});

test("model validation also enforces the scheduling timezone without contacting MySQL", async () => {
  const provider = Provider.build({});
  assert.equal(provider.timezone, "Asia/Kolkata");
  await provider.validate({ fields: ["timezone"] });
  for (const timezone of ["UTC", "Asia/Tokyo", "America/New_York", "Invalid/Zone", "", null]) {
    await assert.rejects(Provider.build({ timezone }).validate({ fields: ["timezone"] }), {
      name: "SequelizeValidationError",
    });
  }
});
