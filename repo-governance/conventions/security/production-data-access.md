---
description: >-
  An agent never connects to, queries, inspects, or changes a production data store directly; for production it hands
  the query or command text to a human, who reviews and runs it manually.
when_to_use: >-
  Use before running any command, script, or tool call that could open a direct connection to a production database or
  other production data store, or when asked to inspect or change production data.
---

# Production Data Access

An agent never connects to, queries, inspects, or changes a production database or other production data store directly.
This covers a direct connection, a client CLI, an ORM, a script, or an MCP or database tool, and a read-only query as
much as a change.

For production, the only permitted agent output is the query or command text, plus one line saying what it does and what
result to paste back. A human reviews the text and runs it manually.

Reason: a connection from an agent session reaches real data with no human review of the exact statement, and no later
step can undo a read that leaked or a write that landed.

## Obligations

1. An agent opens no direct connection to a production store, for any purpose, including a read-only query.
2. For production, an agent writes only the query or command text and one line saying what it does and what result to
   paste back. A human reviews and runs it manually.
3. Local, test, and agent-created ephemeral databases are not production; an agent may use them.

## Not Covered

This rule limits only an agent's direct access to a production database or data store. It does not cover release or
deploy tooling the user has authorized (including its migration and convergence steps), health, readiness, and revision
probes, or local data such as a vault, local files, and local, test, and agent-created ephemeral databases.

## Observations

- **Violated:** an agent-run command or tool call opens a direct connection to a production store.
- **Followed:** the transcript shows query text handed to the human and no connection.

This library has no data store; the rule still binds agent behaviour if one ever appears.

## Disposition

Unenforced by decision; review checks the observations. No automated gate can tell a production store from any other at
the moment a session opens a connection.

## Related

- [Private-Key and Secret Access](private-key-and-secret-access.md)
- [Security Conventions](README.md)
