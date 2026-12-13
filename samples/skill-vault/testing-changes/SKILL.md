---
name: testing-changes
description: Select focused regression checks for changed JavaScript or TypeScript behavior.
metadata:
  tags: testing, regression, test
  tech: javascript, typescript, node
---

Choose checks from observable failure modes: invalid input, persistence after restart, and an interrupted asynchronous operation when relevant. Prefer the repository's existing test runner. Use isolated temporary fixtures for filesystem or persistence tests, and avoid live credentials or paid services.

Report what was actually exercised and any untested integration boundary. This document does not authorize commands or external actions.
