const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { closeResources } = require("../src/utils/close-resources");

const run = (script) => promisify(execFile)(process.execPath, ["-e", script], {
  cwd: path.resolve(__dirname, ".."), timeout: 15000,
  env: { ...process.env, NODE_ENV: "test", REDIS_HOST: "127.0.0.1", REDIS_PORT: "1",
    DB_HOST: "127.0.0.1", DB_NAME: "booknest_test", DB_USER: "test", DB_PASSWORD: "",
    JWT_ACCESS_SECRET: "redis-cleanup-test-secret-not-for-production" },
});

test("resource cleanup waits in dependency order and still closes later resources after errors", async () => {
  const calls = [];
  await assert.rejects(closeResources([
    async () => { calls.push("drained"); throw new Error("Drain failed"); },
    async () => { assert.deepEqual(calls, ["drained"]); calls.push("redis closed"); },
    async () => { assert.deepEqual(calls, ["drained", "redis closed"]); calls.push("database closed"); },
  ]), (error) => error instanceof AggregateError && error.errors[0].message === "Drain failed");
  assert.deepEqual(calls, ["drained", "redis closed", "database closed"]);
});

test("queue cleanup is idempotent and attempts all registered queues even if one fails", async () => {
  const { registerQueue, closeQueues, getQueueConnectionOptions, getWorkerConnectionOptions } = require("../src/config/redis");
  assert.equal(getQueueConnectionOptions().maxRetriesPerRequest, 1);
  assert.equal(getWorkerConnectionOptions().maxRetriesPerRequest, null);
  const calls = [];
  for (const name of ["first", "second"]) {
    const queue = new EventEmitter();
    queue.name = name;
    queue.close = () => {
      calls.push(name);
      if (name === "first") throw new Error("Close failed");
    };
    registerQueue(queue);
  }
  const first = closeQueues();
  assert.equal(closeQueues(), first);
  await assert.rejects(first, AggregateError);
  assert.deepEqual(calls, ["first", "second"]);
});

test("server shutdown drains HTTP and closes all real queue connections while Redis is unavailable", async () => {
  const { stdout } = await run(`
    const assert = require('node:assert/strict');
    const db = require('./src/config/db');
    const queues = [require('./src/queues/slot.queue').slotQueue,
      require('./src/queues/hold.queue').holdQueue,
      require('./src/queues/booking-expiration.queue').bookingExpirationQueue];
    let drained = false;
    const appPath = require.resolve('./src/app');
    require.cache[appPath] = { exports: { listen() {
      setImmediate(() => { process.emit('SIGTERM'); process.emit('SIGINT'); });
      return { on() {}, close(callback) { setTimeout(() => { drained = true; callback(); }, 30); } };
    } } };
    db.authenticate = async () => {};
    let closed = 0;
    db.close = async () => {
      assert.ok(drained);
      assert.ok(queues.every(queue => queue.closed));
      assert.equal(++closed, 1);
      console.log('server resources closed');
    };
    require('./server');
  `);
  assert.match(stdout, /server resources closed/);
});

