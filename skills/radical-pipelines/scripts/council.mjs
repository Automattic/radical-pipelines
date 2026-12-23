// council — the conversation of a council of several members, kept in its council folder. It owns that folder: its files,
// the commands `council post` and `council ready`, and what comes next in a round. It runs no Git and holds no pipeline
// state: rp.mjs imports it, plans and lands with it, and passes in what depends on the pipeline. Zero dependencies.
//
// WORDS
//
//   council's role   `spec-producer`, `design-doc-producer`, or `reviewer`: the role whose turn the council takes.
//   seat             a member or the secretary, always named by its role name: `<council's role>-<member id>` or
//                    `<council's role>-secretary` (§ roleNameOf).
//   round            one turn of the council's role: a sequence of steps, numbered from 1.
//   step             in it each of its seats answers once, and nobody sees an answer until every one is in. Its kind:
//                      Position   every member, with `post`
//                      Merge      the secretary, with `post`: draft 1
//                      Respond    every member, with `post` or `ready`
//                      Revise     the secretary, with `post`: the next draft
//                      Settle     the secretary, with `post`: the next draft, deciding what is still open
//   runner           the first member: it runs the guardrails that run once.
//
// THE FOLDER
//
//   A round's council folder is `<rounds>/<n>/`, `<n>` from 1. `<rounds>` is the council's own folder, which rp.mjs chooses:
//   `<worktree folder root>/.council/<pipeline branch>/<council's role>/`. Every path below is in `<rounds>/<n>/`.
//
//   round.json            openRound, applyStep, endTurn, continueRound: the commands rp.mjs runs. A JSON object:
//     role                  the council's role
//     pipeline              the absolute path of the pipeline folder in the pipeline worktree
//     commit                the round's commit, its full hash; in a review, the review head
//     members               the member ids, in the configured order, two or more
//     frontier              the frontier entry the round opened on, an object kept as rp.mjs gives it and never read here
//     steps                 a list, step 1 first, each:
//       kind                  the step's kind
//       seats                 the seats that answer it
//       woken                 its seats that a plan woke and whose turn has not ended since
//       unanswered            by seat, how many turns in a row it ended without answering this step; a seat with none is absent
//       checks                the folders of the check records its runner answers for, new or reused, absolute paths
//   answers/<step>/<seat>   council post, council ready. A first line `post`, `open` (a secretary's post with --open), or
//                         `ready`, then the message.
//   thread.md             applyStep. Every answer of the finished steps, in order, written whole from answers/ each time.
//   members/<id>/         the member: its position, its evidence, its scratch. Never read here.
//   draft/                the secretary's working draft: `commit.md`, `files/`, `messages/`.
//   map.md                the secretary's merge map.
//   drafts/<n>/           council post, from the secretary: `draft/`'s contents and `map.md` as the post found them, links
//                         followed. `<n>` counts the secretary's posts of the round, from 1. The members read this copy
//                         and rp.mjs publishes it.
//   checks/<n>/           the record of one run of a guardrail that runs once. `<n>` counts the round's records, from 1.
//     check.json            applyStep. A JSON object: `guardrail`, its name; `text`, as the runner is given it; `commit`, the
//                         round's; and in a producer council `draft`, the number of the draft whose `files/` it runs on.
//     outcome.md            the runner, last, after the output it saves beside it. Its first line, `passed`, `failed`, or
//                         `blocked`, is the record's outcome; the record has none until that line is there.
//
//   Every file and folder written here appears whole or not at all, under a name beginning with a dot until it is whole:
//   an interrupted command is run again. An answer is a seat's last write, so a post interrupted before it left no draft.
//
// WHAT RP.MJS KEEPS
//
//   The turn record names the council folder of the open round, and that alone makes a round open. The command that ends a
//   round (a landing, `superseded`, `over` below, a `continueRound` that returns false) removes that name; the folder stays.
//   To open a round, rp.mjs records the folder `newRoundFolder` gives and then calls `openRound`: interrupted in between,
//   the record names a missing folder, which is a round that is over, and the next plan opens that same number.
//
// PLANNING: these write nothing.
//
//   firstStep(role, members)
//     The step a new round starts with, in the form of nextStep's `wake`.
//   nextStep(folder, members)
//     What comes next in the open round at `folder`, `members` the configured member ids in order. One of:
//       { action: "over" }                              the folder is missing, or the configured members are not the round's:
//                                                       plan from the frontier
//       { action: "wake", step, kind, seats, draft }    wake `seats`, those that have not answered step `step`, of kind `kind`;
//                                                       `draft` is the folder of the last posted draft, null before the first
//       { action: "land", draft }                       every member confirmed the draft at `draft`: publish that folder
//       { action: "stalled", reason }                   `<seat> ended three turns without answering` or `eight drafts without
//                                                       agreement`: wake nobody
//     `rp land --role <council's role>` publishes only on `land`.
//   readRound(folder)
//     The data of round.json, or null when the folder is missing.
//   newRoundFolder(rounds)
//     The path of the council's next round: one past the highest number in `rounds`, which need not exist.
//   earlierRounds(folder)
//     The council folders of the council's rounds before this one, the first round first.
//   pathsOf(folder)
//     { thread, draft, map, member(id) }: the paths an assignment gives. `draft` is the secretary's working draft; what the
//     members read is nextStep's `draft`.
//   roleNameOf(role, id)
//     The role name of the council's member `id`, or of its secretary for the id SECRETARY, which no member may have.
//   runnerOf(members)
//     The id of the runner.
//
// APPLYING: these write. Each, run again, changes nothing the first run did not.
//
//   openRound(folder, { role, pipeline, commit, members, frontier })
//     Creates the round, with no step yet, at a folder `newRoundFolder` gave.
//   applyStep(folder, next, { guardrails, sameFiles })
//     Applies any plan of an open round: `next` as firstStep or nextStep gave it, `over` aside. Writes thread.md; on `wake`
//     also opens the step when it is new, marks `seats` woken, and assigns the runner its checks, before rp.mjs writes the
//     assignments. Returns { assigned, checks }:
//       assigned              whether this is the step that gives the checks to the runner: a review's Position, and in a
//                             producer council the first Respond on a draft posted without --open that holds files
//       checks                a list of { guardrail, folder, stands }: the records of this step, or in any step of a review
//                             those of its Position. `stands`: its outcome is passed or failed, so nobody runs it again
//     A record is reused when a check of the same text on the same files passed or failed, in any round of the council.
//     Checks are assigned only while the runner is among `seats`.
//       guardrails            the profile's guardrails marked `once`, each { name, text }, `text` expanded for the runner
//       sameFiles(a, b)       for a review: whether two commits hold the same files but for the council's own threads; false
//                             when the clone lacks one. A producer council compares commit ids and drafts, and never calls it
//   endTurn(folder, seat)
//     For `rp land --role <seat>` after a turn a step woke: clears the seat's `woken` mark, and counts the turn when it was
//     marked and has not answered. Without the mark, or without the folder, it does nothing.
//   continueRound(folder)
//     For `rp start --apply` on an open round: clears the counts of unanswered turns. Returns whether the round goes on;
//     false when it is out of drafts or its folder is missing: the round is over.
//
// COMMANDS
//
//   COUNCIL_COMMANDS, by name, `council post` and `council ready`, each { usage, options, run } as rp.mjs's COMMANDS holds them.
//   `run(args, publishable)` takes parseArgs's result, with `step`, a value, and `open`, a flag, beside `_`, `role` and `body`.
//   It records the seat's one answer, prints a line, and may return a promise.
//     publishable(round, draft)   for the secretary's post without --open: builds the publication of the draft folder `draft`
//                             of `round` (§ readRound) without moving any branch, and throws RpError when it cannot be made.
//                             Its message is the reason, naming files by their path in the draft folder. `draft` also holds
//                             `map.md`, which is not published. May return a promise.
//
// ERRORS
//
//   RpError is the one class thrown on purpose, for what cannot be read, is malformed, or is refused, and nothing is written
//   then. rp.mjs imports it as its own, so one `catch` serves both files.

export class RpError extends Error {}
const pending = (name) => () => { throw new RpError(`${name}: not built yet`); };

export const SECRETARY = "secretary";
export const roleNameOf = (role, id) => `${role}-${id}`;
export const runnerOf = (members) => members[0];
export const pathsOf = pending("pathsOf");
export const readRound = pending("readRound");
export const newRoundFolder = pending("newRoundFolder");
export const earlierRounds = pending("earlierRounds");
export const firstStep = pending("firstStep");
export const nextStep = pending("nextStep");
export const openRound = pending("openRound");
export const applyStep = pending("applyStep");
export const endTurn = pending("endTurn");
export const continueRound = pending("continueRound");
export const COUNCIL_COMMANDS = {
  "council post": { run: pending("council post"), usage: "council post <council folder> --role <seat> --step <n> --body <file | -> [--open]",
    options: { "--role": "value", "--step": "value", "--body": "value", "--open": "flag" } },
  "council ready": { run: pending("council ready"), usage: "council ready <council folder> --role <seat> --step <n>", options: { "--role": "value", "--step": "value" } },
};
