// The shapes the rules give to the rest of the game. Types only, no code.
// Everything here is plain data: numbers, strings, arrays and plain objects, so a state can be
// copied with JSON, sent to the other player, and hashed.
//
// Directions: metres and seconds, Y up. The table runs along Z, break end at +Z, rack end at -Z.
// X 0, Z 0 is the centre of the playing surface; Y 0 is the top of the felt.
// A ball resting on the felt has y equal to the ball radius.

/**
 * @typedef {Object} GameData
 * @property {Object} table    data/table.json
 * @property {Object} physics  data/physics.json
 */

/**
 * @typedef {Object} Ball
 * @property {number} id        0 is the cue ball, 1 to 15 are the numbered balls
 * @property {'cue'|'solid'|'stripe'|'eight'} kind   1-7 solid, 8 eight, 9-15 stripe
 * @property {'table'|'potted'|'off'} where   on (or above) the table / dropped in a pocket / left the table
 * @property {number} pocket    index into TableGeometry.pockets when potted, else -1
 * @property {number} x  @property {number} y  @property {number} z      centre of the ball
 * @property {number} vx @property {number} vy @property {number} vz     velocity, m/s
 * @property {number} wx @property {number} wy @property {number} wz     spin, radians per second
 * @property {number} qx @property {number} qy @property {number} qz @property {number} qw   which way the ball is turned (unit quaternion), for drawing
 * @property {boolean} moving   false once it has come to rest
 */

/**
 * @typedef {Object} GameState
 * @property {number} tick      ticks since the game was made (60 a second)
 * @property {'practice'} mode
 * @property {string} size      key into table.sizes: '7', '8' or '9'
 * @property {number} seed      the seeded generator's current value (build rule 5)
 * @property {'aim'|'rolling'|'place'} phase   waiting for a shot / balls are moving / the cue ball is in hand
 * @property {Ball[]} balls     always 16, index equals id
 * @property {number} shots     shots taken so far
 * @property {NudgeState} [nudge]  only while the nudge is switched on (item 41); missing means off
 * @property {true} [ballsBack]   item 46: balls shot off the table go back on (foot spot); only present when on, so a state
 *                                without it (the setting off, or from before item 46) hashes and plays exactly as before
 * @property {'small'|'tiny'|'big'|'huge'} [ballSize]  item 62: the balls are smaller (item 66: or bigger) (data/table.json ball.sizes); only present when not
 *                                normal, so a state without it (normal balls, or from before item 62) hashes and plays exactly
 *                                as before. Every rules function takes the radius from it (buildTable and getConst get it passed).
 */

/**
 * The nudge (HANDOFF item 41, rules/nudge.js). Present on the state only while the nudge is on, in practice
 * and in a match alike; it is copied by cloneState and hashed only when present, so a state without it hashes
 * exactly as before item 41.
 * @typedef {Object} NudgeState
 * @property {number[]} used   item 86: per player (0, 1; on the big table 0 to players - 1; practice uses 0): 1 once that
 *                               player has nudged in the shot in play, 0 otherwise. All 0 again the moment a new shot
 *                               is struck. (A state saved before item 86 has `next`, the old waits, instead: it counts as
 *                               nobody has nudged yet, and the first nudge or shot gives it `used`.)
 * @property {number[]} [next]  only on a state saved before item 86 (see `used`)
 */

