# Hundred Block Dash

A 2 to 4 player party board game for phones: a city board, dice, contracts and Stars, with minigames between turns. Play friends on one phone or on their own phones in the same room.

- Where things stand and what's next: [`docs/STATUS.md`](docs/STATUS.md). What was done: [`docs/LOG.md`](docs/LOG.md).
- How to run and check it, the code map and which doc to read per task: [`CLAUDE.md`](CLAUDE.md).
- The minigames live in the shared [claw-core](https://github.com/Claws02/claw-core) submodule (`src/claw-core/`), also used by [CLAWGames](https://github.com/Claws02/CLAWGames).

```
git submodule update --init
npx --yes http-server -p 8129 -s -c-1 .
```
