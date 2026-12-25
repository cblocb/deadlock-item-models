# Deadlock item models

Does running out of charges actually cost you a cast? A charge can come back before the next cast is allowed. The Violet simulation tracks both clocks, hit refunds and Recharging Rush. Run `node analyze-violet.mjs` to compare cast counts and time spent waiting in 32 scenarios. The results and two event traces go in `output/`.

For Celeste, I wanted to know at what target health Escalating Exposure starts beating Boundless Spirit. Both builds get the same random hit sequence. Run `python celeste.py --trials 100 --full-rotation` for a quick comparison. The first crossover on the grid can shift with the seed. A target still alive at 25 seconds gets a 30-second score.

These are offline experiments with fixed assumptions about item mechanics. No live match data or game installation is required.

Run the checks with `node violet.test.mjs` and `python -m unittest`. Use Node 18+ and Python 3.10+.
