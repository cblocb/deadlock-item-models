import random
import unittest
from celeste import State, compare, damage_curves, ttk


class PairedTrialTests(unittest.TestCase):
    def test_equal_event_times_in_both_builds(self):
        for seed in range(20):
            a, b = damage_curves(
                State(), 20, 0.65, random.Random(seed), True, full_rotation=True
            )
            self.assertEqual([t for t, _ in a], [t for t, _ in b])
            for curve in (a, b):
                self.assertTrue(
                    all(
                        t1 <= t2 and d1 < d2
                        for (t1, d1), (t2, d2) in zip(curve, curve[1:])
                    )
                )

    def test_shots_miss_but_the_opening_hit_remains(self):
        a, b = damage_curves(State(), 20, 0, random.Random(1), False)
        self.assertEqual(len(a), 1)
        self.assertEqual(len(b), 1)
        self.assertGreater(a[0][1], b[0][1])

    def test_ability_events_stop_at_short_horizon(self):
        a, b = damage_curves(
            State(), 20, 1, random.Random(1), False, True, 1, horizon=1.81
        )
        self.assertTrue(all(t <= 1.81 for t, _ in a + b))

    def test_ttk_is_first_crossing_or_timeout_score(self):
        self.assertEqual(ttk([(0, 50), (1.5, 90), (2, 100)], 90), 1.5)
        self.assertEqual(ttk([(0, 50)], 60), 30.0)

    def test_reproducible_and_exhaustive(self):
        args = State(), 3500, 20, 0.58, 0.1, 100, 42, False
        result = compare(*args)
        self.assertEqual(result, compare(*args))
        self.assertAlmostEqual(
            sum(
                result[k]
                for k in (
                    "tie_probability",
                    "exposure_win_probability",
                    "boundless_win_probability",
                )
            ),
            1,
        )
        self.assertAlmostEqual(
            result["exposure_mean_ttk"] - result["boundless_mean_ttk"],
            result["delta_exposure_minus_boundless"],
        )

    def test_invalid_trials(self):
        with self.assertRaises(ValueError):
            compare(State(), 1000, 20, 0.58, 0.1, 0, 1, False)


if __name__ == "__main__":
    unittest.main()
