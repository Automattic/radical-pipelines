# A council's round

This chart mirrors [`reference/run/state.md`](../../skills/radical-pipelines/reference/run/state.md) § Councils: one turn of the role of a council of several members, from the members' positions to the published draft. The orchestrator wakes the seats of each step and lands each when its turn ends; the next step starts once every one has answered.

```mermaid
flowchart TD
    OPEN["The frontier names the council's role: a round opens, and each member gets its worktree at the round's commit"] --> POSITION["Position: each member works out the whole result alone"]
    POSITION --> MERGE["Merge: the secretary writes the draft, with an open block wherever the members differ, and the merge map"]
    MERGE --> RESPOND["Respond: every member answers the draft with a message or ready; nobody sees the answers until all are in"]
    RESPOND --> READY{"Every member ready?"}
    READY -->|"No"| NINE{"Ninth Respond on this draft?"}
    NINE -->|No| RESPOND
    NINE -->|Yes| EIGHT
    READY -->|"Yes, after messages about the draft"| EIGHT
    READY -->|"Yes, nobody wrote about it, but it holds open blocks"| EIGHT
    READY -->|"Yes, nobody wrote about it and it holds no open block"| LAND["The draft is confirmed: rp land publishes it as the council's role"]
    EIGHT{"Eighth draft?"} -->|Yes| STALLED["Stalled: the run stops for the owner"]
    EIGHT -->|No| REVISE["Revise: the secretary changes the draft as the members agreed. Settle, after a ninth Respond or on open blocks nobody wrote about: it also closes what is still open by the rules of its profile"]
    REVISE --> RESPOND
    LAND --> MOVED{"Has the artifact, or a thread the draft writes in, changed since the round's commit?"}
    MOVED -->|No| DONE["Landed and certified; a later turn of the role is a new round of the same council"]
    MOVED -->|"Yes: superseded, nothing is published"| OPEN
    RESPOND -->|"A seat ends three turns in a row without answering, in any step"| STALLED
    STALLED -->|"The next run, after a seat that did not answer: the same step"| RESPOND
    STALLED -->|"The next run, after eight drafts"| OPEN
```
