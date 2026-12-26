# Legal Policies

`shared/data/legal-policies.json` on `dev` is the only place where Legal Policies are edited. The
app, the server and the website all read this document.

```text
shared/data/legal-policies.json (dev)
  ├─ bundled into every app build
  └─ server reads it from GitHub, validates, serves GET /legal-policies
       ├─ app downloads it
       └─ website reads it
```

## Publish a policy

1. Edit the row in `shared/data/legal-policies.json`. Check the law in an official source, link it in
   `sourceUrl`, and set `checkedAt` to the day of the check.
2. Raise `revision` by one, also for a revert. The app ignores a document with a lower revision.
3. Merge to `dev`. **The merge is the publication**: it reaches installed apps without an app release.

One bad row rejects the whole document, on the server and in the app. `bun run test:android` checks
the file against the rules. Those rules live in `LegalPolicyDocument` (Kotlin and Swift), with shared
cases in `modules/vescape-core/shared/legal-policy-document-cases.json`. Unknown extra fields are
allowed, so an older app keeps working when a field is added.

## Which document is active

Native `LegalPolicyCoordinator` holds one active document per process. Everything reads it: the
Legal Policy resolver, Legal Mode, the alert rules of a Board Session, and the map through
`getLegalPolicies` and `onLegalPolicies`. JS never imports the file.

- The stored download is active when it is valid and its revision is not lower than the bundled one.
  Otherwise the bundled document is. Nothing waits for the network.
- Native asks the server at app start and on every return to the foreground, at most once in 5
  minutes after an answer. A failed request may be retried at once.
- `304`, an error status, an invalid body and a lower revision change nothing.
- The body and its ETag are stored as one record. A record that cannot be read counts as absent.
- An Online Block does not stop the download: Legal Mode is a local capability.

A new active document reloads the alert rules of a running Board Session. When a country has no
speed in it any more, Legal Mode stays switched on for the Board but adds no speed alert, the board
drawer shows `N/A`, and Legal Mode cannot be switched on again there until the country has a speed.
