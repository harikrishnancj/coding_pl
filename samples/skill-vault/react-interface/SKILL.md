---
name: react-interface
description: Review React component changes for state ownership, keyboard operation, and loading or error states.
metadata:
  tags: react, frontend, accessibility
  tech: react, jsx, tsx
---

When changing a React interface, identify the component that owns each editable value before adding state. Preserve focus when conditional content appears. For asynchronous actions, distinguish pending, empty, and failed results in the visible interface.

For behavior verification, consider [[testing-changes]]. This link is a suggestion to the user, not approval to load another skill.