/**
 * What a player does. Passed to step() on the tick it happens.
 * @typedef {ShootAction|PlaceAction|NudgeAction|NudgeSettingAction|SkipAction} Action
 *
 * @typedef {Object} SkipAction   the big table only (item 42 stage 3, rules/party.js skipTurn): the player whose turn
 *           it is is passed over (online: they lost the connection). Ignored unless state.players exists, the phase is
 *           'aim' or 'place' and `player` is state.turn. Events 'skip' { player } and 'turn' { player: next }.
 * @property {'skip'} type
 * @property {number} player   the player passed over (must be the one to play)
 *
 * @typedef {Object} NudgeAction   shove the table (item 41, W A S D during a roll). Ignored unless state.nudge exists,
 *           the phase is 'rolling' (a shot is in play), player `by` has not nudged yet in this shot (state.nudge.used[by],
 *           item 86: one nudge each per shot) and (dirX, dirZ) is
 *           exactly one of (1,0), (-1,0), (0,1), (0,-1). Never a foul by itself.
 * @property {'nudge'} type
 * @property {0|1} by        who nudged: 0 host / player 1 / practice, 1 friend / player 2
 * @property {number} dirX   the way the balls are kicked relative to the table (the key's way on the screen,
 * @property {number} dirZ   turned into a table direction by the view)
 *
 * @typedef {Object} NudgeSettingAction   practice only: the table's nudge button (ignored in a match)
 * @property {'nudgeSetting'} type
 * @property {boolean} on
 *
 * @typedef {Object} ShootAction
 * @property {'shoot'} type
 * @property {number} dirX   unit direction along the felt the cue points, X part
 * @property {number} dirZ   and Z part (dirX*dirX + dirZ*dirZ = 1)
 * @property {number} speed  how fast the cue ball leaves, m/s (0 to physics.maxShotSpeed)
 * @property {number} offX   where the tip hits, sideways, -1 (left edge) to 1 (right edge), 0 = centre
 * @property {number} offY   where the tip hits, up/down, -1 (bottom) to 1 (top), 0 = centre
 * @property {number} elevSin  sine of how far the butt of the cue is raised (0 = level)
 * @property {number} elevCos  cosine of the same angle
 *
 * @typedef {Object} PlaceAction
 * @property {'place'} type   put the cue ball down while phase is 'place'
 * @property {number} x
 * @property {number} z
 */

/**
 * What happened during a tick. `speed` is how hard the hit was (m/s along the line of the hit),
 * so the sound can follow it.
 * @typedef {Object} GameEvent
 * @property {'cueStrike'|'ballBall'|'cushion'|'tableBounce'|'railBounce'|'pocket'|'offTable'|'settled'|'nudge'} type
 *           'nudge' (item 41): { player, dirX, dirZ, speed }; every ball on the table got `speed` (m/s) the way
 *           dirX, dirZ (one of +X, -X, +Z, -Z); the table itself was shoved the other way. Comes before the tick's ball events.
 * @property {number} [player]  who nudged (nudge)
 * @property {number} [dirX] @property {number} [dirZ]   the way the balls were kicked (nudge)
 * @property {number} [ball]    the ball it happened to
 * @property {number} [other]   the second ball (ballBall)
 * @property {number} [pocket]  index into TableGeometry.pockets (pocket)
 * @property {number} [flat]  offTable only (from the physics): the ball's speed across the floor, m/s, when it reached the floor height
 * @property {boolean} [rail]  offTable only (item 98): the ball did not fly off, it was lying on top of a rail when everything stopped
 * @property {number} [speed]
 * @property {number} [x] @property {number} [y] @property {number} [z]   where it happened
 */

/**
 * The table worked out from data/table.json for one size. Used by the rules for hits and by the view for drawing.
 * @typedef {Object} TableGeometry
 * @property {number} length  @property {number} width      playing surface between the cushion noses
 * @property {number} halfL   @property {number} halfW
 * @property {{ax:number, az:number, bx:number, bz:number, nx:number, nz:number, kind:'nose'|'jaw'}[]} cushions
 *           straight pieces of cushion edge; (nx, nz) points into the playing area
 * @property {{x:number, z:number, r:number, kind:'corner'|'side'}[]} pockets   6 holes
 * @property {number} lineZ   Z of the line; behind the line is z > lineZ
 * @property {number} rackX   @property {number} rackZ      where the front ball of the rack sits
 * @property {number} outerHalfL  @property {number} outerHalfW   the outer edge of the wooden rail
 */

/**
 * The answer of firstContact(): what a level, centre-hit cue ball meets first, by plain geometry.
 * @typedef {Object} Contact
 * @property {'ball'|'cushion'|'pocket'|'none'} kind
 * @property {number} x  @property {number} z   where the cue ball's centre is at that moment
 * @property {number} ballId                    the ball that is hit, or -1
 * @property {number} targetDirX @property {number} targetDirZ   which way the hit ball sets off (0, 0 when no ball)
 * @property {number} cueDirX    @property {number} cueDirZ      which way the cue ball leaves (the bounce off a cushion, the glance off a ball)
 */

