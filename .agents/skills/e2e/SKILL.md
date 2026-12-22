---
name: e2e
description: Run, write and debug this repo's Maestro E2E tests. Use when user invokes `/e2e`, asks to run E2E tests, mentions Maestro flows or a failing smoke run, or wants Android end-to-end validation.
---

# E2E

`e2e/README.md` is the source of truth. Read the section you need:

- Running: "Pick a command", then "Rerun fast".
- A failure, local or CI: "Debug a failure".
- Adding or changing a flow: "Write a flow".

## Rules

- Run the smallest flow that covers the change. Do not follow it with a full `check`.
- Runs reset app data and take over the device. If another app is in front or another run is active,
  ask before using it.
- Prompts do not work without a terminal: pass `--suite`, `--device` and, for watch suites, `--watch`.
- Open the failure screenshot and view tree before proposing a cause. Do not raise a timeout or add a
  retry without evidence that the step is only slow.
- Fix missing tools in the shell or agent environment, not in `package.json` or project code.

## Report

```txt
E2E: pass|fail
Command: <exact command>
Failed step: <step and element id>
Cause: <what the screenshot and view tree show, or "unknown">
Next: <smallest action>
```

Include only the failing log lines and the screenshot path.
