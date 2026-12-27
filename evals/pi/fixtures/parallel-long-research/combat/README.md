# Arena replay engine

Run `node --test combat.test.mjs` from the project root. No dependencies.
Each step consumes one input frame and mutates the encounter. Ticks start at
zero. Positions and times are integral. Enemy ids are unique strings. Missing
commands idle; enemy motion precedes collision and defense follows attacks.

A sweep starts at tick t, samples the forward arc at t+2 and t+3 and allows
another attack at t+6. Each living enemy may take damage once per attack,
even across a save/load. Later entrants are valid on the second sample.
A jab samples just once at t+1. A roll can interrupt windup, never impact
or recovery, evades on that tick and permits a fresh attack on the next tick.
Cancelled attacks must not contribute contacts to later attacks.

Damage uses the chain at attack start. The first damaging contact increments
the chain once for the next attack. Guard has a finite pool; spend only what
the hero's armor does not absorb. Health loss resets the chain.
Preserve public exports, the combat log shape and version 2 saves.