// ------------------------------------------------------------------------------------------------
// The 8-ball match (mode 'match'). Practice (mode 'practice') ignores all of this.
//
// Jon's rules (HANDOFF.md, Decisions, 2026-11-22 and 2026-11-23):
// - Coin flip for the first break (from the seed); on a rematch the winner breaks.
// - The breaker puts the cue ball down anywhere behind the line, then breaks.
// - The 8 dropping on the break, or leaving the table on the break: rack again, the same player breaks
//   again. Not a win or a loss, and not a foul. (Changed 2026-11-23, HANDOFF item 29: the 8 leaving the
//   table on the break used to lose.)
// - The table stays open after the break. Your group is the first ball you sink, without a foul,
//   on a shot after the break.
// - Fouls: the cue ball drops in a pocket or leaves the table; the cue ball touches no ball (only when
//   the host's noHitFoul setting is on, see below); the first ball the cue ball touches is not one of
//   yours (open table: any ball but the 8 is fine; on the break the 8 is fine too; once you are on the 8,
//   the 8 must be first); after the cue ball's first touch no ball reaches a cushion and no ball drops;
//   any ball leaves the table.
// - The cue ball touching no ball (HANDOFF item 31, host setting noHitFoul, default false):
//   off: not a foul. The turn passes to the other player, the cue ball stays where it stopped, no cue
//   ball in hand; the "a ball must reach a cushion" foul does not apply (there was no hit). If the cue
//   ball drops or leaves the table on that shot, it is still a foul (scratch / cueOffTable).
//   On: a foul, the other player has the cue ball in hand.
// - Hitting the 8 first on the break is not a foul (HANDOFF item 30). Later, on an open table, it is.
// - After a foul the other player has the cue ball in hand: anywhere on the table, or only behind the
//   line, as the foulRule setting says.
// - You keep shooting while you sink a ball of your own without a foul (on an open table: any ball but
//   the 8; on the break: any ball). Otherwise the turn passes.
// - A numbered ball that leaves the table stays out and counts as sunk for its group (and it is a foul).
// - The 8: you may only shoot at it once your group is gone. No pocket is called (changed 2026-11-23,
//   HANDOFF item 38: you used to click a pocket first, and the 8 in another pocket lost).
//   You win by sinking it in any pocket without a foul. You lose by: sinking it before your
//   group is gone; sinking it on a shot that is a foul (for example the cue ball drops too); the 8
//   leaving the table (except on the break). If you foul on the 8 shot and the 8 stays up, it is only a foul.
// - The nudge (HANDOFF item 41, W A S D, host setting, off by default; createGame opts.nudge): either player may nudge
//   while a shot is in play (from the strike until the balls rest), once each per shot (item 86: the shooter and the
//   waiting players alike; it comes back with every new shot, and a second nudge in the same shot does nothing). A nudge is never a
//   foul. Everything it causes belongs to the shot in play and is judged with it by the rules above, for the
//   shooter, whoever nudged: a ball it drops counts as sunk by the shot, the 8 follows the 8 rules, the cue ball
//   dropping is the shooter's scratch. Contacts it causes count like any other contact of the shot: if it pushes
//   the cue ball into a ball (or a ball into the cue ball) before the cue ball has hit anything, that ball is the
//   shot's first hit; a cushion it causes after the first hit counts as "a ball reached a cushion".
// - The rule set (HANDOFF item 84, host setting `rules`, one choice in the lobby that replaced the two settings
//   foulRule and noHitFoul): 'bar' (Bar Rules) or 'tournament' (Tournament Rules).
//   Bar Rules: the only fouls are the cue ball dropping (scratch) and the cue ball leaving the table. Hitting the
//   wrong ball first, hitting nothing, a ball leaving the table and no cushion after the hit are not fouls: the shot
//   is judged as a clean one. After a foul the cue ball goes anywhere. The nudge may be on.
//   Tournament Rules: every foul above (as with noHitFoul on); after a foul the cue ball goes behind the line. No
//   called shots (nothing to call; players call by voice on their honour). No nudge: a Tournament game never has the
//   nudge record, whatever opts.nudge says.
//   Everything else (the break, the 8, groups, winning) is the same under both. A state without `rules` (every game,
//   test and kept match from before item 84) plays by foulRule and noHitFoul as before, and hashes as before.

