"""Compare two historical Deadlock item choices with paired Monte Carlo trials.

Try python celeste.py --trials 100 --full-rotation. TTK is time to reach the
target's health under the scripted conditions. A target still standing at
25 seconds gets a 30-second penalty value, not an observed kill time.
Item wins refer only to a faster modeled kill, not to winning the match.

The model deliberately exposes its combat-state assumptions.  It compares the
same random shot sequence under both items (common random numbers), which keeps
Monte-Carlo noise in the item difference small.
"""

from __future__ import annotations

import argparse
import json
import math
import random
from dataclasses import dataclass


@dataclass(frozen=True)
class State:
    # Example late-game state. Base Spirit excludes the temporary Overflow bonus.
    # Both purchases raise the shared track bonus from 59 to 66.
    static_spirit_before_choice: float = 133.0
    common_track_bonus_from_choice: float = 7.0
    dagger_stacks: int = 4
    spell_stacks: int = 6
    overflow_active: bool = True
    surge_active: bool = True
    heroic_active: bool = True
    arcane_on_q: bool = True
    # Approximate post-mitigation weapon damage per landed bullet.
    bullet_damage_per_hit: float = 63.14
    clip: int = 8


def clamp(x: float, lo: float, hi: float) -> float:
    return min(hi, max(lo, x))


def resist_multiplier(resist_percent: float) -> float:
    """Positive-resistance branch used for the requested 0-60% grid."""
    return max(0.0, 1.0 - resist_percent / 100.0)


def player_spirit(state: State, item: str, t: float, slotlocked: bool) -> float:
    overflow = 40.0 if state.overflow_active and t < 16.95 else 0.0
    common = (
        state.static_spirit_before_choice
        + state.common_track_bonus_from_choice
        + overflow
    )
    if item == "boundless":
        return 1.15 * (common + 30.0)
    return common


def ability_spirit(state: State, item: str, t: float, slotlocked: bool) -> float:
    value = player_spirit(state, item, t, slotlocked) + 28.0  # Surge imbue on Q.
    # In the slot-locked comparison Boundless is purchased by selling Arcane.
    if state.arcane_on_q and not (slotlocked and item == "boundless"):
        value += 20.0
    return value


def spirit_multiplier(
    dagger_stacks: int, target_resist: float, first_hit: bool
) -> float:
    # Mystic Vulnerability and EE both supply the same -8 Spirit Resist after
    # their first Spirit hit.  Dagger amp is global and common to both items.
    resist = target_resist if first_hit else target_resist - 8.0
    return (1.0 + 0.11 * dagger_stacks) * resist_multiplier(resist)


def fire_interval(state: State, t: float, dagger_stacks: int) -> float:
    bonus = 11.0 * state.spell_stacks
    if state.overflow_active and t < 16.95:
        bonus += 30.0
    bonus += 9.0 * dagger_stacks
    if state.surge_active and t < 9.04:
        bonus += 20.0
    if state.heroic_active and t < 7.91:
        bonus += 26.0
    shots_per_second = (1.0 / 0.58) * (1.0 + bonus / 100.0)
    return 1.0 / shots_per_second


def reload_time(state: State) -> float:
    return 2.0 * max(0.0, 1.0 - 0.10 * state.spell_stacks)


