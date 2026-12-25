import { simulate, fluid } from "./violet-charge-model.mjs";
import assert from "node:assert/strict";
// Analytic corner cases and independently known schedules, not tautological tests.
let r = simulate({ hits: 0, rush: false, duration: 40 });
assert.deepEqual(r.castTimes, [0, 7, 14, 21, 36]);
assert.equal(r.firstStarved, 28);
assert.equal(r.starvedSeconds, 8);
r = simulate({
  hits: 0,
  rush: false,
  duration: 50,
  capacityOverride: 1,
  recoveryOverride: 10,
  gateOverride: 0,
});
assert.deepEqual(r.castTimes, [0, 10, 20, 30, 40]);
r = simulate({
  hits: 3,
  rush: false,
  duration: 40,
  capacityOverride: 1,
  recoveryOverride: 10,
  gateOverride: 0,
});
assert.deepEqual(
  r.castTimes,
  [0, 2.5, 5, 7.5, 10, 12.5, 15, 17.5, 20, 22.5, 25, 27.5, 30, 32.5, 35, 37.5],
);
for (const rapid of [false, true]) {
  r = simulate({ rapid, hits: 3, duration: 180 });
  assert.equal(r.casts, Math.ceil(180 / (rapid ? 4.9 : 7)));
  assert.equal(r.starvedSeconds, 0);
  // Refill may leave no charges before the gate, but that is not a missed cast.
  for (let k = 1; k < r.castTimes.length; k++)
    assert.ok(r.castTimes[k] - r.castTimes[k - 1] >= r.gate - 1e-7);
}
const halfOpen = simulate({ hits: 3, duration: 28 });
assert.equal(halfOpen.casts, 4);
const carry = simulate({
  hits: 0,
  rush: true,
  rushPeriod: 1000,
  rushLag: 1,
  duration: 22,
});
assert.deepEqual(carry.castTimes, [0, 7, 14, 21]);
const interrupted = simulate({ duration: 180, contactOn: 10, contactOff: 10 });
assert.ok(interrupted.castTimes.every((t) => t % 20 < 10));

assert.deepEqual(
  simulate({ accuracy: 0.65, seed: 121 }).castTimes,
  simulate({ accuracy: 0.65, seed: 121 }).castTimes,
);
assert.equal(fluid({ rush: false, hitRefund: 0 }).natural, 1 / 18);
assert.equal(
  simulate({ hits: 3, duration: 20, contactOn: 7, contactOff: 0 }).casts,
  3,
);
assert.throws(() => simulate({ rushPeriod: 0 }), RangeError);
assert.throws(() => simulate({ accuracy: 2 }), RangeError);
for (let seed = 1; seed <= 50; seed++) {
  const trial = simulate({ seed, accuracy: 0.65, rapid: seed % 2 === 0 });
  assert.equal(
    trial.trace.at(-1).q,
    trial.cap + trial.naturalGains + trial.rushGains - trial.casts,
  );
  assert.ok(
    trial.trace.every(
      (e, i, trace) =>
        e.q >= 0 && e.q <= trial.cap && (!i || e.t >= trace[i - 1].t),
    ),
  );
}
console.log("Violet schedules and charge conservation passed.");