/**
 * The host's choices for a match.
 * @typedef {Object} MatchSettings
 * @property {'anywhere'|'behindLine'} foulRule   where the cue ball may be put after a foul (item 84: with `rules`,
 *           what the rule set means: Bar 'anywhere', Tournament 'behindLine')
 * @property {boolean} noHitFoul   the cue ball touching no ball is a foul (default false). A state kept
 *           from before this setting existed may lack it: missing counts as false (also in the hash).
 *           (Item 84: with `rules`, Bar false, Tournament true.)
 * @property {'bar'|'tournament'} [rules]   item 84: the rule set; missing on a state from before item 84
 */

/**
 * Extra fields on GameState when mode is 'match'. All plain data, all part of the hash.
 * @typedef {Object} MatchState
 * @property {'match'} mode
 * @property {MatchSettings} settings
 * @property {'aim'|'rolling'|'place'|'over'} phase      'over' once somebody has won
 * @property {0|1} turn              whose shot it is (player 0 or player 1)
 * @property {0|1} breaker           who broke (or breaks) this rack
 * @property {boolean} breakShot     the next shot is the break
 * @property {('open'|'solid'|'stripe')[]} groups   per player; both 'open' until groups are given out
 * @property {boolean} placeBehindLine   while phase is 'place': the cue ball may only go behind the line
 * @property {number} winner         -1 while playing, else 0 or 1
 * @property {''|'eight'|'eightEarly'|'eightOnFoul'|'eightOffTable'} overReason
 * @property {''|'scratch'|'cueOffTable'|'noHit'|'wrongBall'|'noCushion'|'ballOffTable'} lastFoul
 *           the foul of the last finished shot, '' if it was clean (for the small text line)
 * @property {Object} shot           what has happened during the shot now rolling (kept in the state so a
 *           game can be saved, sent and replayed in the middle of a roll): firstHit (ball id or -1),
 *           cushionAfterHit (boolean), potted (ball ids in order), off (ball ids), cuePotted, cueOff
 */

/**
 * createGame options for a match:
 *   { size, seed, mode: 'match', rules?: 'bar'|'tournament', foulRule: 'anywhere'|'behindLine', noHitFoul?: boolean, breaker?: 0|1 }
 * noHitFoul is false unless it is exactly true. Item 84: with `rules`, foulRule and noHitFoul are not read.
 * Without `breaker` the first break is a coin flip from the seed.
 *
 * A match has no extra actions of its own: 'place', 'shoot' and 'nudge' as in practice ('nudgeSetting' is ignored). (The 'call' action for the 8's
 * pocket was removed 2026-11-23, HANDOFF item 38; a state kept from before may still carry a
 * calledPocket field, which is ignored: not copied by cloneState and not in the hash.)
 * A 'place' action obeys placeBehindLine. canPlaceCue() answers for the current state.
 *
 * Extra events in a match (GameEvent.type):
 *   'foul'      { player, reason }             reason as in lastFoul
 *   'turn'      { player }                     it is now this player's shot (also sent when the same player goes on)
 *   'groups'    { player, group }              this player now has 'solid' or 'stripe' (the other has the other)
 *   'rerack'    { reason }                     the 8 dropped ('eightDown') or left the table ('eightOffTable')
 *                                              on the break; the balls are racked again
 *   'gameOver'  { winner, reason }             reason as in overReason
 * These come in the same tick as 'settled'.
 *
 * Helper: shooterTarget(state) -> 'open' | 'solid' | 'stripe' | 'eight'   what the player to shoot must hit first.
 * Helper: ballsLeft(state, player) -> number   balls of that player's group still on the table (7 while open).
 */

// Added with the match code (rules/match.js), on top of the contract above:
// - state.shot also has `pottedPockets` (the pocket of each ball in `potted`, same order) and `target`
//   (what the shooter had to hit first when the shot was played, as shooterTarget gave it; '' before the first shot).
// - The cue ball in hand has where 'potted' (pocket -1 when it was taken up from the table, or the pocket it
//   dropped in) or 'off'. Its x, z stay as a hint: the head spot at the start and after a rerack.
// - Behind the line for placing: the cue ball's centre on or behind the line (z >= lineZ).
// - shooterTarget gives 'eight' on an open table that has no solids and no stripes left on it.
// - When one shot has several fouls, lastFoul names the first of: scratch, cueOffTable, noHit, wrongBall,
//   ballOffTable, noCushion.
// - The 'foul' and 'turn' events come after a foul; a game-ending shot sends 'foul' (if any) then 'gameOver';
//   a rerack sends only 'rerack'.

