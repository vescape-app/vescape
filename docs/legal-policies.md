# Legal Policies

`shared/legal-policies.json` on `dev` is the only place where Legal Policies are edited. It is not
part of the app build.

```text
shared/legal-policies.json (dev)
  └─ server downloads it every 5 minutes, checks it, serves GET /legal-policies
       ├─ app downloads it when App Status reports another version
       └─ website reads it
```

## Publish a policy

1. Edit the row in `shared/legal-policies.json`. Check the law in an official source, link it in
   `sourceUrl`, and set `checkedAt` to the day of the check.
2. Merge to `dev`. **The merge is the publication**: it reaches installed apps without an app release.
3. After a few minutes, check that `https://api.vescape.app/legal-policies` shows the change. One bad
   row rejects the whole file: the server logs the problem and keeps serving the last valid policies.

The server is the only place that checks the file. The app and the website trust its answer.

## In the app

App Status carries `legalPoliciesVersion`, a hash of the policies. When it differs from the version
the app has, native `LegalPolicyCoordinator` downloads the document and stores it. App Status is
asked at app start and on every return to the foreground, so a failed download is tried again then.

The stored document is used offline. Before the first download there are no policies: the map shows
no countries, and Legal Mode cannot be switched on. An Online Block does not stop the download.

Native reads only the version, the country codes and the speeds, and passes the JSON on to JS through
`getLegalPolicies` and `onLegalPolicies`.

A new document reloads the alert rules of a running Board Session. When a country has no speed in it
any more, Legal Mode stays switched on for the Board but adds no speed alert, the board drawer shows
`N/A`, and Legal Mode cannot be switched on again there until the country has a speed.