def damage_curves(
    state: State,
    target_resist: float,
    accuracy: float,
    rng: random.Random,
    slotlocked: bool,
    full_rotation: bool = False,
    ability_accuracy: float = 0.8,
    exposure_lockout: float = 0.7,
    horizon: float = 25.0,
) -> tuple[list[tuple[float, float]], list[tuple[float, float]]]:
    """Return cumulative (time, damage) curves for a paired shot sequence."""
    curves = {"boundless": [], "exposure": []}
    totals = {"boundless": 0.0, "exposure": 0.0}

    # Open with Light Eater.  The triggering hit receives no EE amp; it then
    # creates EE stack one.  MV's shred likewise affects subsequent hits.
    for item in totals:
        spirit = ability_spirit(state, item, 0.0, slotlocked)
        raw = 40.0 + 0.47 * spirit
        totals[item] += raw * spirit_multiplier(
            state.dagger_stacks, target_resist, True
        )
        curves[item].append((0.0, totals[item]))

    ee_stacks = 1
    last_ee_stack_time = 0.0
    dagger_stacks = state.dagger_stacks
    shots_left = state.clip
    next_shot = fire_interval(state, 0.0, dagger_stacks)
    # Optional timed rotation. Both builds share the same ability attempts.
    ability_events = [
        (1.83, "dagger"),
        (4.56, "dagger"),
        (7.78, "dagger"),
        (8.30, "trick"),
    ]
    ability_index = 0

    while next_shot <= horizon or (
        full_rotation and ability_index < len(ability_events)
    ):
        next_ability = (
            ability_events[ability_index][0]
            if full_rotation and ability_index < len(ability_events)
            else math.inf
        )
        if min(next_ability, next_shot) > horizon:
            break
        if next_ability < next_shot:
            t, kind = ability_events[ability_index]
            ability_index += 1
            if rng.random() >= ability_accuracy:
                continue
            for item in totals:
                spirit = player_spirit(state, item, t, slotlocked)
                if kind == "dagger":
                    raw = 135.0 + 0.63 * spirit
                else:
                    # Maxed Trick barrier: (180 + 1.5 Spirit), 50% explosion.
                    raw = 0.5 * (180.0 + 1.5 * spirit)
                amp = 1.0 + (0.045 * ee_stacks if item == "exposure" else 0.0)
                totals[item] += (
                    raw * spirit_multiplier(dagger_stacks, target_resist, False) * amp
                )
            if ee_stacks < 12 and t - last_ee_stack_time >= exposure_lockout - 1e-9:
                ee_stacks += 1
                last_ee_stack_time = t
            if kind == "dagger":
                dagger_stacks = min(6, dagger_stacks + 1)
            for item in totals:
                curves[item].append((t, totals[item]))
            continue

        t = next_shot
        if t > horizon:
            break
        if rng.random() < accuracy:
            # Common post-mitigation weapon component.
            for item in totals:
                totals[item] += state.bullet_damage_per_hit

            # Every landed marked shot triggers maxed Light Eater.
            for item in totals:
                spirit = ability_spirit(state, item, t, slotlocked)
                raw_q = 40.0 + 0.54 * spirit
                amp = 1.0 + (0.045 * ee_stacks if item == "exposure" else 0.0)
                totals[item] += (
                    raw_q * spirit_multiplier(dagger_stacks, target_resist, False) * amp
                )

            # EE's 0.7-second cap is checked after the triggering hit, matching
            # replay damage-rider ordering.
            if ee_stacks < 12 and t - last_ee_stack_time >= exposure_lockout - 1e-9:
                ee_stacks += 1
                last_ee_stack_time = t

            for item in totals:
                curves[item].append((t, totals[item]))

        shots_left -= 1
        if shots_left == 0:
            next_shot += reload_time(state)
            shots_left = state.clip
        next_shot += fire_interval(state, next_shot, dagger_stacks)

    return curves["boundless"], curves["exposure"]


def ttk(
    curve: list[tuple[float, float]], health: float, horizon: float = 25.0
) -> float:
    for t, damage in curve:
        if damage >= health:
            return t
    return horizon + 5.0


def compare(
    state: State,
    health: float,
    resist: float,
    accuracy_mean: float,
    accuracy_sd: float,
    trials: int,
    seed: int,
    slotlocked: bool,
    full_rotation: bool = False,
    ability_accuracy: float = 0.8,
    exposure_lockout: float = 0.7,
) -> dict[str, float]:
    if trials <= 0:
        raise ValueError("trials must be positive")
    rng = random.Random(seed)
    b_sum = e_sum = 0.0
    e_wins = b_wins = ties = 0
    for _ in range(trials):
        # A bounded normal is adequate for sensitivity inputs.  A fitted Beta
        # should replace this once per-fight fired-shot counts are available.
        p = clamp(rng.gauss(accuracy_mean, accuracy_sd), 0.05, 0.95)
        b, e = damage_curves(
            state,
            resist,
            p,
            rng,
            slotlocked,
            full_rotation,
            ability_accuracy,
            exposure_lockout,
        )
        tb, te = ttk(b, health), ttk(e, health)
        b_sum += tb
        e_sum += te
        if te + 1e-9 < tb:
            e_wins += 1
        elif tb + 1e-9 < te:
            b_wins += 1
        else:
            ties += 1
    return {
        "boundless_mean_ttk": b_sum / trials,
        "exposure_mean_ttk": e_sum / trials,
        "delta_exposure_minus_boundless": (e_sum - b_sum) / trials,
        "exposure_win_probability": e_wins / trials,
        "boundless_win_probability": b_wins / trials,
        "tie_probability": ties / trials,
    }


