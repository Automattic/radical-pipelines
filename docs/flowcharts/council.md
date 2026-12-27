# A council's round

This chart mirrors [`reference/run/state.md`](../../skills/radical-pipelines/reference/run/state.md) § Councils: one turn of the role of a council of several members, from the members' positions to the published draft. The orchestrator wakes the secretary, who starts the members; every seat stays in its one turn until the round ends.

```mermaid
flowchart TD
    OPEN["The frontier names the council's role: a round opens, each member gets its worktree at the round's commit, and the secretary starts the members"] --> POSITION["Position: each member works out the whole result alone"]
    POSITION --> MERGE["Merge: the secretary writes the draft, with an open block wherever the members differ, and the merge map"]
    MERGE --> REVIEW["Review: each member reviews the draft alone, until every one has finished"]
    REVIEW --> TALK["Conversation: the messages open, and the members answer each other at once"]
    TALK --> ANSWERED{"Has every member answered, with no message after its answer that it had not read?"}
    ANSWERED -->|No| TALK
    ANSWERED -->|"Every member confirms the draft, which holds no open block"| LAND["The secretary ends its turn, and rp land publishes the draft as the council's role"]
    ANSWERED -->|"One asks for the next draft"| EIGHT{"Eighth draft?"}
    EIGHT -->|Yes| STALLED["Stalled: the run stops for the owner"]
    EIGHT -->|No| REVISE["Revise: the secretary writes the next draft as the members agreed. Settle, once a member has written nine messages, or on open blocks nobody wrote about: it also closes what is still open by the rules of its profile"]
    REVISE --> REVIEW
    LAND --> MOVED{"Has the artifact, or a thread the draft writes in, changed since the round opened?"}
    MOVED -->|No| DONE["Landed and certified; a later turn of the role is a new round of the same council"]
    MOVED -->|"Yes: superseded, nothing is published"| OPEN
    TALK -->|"At any moment, the secretary ends three turns in a row with nothing new in the thread"| STALLED
    STALLED -->|"The next run, after the secretary's turns: the round goes on where it was"| TALK
    STALLED -->|"The next run, after eight drafts"| OPEN
```