for (const name of ["slot", "hold", "booking-expiration"]) {
  test(`${name} worker exits naturally when stopped before Redis becomes ready`, async () => {
    const { stdout } = await run(`
      const db = require('./src/config/db');
      let closed = 0;
      db.close = async () => {
        if (++closed !== 1) throw new Error('Database closed twice');
        console.log('worker resources closed');
      };
      if ('${name}' === 'booking-expiration') {
        require('./src/services/booking-expiration.service').expireOverdueBookings = async () => ({ scanned: 0, failed: 0 });
      }
      require('./src/workers/${name}.worker');
      setTimeout(() => { process.emit('SIGTERM'); process.emit('SIGINT'); }, 100);
    `);
    assert.match(stdout, /worker resources closed/);
  });

  test(`${name} worker drains active work before closing queues and MySQL`, async () => {
    const { stdout } = await run(`
      const assert = require('node:assert/strict');
      const { EventEmitter } = require('node:events');
      const bullmq = require('bullmq');
      const db = require('./src/config/db');
      let releaseJob, releaseReconciliation;
      const activeJob = new Promise(resolve => { releaseJob = resolve; });
      const reconciliation = new Promise(resolve => { releaseReconciliation = resolve; });
      let jobFinished = false;
      let reconciliationFinished = ${name !== 'booking-expiration'};
      const FakeWorker = class extends EventEmitter {
        constructor() { super(); setImmediate(() => this.emit('ready')); }
        async waitUntilReady() {}
        async close(force) {
          assert.equal(force, false, 'A ready worker must drain rather than force close');
          await activeJob;
          jobFinished = true;
        }
      };
      require.cache[require.resolve('bullmq')].exports = { ...bullmq, Worker: FakeWorker };
      const slot = require('./src/queues/slot.queue').slotQueue;
      const hold = require('./src/queues/hold.queue').holdQueue;
      const booking = require('./src/queues/booking-expiration.queue').bookingExpirationQueue;
      hold.getJobCounts = async () => ({});
      const expiration = require('./src/services/booking-expiration.service');
      expiration.expireOverdueBookings = async () => {
        await reconciliation;
        reconciliationFinished = true;
        return { scanned: 0, failed: 0 };
      };
      db.close = async () => {
        assert.ok(jobFinished);
        assert.ok(reconciliationFinished);
        assert.ok([slot, hold, booking].every(queue => queue.closed));
        console.log('active work drained and resources closed');
      };
      require('./src/workers/${name}.worker');
      setTimeout(() => { process.emit('SIGTERM'); process.emit('SIGINT'); }, 30);
      setTimeout(releaseJob, 60);
      setTimeout(releaseReconciliation, 90);
    `);
    assert.match(stdout, /active work drained and resources closed/);
  });
}

test("server startup failures also release queues and MySQL", async () => {
  try {
    await run(`
      const db = require('./src/config/db');
      const queue = require('./src/queues/slot.queue').slotQueue;
      const appPath = require.resolve('./src/app');
      require.cache[appPath] = { exports: {} };
      db.authenticate = async () => { throw new Error('Database unavailable'); };
      db.close = async () => {
        if (!queue.closed) throw new Error('Queue was not closed');
        console.log('startup resources closed');
      };
      require('./server');
    `);
    assert.fail("Startup failure must exit unsuccessfully");
  } catch (error) {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /startup resources closed/);
  }
});

test("database expiration recovery starts and keeps retrying independently of unavailable Redis", async () => {
  const { stdout } = await run(`
    const assert = require('node:assert/strict');
    const db = require('./src/config/db');
    const expiration = require('./src/services/booking-expiration.service');
    const originalInterval = global.setInterval;
    global.setInterval = (callback, delay, ...args) => originalInterval(callback, delay === 60000 ? 10 : delay, ...args);
    let calls = 0, active = 0, maxActive = 0;
    expiration.expireOverdueBookings = async ({ batchSize }) => {
      assert.equal(batchSize, 100);
      const attempt = ++calls;
      maxActive = Math.max(maxActive, ++active);
      try {
        if (attempt === 1) throw new Error('Temporary database outage');
        if (attempt === 2) await new Promise(resolve => setTimeout(resolve, 50));
        if (attempt === 3) setImmediate(() => process.emit('SIGTERM'));
        return { scanned: 1, expired: 1, failed: 0 };
      } finally { active--; }
    };
    db.close = async () => {
      assert.equal(calls, 3);
      assert.equal(maxActive, 1, 'Recovery sweeps must not overlap');
      assert.equal(active, 0);
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.equal(calls, 3, 'No new sweeps may start after shutdown');
      console.log('database recovery works without Redis');
    };
    require('./src/workers/booking-expiration.worker');
    assert.equal(calls, 1, 'The first recovery sweep must start immediately');
  `);
  assert.match(stdout, /database recovery works without Redis/);
  assert.doesNotMatch(stdout, /Worker connected to Redis/);
});

test("shutdown during Redis downtime waits for the initial database recovery sweep", async () => {
  const { stdout } = await run(`
    const assert = require('node:assert/strict');
    const db = require('./src/config/db');
    let finished = false;
    require('./src/services/booking-expiration.service').expireOverdueBookings = async () => {
      await new Promise(resolve => setTimeout(resolve, 100));
      finished = true;
      return { scanned: 0, failed: 0 };
    };
    db.close = async () => {
      assert.ok(finished, 'MySQL must remain open until recovery finishes');
      console.log('initial recovery drained');
    };
    require('./src/workers/booking-expiration.worker');
    setTimeout(() => process.emit('SIGTERM'), 20);
  `);
  assert.match(stdout, /initial recovery drained/);
});
