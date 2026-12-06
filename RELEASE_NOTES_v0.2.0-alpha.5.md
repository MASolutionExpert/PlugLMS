# PlugLMS v0.2.0-alpha.5 — Prerelease notes

**Status:** Prerelease (owner must install and test on a real server; it becomes Stable/Latest only
after that approval).

**Base:** v0.2.0-alpha.4. Phase 3 (exam builder) was already merged; this release closes Phase 4 with a
correction of how attendance is captured.

## What changed since the previous release

### 1. Attendance is now captured from real Join events, not from token issuance
- `POST /api/plugnmeet/webhook` was added as the single attendance capture point. PlugNmeet fires
  `participant_joined` when a participant *actually enters the room*; the handler verifies the event and
  records attendance at that point.
- The previous approach wrote attendance immediately after `buildJoinUrl` / `getJoinToken` succeeded.
  Token issuance only proves our server asked PlugNmeet for a URL — the participant may never open it or
  ever join. That capture point was removed; `lib/join.ts` no longer writes attendance.
- `recordAttendance` (idempotent, one row per participant/course) is unchanged; the new handler calls it
  with `source = 'webinar'`.
- **`report` summary is unchanged in shape**, but numbers are real: a participant who never joined has no
  attendance row and is reported as absent. In the course report tab the participant shows as **حاضر** with
  the join time; in the CSV export the same row also carries "منبع ورود" (join source, i.e. "ورود به وبینار") and
  the join count, so webinar-driven attendance is distinguishable from a link/dashboard entry.

### 2. Webhook authentication (PlugNmeet's own scheme, no new secret)
- PlugNmeet signs outbound webhooks with a short-lived HS256 JWT whose issuer is the API key and whose
  `sha256` claim is `base64(sha256(rawBody))`. The handler verifies the JWT and recomputes the body hash
  (constant-time) before doing anything; a forged or tampered event is rejected with `401`.
- The same API key/secret already used for the server-to-server API signs these events — no third secret
  was introduced. Measured against PlugNmeet's `webhook/notifier.go` and `webhook/verify.go`; the
  Node.js blog sample's `hex` digest variant is also accepted so an older build cannot silently drop
  attendance.
- Unknown event types, unknown rooms, non-`phone-` identities, malformed phones and phones that are not
  enrolled in the matching course are acknowledged and **ignored** — attendance is never fabricated for a
  phone outside the roster.

### 3. Required PlugNmeet configuration (operator step — attendance depends on it)
On the PlugNmeet host, in `config.yaml`:

```yaml
client:
  webhook_conf:
    enable: true
    url: "https://<pluglms-host>/api/plugnmeet/webhook"
```

Without this, no events arrive and the report shows everyone as absent. This is a configuration gap by
design, not a bug; the README documents it next to the report feature.

### 4. Exam-score reporting in the course report
Course report rows now carry the participant's latest *graded* attempt (scored attempts only), with
awarded points, maximum and percentage; the summary aggregates graded count, average score and average
percentage. Ungraded attempts are reported as "not taken" rather than partially scored. (Already present
in the alpha.4 codebase; restated here because the report is the user-visible surface of the phase.)

### 5. CSV export
`GET /api/courses/[id]/report/export` returns the report as an RFC 4180 CSV (UTF-8 BOM, CRLF), which the
end user can open directly in Excel. A native `.xlsx` writer is not in this release — it remains a small,
separate piece of the cleanup phase; the export button is labelled CSV accordingly.

## What to test on the real server

1. Deploy with `IMAGE_TAG=0.2.0-alpha.5` (or build locally) and confirm the database migrations and
   seed come up cleanly.
2. Super admin → Settings → save the existing PlugNmeet URL/key/secret and run the connection test.
3. On the PlugNmeet host, set `client.webhook_conf.enable: true` and the URL above; restart PlugNmeet.
4. Create a course → add participants → provision the room → send a participant a join link.
5. Open the link from the participant's phone, confirm the room shows the participant as joined.
6. As the operator, open the course → **گزارش** tab: the participant should appear **حاضر** with the
   join time (Persian date format shown in the UI, ISO in the CSV), and the summary counters should move.
7. Repeat with an enrolled participant who never joins: expected to be absent, no invented row.
8. Run an exam submit and confirm the graded score appears in the same report row.
9. Click "خروجی CSV", open the file in Excel, confirm the Persian headers/names decode correctly and the
   lines are intact.
10. Optional: send the webhook with a wrong `sha256` claim and confirm `401`.

## Upgrade / installation notes

- Pull/upgrade the release image (`ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.5`) or run the
  install script; migrations run automatically at container start, then the seed, then the server.
- No manual SQL is required, and there is no destructive schema change in this release.
- If an earlier pre-release stored attendance rows produced at token-issuance time in a development
  database, those rows are historical test data; remove them explicitly before trusting the report.
- The webhook endpoint also needs the PlugNmeet outbound webhook configuration described in section 3 —
  this is the only external changed the operator must make.

## Known limitations (intentional, not defects)
- Attendance reflects the *first* join per participant per course (re-joins do not create extra rows);
  join counts in the report are therefore 1 for webinar-captured attendance.
- No automatic attendance export beyond the CSV; `.xlsx` native encoding is deferred.
- `participant_left` events are acknowledged but not yet converted to duration/duration-leaving data.
