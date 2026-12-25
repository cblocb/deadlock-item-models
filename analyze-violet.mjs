// Run node analyze-violet.mjs to write the scenario grid and two event traces to output/.
import { simulate, fluid } from "./violet-charge-model.mjs";
import { writeFileSync, mkdirSync } from "node:fs";

const out = "output";
mkdirSync(out, { recursive: true });
const compact = (r) => ({
  casts: r.casts,
  firstStarved: r.firstStarved,
  firstZero: r.firstZero,
  starvedSeconds: r.starvedSeconds,
  rushProcs: r.rushProcs,
  rushGains: r.rushGains,
  naturalGains: r.naturalGains,
  castsPerMinute: r.castsPerMinute,
});

const deterministic = [];
for (const scenario of [
  { name: "3 hits; Rush 1s after ready", hits: 3 },
  { name: "2 hits; Rush 1s after ready", hits: 2 },
  { name: "1 hit; Rush 1s after ready", hits: 1 },
  { name: "3 hits; Rush 3s after ready", hits: 3, rushLag: 3 },
  { name: "3 hits; Rush every 25s", hits: 3, rushPeriod: 25 },
  { name: "3 hits; Rush every 35s", hits: 3, rushPeriod: 35 },
  { name: "3 hits; Rush every 40s", hits: 3, rushPeriod: 40 },
  { name: "3 hits; no Rush procs", hits: 3, rush: false },
  { name: "3 hits; pre-T3 1.5s refunds", hits: 3, hitRefund: 1.5 },
  { name: "3 hits; both cast every 7s", hits: 3, cadence: 7 },
  { name: "2 hits; both cast every 7s", hits: 2, cadence: 7 },
  {
    name: "3 hits; 10s fighting / 10s gap",
    hits: 3,
    contactOn: 10,
    contactOff: 10,
  },
  {
    name: "3 hits; start with 1 charge and Rush ready",
    hits: 3,
    initialCharges: 1,
  },
  {
    name: "3 hits; start with 1 charge and Rush on 25s cooldown",
    hits: 3,
    initialCharges: 1,
    initialRushCooldown: 25,
  },
  {
    name: "3 hits; full charges but Rush on 25s cooldown",
    hits: 3,
    initialRushCooldown: 25,
  },
  {
    name: "3 hits; 20% ability CDR and no Rush procs",
    hits: 3,
    abilityCDR: 0.2,
    rush: false,
  },
]) {
  for (const rapid of [false, true]) {
    const row = { scenario: scenario.name, rapid, options: scenario };
    for (const duration of [10, 20, 30, 60, 180, 600, 3600])
      row[duration] = compact(
        simulate({ ...scenario, rapid, duration, record: false }),
      );
    deterministic.push(row);
  }
}
const stochastic = [];
const median = (a) => {
  a.sort((a, b) => a - b);
  return a.length ? a[Math.floor(a.length / 2)] : null;
};
for (const accuracy of [1, 0.9, 0.8, 2 / 3, 0.5])
  for (const rapid of [false, true]) {
    const runs = Array.from({ length: 512 }, (_, seed) =>
      simulate({
        accuracy,
        rapid,
        duration: 180,
        seed: seed + 1,
        record: false,
      }),
    );
    const times = runs
      .filter((r) => r.firstStarved !== null)
      .map((r) => r.firstStarved);
    stochastic.push({
      accuracy,
      rapid,
      seeds: runs.length,
      meanCasts: runs.reduce((s, r) => s + r.casts, 0) / runs.length,
      meanWait: runs.reduce((s, r) => s + r.starvedSeconds, 0) / runs.length,
      stallProbability30:
        runs.filter((r) => r.firstStarved !== null && r.firstStarved < 30)
          .length / runs.length,
      stallProbability60:
        runs.filter((r) => r.firstStarved !== null && r.firstStarved < 60)
          .length / runs.length,
      stallProbability180: times.length / runs.length,
      medianFirstStallAmongStalled: median(times),
    });
  }
const bounds = [];
for (const hits of [1, 2, 3])
  for (const rapid of [false, true])
    bounds.push({
      hits,
      rapid,
      ...fluid({ hits, gate: rapid ? 4.9 : 7, recovery: rapid ? 15.48 : 18 }),
    });
const result = {
  assumptionsDate: "2026-10-19",
  mechanics: {
    baseRecovery: 18,
    rapidRecovery: 15.48,
    baseGate: 7,
    rapidGate: 4.9,
    baseCapacity: 3,
    rapidCapacity: 4,
    abilityRefundPerHeroHit: 2.5,
    itemRefundPerHeroHit: 1.25,
    rushCooldown: 25,
    rushThreshold: 200,
    rushDamageWindow: 3.5,
    incrementalUpgradeCost: 2400,
  },
  assumptions: [
    "Maxed Living Ink unless explicitly pre-T3; no other ability or item cooldown reduction.",
    "One hero hit per successful projectile; continuous target contact unless interrupted scenario; previous volley finished by 1.5 seconds; successful hits arrive at 0.3/0.9/1.5 seconds.",
    "Start at full charges with Rush ready; first cast at t=0; half-open fight interval excludes casts at the ending timestamp.",
    "Default Rush procs 1 second after its refunded timer becomes ready, conditional on enough eligible weapon damage; not a gun or reload simulation.",
    "Fixed Rush interval scenarios already include any reductions; hit refunds are not applied to that external interval again.",
    "Natural charge recharge is serial; flat refunds truncate at zero without banking overflow. A running timer is retained when Rush fills charges, as observed in replay.",
    "No other damage, buffs, cost-matched alternative item, incoming control, ammo, healing, or actual win probability is simulated.",
    "Monte Carlo hits are independent per projectile; probabilities describe this model, not inferred player accuracy.",
    "Fluid balance is an optimistic necessary supply test. Timer phase, lost overflow and capacity require discrete simulation.",
  ],
  deterministic,
  stochastic,
  fluidBounds: bounds,
};
writeFileSync(`${out}/results.json`, JSON.stringify(result, null, 2));
writeFileSync(
  `${out}/default-traces.json`,
  JSON.stringify([simulate({}), simulate({ rapid: true })], null, 2),
);
console.log(
  JSON.stringify(
    {
      deterministic: deterministic.map((x) => ({
        scenario: x.scenario,
        rapid: x.rapid,
        at30: x[30].casts,
        at60: x[60].casts,
        at180: x[180].casts,
        firstStall: x[3600].firstStarved,
      })),
      stochastic,
      bounds,
    },
    null,
    2,
  ),
);