// ------------------------------------------------------------------------------------------------
// The big table (HANDOFF item 42, rules/party.js): 2, 3 or 4 players, each with their own kind of ball.
//
// Jon's rules (HANDOFF.md item 42, 2026-11-28) and the readings written there:
// - Every match on the 12-foot table (size '12'), and every match with 3 or 4 players, plays by these rules; the
//   2 player game on the 7, 8 and 9-foot tables does not (it keeps every rule above). Item 75 (2026-11-29): 3 and 4
//   players on every table size (7, 8, 9 and 12-foot).
// - Kinds of ball: solids 1 to 7, stripes 9 to 15, white spots 16 to 22 ('spots'), checker 23 to 29 ('checker'),
//   and the 8. With 4 players all four kinds are racked (29 balls), with 3 solids, stripes and white spots (22 balls),
//   with 2 solids and stripes (the 15-ball triangle). Ball.kind can then also be 'spots' or 'checker'.
// - The rack: 29 balls as a kite (rows of 1, 2, 3, 4, 5, 6, 5, 3 from the apex), 22 as rows of 1, 2, 3, 4, 5, 4, 3
//   (data/table.json racks), the apex on the foot spot, the 8 in the slot nearest the middle, the kinds spread so no
//   kind is bunched (seeded), the same gap and jitter as the triangle. Item 75: a rack that would come nearer than
//   data/table.json spots.rackMargin to the end cushion moves up the table just far enough (setup.js rackApexZ).
// - The turn order is drawn at random (seeded) at the start of the first game; the first player in it breaks. On a
//   rematch the winner breaks and the order carries on from them (createGame opts.order and opts.breaker).
// - The break: as the 2 player game, the 8 dropping or leaving the table on the break racks again, the same breaker.
// - Getting your kind: the table is open after the break; the first ball you sink of a kind nobody has yet, on a
//   clean shot after the break, makes that kind yours. When only one player is left without a kind, they get the
//   kind that is left.
// - Fouls as the 2 player game, with the first ball judged so: while you have no kind it must be a ball of a kind
//   nobody has (never the 8; any ball on the break); once you have a kind, your own; once your seven are down, the 8.
//   A ball of a kind another player has, hit first, is 'wrongBall'. After a foul the NEXT player in the order has
//   the cue ball in hand (anywhere or behind the line, as foulRule says).
// - A ball of another player's kind that you sink stays down and counts for them. Your turn goes on only if you
//   sank a ball of your own kind (while you had no kind: a ball of a kind nobody had) on a clean shot; on the break
//   any ball sunk keeps the table.
// - The 8 sunk too early, or on a foul (the cue ball too, for example), or knocked off the table (with or without the
//   ballsBack setting) goes back on the foot spot or the nearest free place behind it (spotBalls); it is a foul
//   ('eightEarly' when nothing else was) and nobody is ever out. Other balls off the table: as ballsBack says.
// - The first player to sink their seven and then the 8 on a clean shot wins; the game ends there.
// - The nudge: one nudge per player per shot (state.nudge.used has `players` entries); by is 0 to players - 1.

/**
 * Extra fields on a big table state. Present only on such a state (and `players` on a practice game with a big
 * rack), copied by cloneState and hashed only when present, so every other state hashes exactly as before item 42.
 * @typedef {Object} PartyState
 * @property {2|3|4} players
 * @property {number[]} order     the turn order: each player 0 to players - 1 once (a match only)
 * @property {string[]} groups    per player: 'open' or 'solid' | 'stripe' | 'spots' | 'checker'
 * @property {number} turn @property {number} breaker @property {number} winner   0 to players - 1 (winner -1 while playing)
 * Also: overReason is only ever '' or 'eight'; lastFoul may also be 'eightEarly'; shot.target may also be 'spots' or
 * 'checker'. Helpers: kindOfId(id), kindsInPlay(state), nextPlayer(state, p); shooterTarget and ballsLeft answer for
 * the big table too. createGame options: players (3 or 4; 2 when left out), order, breaker.
 */

export {};