def cutoff_for_resist(
    state: State,
    resist: float,
    accuracy_mean: float,
    accuracy_sd: float,
    trials: int,
    seed: int,
    slotlocked: bool,
    full_rotation: bool = False,
    ability_accuracy: float = 0.8,
    exposure_lockout: float = 0.7,
    minimum: int = 1000,
    maximum: int = 10000,
    step: int = 100,
) -> dict[str, float | None]:
    # "Cutoff" is the first health where EE has both lower mean TTK and a
    # >50% paired win rate.  Discrete shot damage creates later tie islands, so
    # return the first crossover and its local result rather than pretending
    # the boundary is mathematically smooth.
    for health in range(minimum, maximum + 1, step):
        result = compare(
            state,
            health,
            resist,
            accuracy_mean,
            accuracy_sd,
            trials,
            seed + health * 17 + int(resist * 101),
            slotlocked,
            full_rotation,
            ability_accuracy,
            exposure_lockout,
        )
        if (
            result["delta_exposure_minus_boundless"] < 0
            and result["exposure_win_probability"] > 0.5
        ):
            return {"health": health, **result}
    return {"health": None}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--accuracy", type=float, default=0.58)
    parser.add_argument("--accuracy-sd", type=float, default=0.10)
    parser.add_argument(
        "--trials", type=int, default=4000, help="paired trials per grid point"
    )
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--dagger-stacks", type=int, default=4)
    parser.add_argument("--slotlocked", action="store_true")
    parser.add_argument("--full-rotation", action="store_true")
    parser.add_argument("--ability-accuracy", type=float, default=0.8)
    parser.add_argument("--exposure-lockout", type=float, default=0.7)
    args = parser.parse_args()
    if args.trials <= 0 or not 0 <= args.dagger_stacks <= 6:
        parser.error(
            "trials must be positive and dagger stacks must be between 0 and 6"
        )
    if not (0 <= args.accuracy <= 1 and 0 <= args.ability_accuracy <= 1):
        parser.error("accuracy values must be between 0 and 1")
    if not all(
        math.isfinite(v) and v >= 0 for v in (args.accuracy_sd, args.exposure_lockout)
    ):
        parser.error(
            "standard deviation and exposure lockout must be finite and nonnegative"
        )

    state = State(dagger_stacks=args.dagger_stacks)
    rows = []
    for resist in [0, 10, 20, 30, 40, 50, 60]:
        rows.append(
            {
                "spirit_resist": resist,
                **cutoff_for_resist(
                    state,
                    resist,
                    args.accuracy,
                    args.accuracy_sd,
                    args.trials,
                    args.seed,
                    args.slotlocked,
                    args.full_rotation,
                    args.ability_accuracy,
                    args.exposure_lockout,
                ),
            }
        )
    print(
        json.dumps(
            {
                "state": state.__dict__,
                "trials_per_grid_point": args.trials,
                "base_seed": args.seed,
                "time_limit_seconds": 25,
                "timeout_score_seconds": 30,
                "accuracy_mean": args.accuracy,
                "accuracy_sd": args.accuracy_sd,
                "slotlocked": args.slotlocked,
                "full_rotation": args.full_rotation,
                "ability_accuracy": args.ability_accuracy,
                "exposure_lockout": args.exposure_lockout,
                "cutoffs": rows,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
