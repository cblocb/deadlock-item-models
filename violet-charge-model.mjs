// Hybrid event model: integer charges, continuous countdowns, discrete hit refunds.
// All times are seconds. This isolates charge/cast throughput, not match DPS.
export function simulate(options = {}) {
  const o = {
    rapid: false,
    duration: 180,
    hits: 3,
    accuracy: null,
    seed: 1,
    rush: true,
    rushLag: 1,
    rushPeriod: null,
    initialRushCooldown: 0,
    initialCharges: null,
    abilityCDR: 0,
    itemCDR: 0,
    cadence: 0,
    recoveryOverride: null,
    capacityOverride: null,
    gateOverride: null,
    keepPartialAtFull: true,
    hitRefund: 2.5,
    hitOffsets: [0.3, 0.9, 1.5],
    contactOn: Infinity,
    contactOff: 0,
    record: true,
    ...options,
  };
  const cap = o.capacityOverride ?? (o.rapid ? 4 : 3);
  const recovery =
    o.recoveryOverride ?? 18 * (o.rapid ? 0.86 : 1) * (1 - o.abilityCDR);
  const gate = Math.max(o.gateOverride ?? (o.rapid ? 4.9 : 7), o.cadence);
  const eps = 1e-8,
    inf = Infinity;
  if (!(
    Number.isInteger(cap) &&
    cap > 0 &&
    Number.isFinite(o.duration) &&
    o.duration > 0 &&
    Number.isFinite(recovery) &&
    recovery > 0 &&
    Number.isFinite(gate) &&
    gate >= 0 &&
    Number.isInteger(o.initialCharges ?? cap) &&
    (o.initialCharges ?? cap) >= 0 &&
    Number.isInteger(o.hits) &&
    o.hits >= 0 &&
    o.hits <= 3 &&
    (o.accuracy === null || (o.accuracy >= 0 && o.accuracy <= 1)) &&
    o.hitOffsets.length === 3 &&
    o.hitOffsets.every((t) => Number.isFinite(t) && t >= 0) &&
    Math.max(...o.hitOffsets, gate) > eps &&
    (o.rushPeriod === null ||
      (Number.isFinite(o.rushPeriod) && o.rushPeriod > eps)) &&
    o.contactOn > eps &&
    o.contactOff >= 0 &&
    Number.isFinite(o.contactOff) &&
    o.hitRefund >= 0 &&
    Number.isFinite(o.hitRefund) &&
    o.rushLag >= 0 &&
    o.initialRushCooldown >= 0 &&
    o.itemCDR >= 0 &&
    o.itemCDR < 1
  ))
    throw new RangeError("Invalid duration, hit, charge or timer settings");
  let t = 0,
    q = Math.min(cap, o.initialCharges ?? cap),
    natural = q < cap ? recovery : inf;
  let castDue = 0,
    volleyEnd = 0,
    rushCD = inf,
    rushProc = inf;
  let rng = o.seed >>> 0,
    waitingSince = null,
    firstStarved = null,
    starved = 0;
  const queue = [],
    events = [],
    trace = [{ t: 0, q, casts: 0 }],
    casts = [],
    rushTimes = [];
  let hitCount = 0,
    naturalGains = 0,
    rushGains = 0,
    wastedRush = 0,
    wastedNatural = 0,
    lostRefund = 0,
    firstZero = null;
  const log = (type, extra = {}) => {
    if (o.record) {
      events.push({ t, type, q, ...extra });
      trace.push({ t, q, casts: casts.length });
    }
  };
  const rand = () => {
    rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
    return rng / 4294967296;
  };
  const isContact = (x) =>
    !Number.isFinite(o.contactOn) ||
    o.contactOff === 0 ||
    x % (o.contactOn + o.contactOff) < o.contactOn - eps;
  const nextContact = (x) =>
    isContact(x)
      ? x
      : x + (o.contactOn + o.contactOff) - (x % (o.contactOn + o.contactOff));
  const contactBoundary = (x) => {
    if (!Number.isFinite(o.contactOn) || !o.contactOff) return inf;
    const phase = x % (o.contactOn + o.contactOff);
    return (
      x +
      (phase < o.contactOn - eps
        ? o.contactOn - phase
        : o.contactOn + o.contactOff - phase)
    );
  };
  if (o.rush) {
    if (o.rushPeriod !== null) rushProc = o.initialRushCooldown + o.rushLag;
    else if (o.initialRushCooldown > 0) rushCD = o.initialRushCooldown;
    else rushProc = o.rushLag;
  }
  function finishNatural() {
    if (q < cap) {
      q++;
      naturalGains++;
      log("natural_charge");
    } else {
      wastedNatural++;
      log("natural_at_full");
    }
    natural = q < cap ? t + recovery : inf;
  }
  function refund() {
    hitCount++;
    if (Number.isFinite(natural)) {
      const left = natural - t;
      lostRefund += Math.max(0, o.hitRefund - left);
      natural = Math.max(t, natural - o.hitRefund);
      if (natural <= t + eps) finishNatural();
    } else lostRefund += o.hitRefund;
    if (Number.isFinite(rushCD)) rushCD = Math.max(t, rushCD - o.hitRefund / 2);
    log("ink_hit");
  }
  let guard = 0;
  while (t < o.duration - eps) {
    if (++guard > 1000000) throw new Error("Event loop did not converge");
    // A delayed cast is measured only once the use delay and prior volley permit it.
    const wanted = Math.max(castDue, volleyEnd);
    if (isContact(t) && wanted <= t + eps && q === 0 && waitingSince === null) {
      waitingSince = t;
      firstStarved ??= t;
      log("charge_wait_start");
    }
    let attempt = q > 0 ? nextContact(Math.max(t, wanted)) : inf;
    const nextHit = queue.length ? queue[0] : inf;
    const waitCheck =
      q === 0 && waitingSince === null && wanted > t + eps
        ? nextContact(wanted)
        : inf;
    let next = Math.min(
      natural,
      rushCD,
      rushProc,
      nextHit,
      attempt,
      waitCheck,
      contactBoundary(t),
      o.duration,
    );
    if (next < t - eps) throw new Error("Time reversed");
    if (waitingSince !== null && isContact(t)) starved += next - t;
    t = next;
    if (t >= o.duration - eps) break; // Half-open fight [0, duration).
    if (natural <= t + eps) finishNatural();
    while (queue.length && queue[0] <= t + eps) {
      queue.shift();
      refund();
    }
    if (rushCD <= t + eps) {
      rushCD = inf;
      rushProc = t + o.rushLag;
      log("rush_ready");
    }
    if (rushProc <= t + eps) {
      if (!isContact(t)) rushProc = nextContact(t) + o.rushLag;
      else {
        rushTimes.push(t);
        if (q < cap) {
          q++;
          rushGains++;
          log("rush_charge");
        } else {
          wastedRush++;
          log("rush_at_full");
        }
        if (q === cap && !o.keepPartialAtFull) natural = inf;
        if (o.rushPeriod !== null) {
          rushProc = t + o.rushPeriod;
        } else {
          rushProc = inf;
          rushCD = t + 25 * (1 - o.itemCDR);
        }
      }
    }
    if (!isContact(t)) waitingSince = null;
    if (isContact(t) && q > 0 && Math.max(castDue, volleyEnd) <= t + eps) {
      waitingSince = null;
      q--;
      casts.push(t);
      if (q === 0) firstZero ??= t;
      if (!Number.isFinite(natural)) natural = t + recovery;
      castDue = t + gate;
      volleyEnd = t + Math.max(...o.hitOffsets);
      for (let k = 0; k < 3; k++) {
        const hit = o.accuracy !== null ? rand() < o.accuracy : k < o.hits;
        if (hit) queue.push(t + o.hitOffsets[k]);
      }
      queue.sort((a, b) => a - b);
      log("cast");
    }
    if (q < 0 || q > cap) throw new Error("Charge capacity violation");
  }
  if (o.record) trace.push({ t: o.duration, q, casts: casts.length });
  return {
    options: o,
    cap,
    recovery,
    gate,
    casts: casts.length,
    castTimes: casts,
    castsPerMinute: (casts.length / o.duration) * 60,
    inkHits: hitCount,
    firstZero,
    firstStarved,
    starvedSeconds: starved,
    naturalGains,
    rushGains,
    rushProcs: rushTimes.length,
    wastedRush,
    wastedNatural,
    lostRefund,
    rushTimes,
    events,
    trace,
  };
}

// A fluid upper bound; discards capacity/overflow/phase losses.
export function fluid({
  gate = 7,
  recovery = 18,
  hits = 3,
  rush = true,
  rushPeriod = null,
  itemCDR = 0,
  hitRefund = 2.5,
} = {}) {
  const natural = (1 + (hitRefund * hits) / gate) / recovery;
  const rushRate = !rush
    ? 0
    : rushPeriod
      ? 1 / rushPeriod
      : (1 + (hitRefund * hits) / (2 * gate)) / (25 * (1 - itemCDR));
  const demand = 1 / gate,
    deficit = demand - natural;
  return {
    demand,
    natural,
    rushRate,
    net: natural + rushRate - demand,
    maxRushInterval: deficit > 0 ? 1 / deficit : null,
  };
}
