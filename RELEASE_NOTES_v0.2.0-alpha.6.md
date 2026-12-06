# PlugLMS v0.2.0-alpha.6 — Prerelease notes

**Status:** Prerelease. The owner installs and tests this build on the real server; it becomes
Stable/Latest only after that approval (PROJECT_RULES §1).

**Base:** tag `v0.2.0-alpha.5`. This build continues Phase 5 (cleanup & hardening). It contains **no
database migration** — no new migration file, no destructive change, and no schema edit. The only data
change is one additive permission grant in the idempotent seed (the operator role receives
`audit.view`, item 4). Everything below was shipped as production code; the release gates
(`npm run build`, `npm run typecheck`, `npm test`) were run green on this commit.

## What to build

### 1. The participant exam flow works end to end (bug fix)
In alpha.5 the submit endpoint existed at `/api/exams/[examId]/attempts/submit`. Next.js collapses
that folder into the parent `/attempts` segment and serves the parent route instead, so a submit
request was answered with **405 Method Not Allowed** and grading never ran. The submit handler was
therefore moved onto the same route that starts an attempt (`PUT /api/exams/[examId]/attempts`,
alongside `POST` for start/resume) and the shadowed `submit/` folder was deleted.

Server-side grading rules are unchanged and remain enforced in code, never by the client:
the participant only sends selections/text; the score is recomputed from the stored correct answers
and the question snapshot taken when the attempt started. Answers for questions outside that
snapshot are ignored; a resubmission of a graded attempt returns `409`.

### 2. Participant read path: "آزمون‌های من"
A new authenticated, participant-facing endpoint `GET /api/me/exams` lists the open exams of every
course the caller is enrolled in. The payload (`ParticipantExamSummary`) carries no grading material
— no correct answers, no reference or explanation fields — and each row also reports how many
attempts are left in the limit, whether an attempt is currently open (so the UI offers "ادامه تلاش"
rather than "شروع"), and the latest graded result.

It is wired to a new **«آزمون‌های من»** tab on the participant dashboard `/my`, backed by the
`ParticipantExamPanel` component: start or resume an attempt, answer single/multiple choice,
true-false and short-text questions, watch a live countdown, and review the result (awarded / total /
percentage / submission time) after submitting.

A participant who is not enrolled in the relevant course receives `403` when starting or submitting.

### 3. Login brute-force guard
The operator/super-admin password endpoint had no attempt limit. Failed logins are now counted per
username **and** per source IP inside a 15-minute sliding window; once the threshold (10 failures)
is reached the endpoint returns `429` for the remainder of the window, without revealing whether
the credentials were correct. The username is included in the `login_failed` audit row so the counter
can be queried, and the guard query runs against the existing audit table — no new column, no
migration. The SMS OTP flow already had its own send-rate limit (5 codes / 10 minutes / phone) and is
unaffected.

### 4. Audit trail viewer (operator/super-admin)
`GET /api/audit` (guarded by the `audit.view` permission) returns a cursor-paginated feed of audit
rows with an optional action filter. The dashboard gained an **Audit** tab that only appears for roles
holding the new permission; the seed already grants `audit.view` to the operator role. Cursor
pagination was also fixed in the panel: scrolling now appends the next page instead of replacing what
the operator already read.

### 5. Native XLSX export, alongside CSV
`GET /api/courses/[id]/report/export` now accepts `format=xlsx` and writes a real `.xlsx` workbook
(OOXML package: `[Content_Types].xml`, styles, shared strings and the sheet, stored as ZIP entries with
the CRLF/entry names Excel expects). The writer is implemented in-house, so **no new runtime dependency
was added**; `format=csv` remains the default and the literal UTF-8-BOM CSV output of alpha.5 is
unchanged. Both formats can be produced from the same report data.

### 6. Transactions on the write hot-spots
Three write paths that previously issued one round-trip per row now commit atomically in a single
transaction: submitting an exam's answers, importing/pasting a participant column (user creation,
membership creation and access-token up-write together), and renumbering exam questions after an
edit/delete. Failure partway through no longer leaves a half-imported roster or a half-renumbered
question list.

### 7. Installer corrections
Three corruptions in `deploy/install.sh` were repaired: the `APP_ORIFIN` typo, a bash `If`/`"#1"`
quoting defect in the prerequisite checks, and `api/heath` in the health probe. The script also reads
the image tag from `package.json` and falls back to the literal `0.2.0-alpha.6` (the fallback string
is updated by this release).

### 8. OTP resend cooldown (carried from the last commit of alpha.5's development line)
The resend cooldown compared against the 10-minute rate window instead of the 10-second cooldown and
therefore never applied. The comparison now uses the dedicated cooldown constant, so the resend
button is really throttled. The 5-codes/10-minutes per-phone rate limit is unchanged.

## What to test on the real server

1. Deploy with `IMAGE_TAG=0.2.0-alpha.6` (or build locally); migrations and seed run at container
   start and should come up cleanly.
2. Super admin → **تنظیمات** → save the existing PlugNmeet URL/key/secret and run the connection test.
   Confirm the PlugNmeet webhook configuration
   (`client.webhook_conf.enable: true`, URL `https://<host>/api/plugnmeet/webhook`) is still in place
   so attendance keeps being captured.
3. **Login guard:** sign in with an operator account and fail the password 10 times in a row from the
   same client (or from varying usernames behind one IP). The 11th attempt must return `429`
   («به دلیل تلاش‌های ناموفق زیاد ورود موقتاً قفل شده است»); wait 15 minutes and it clears again.
   A correct password for an unchanged user should still work in between if the total stays below 10.
4. **OTP resend:** request an OTP, press «درخواست مجدد» immediately and confirm the button is still
   cooldown-limited (local part only changes after the cooldown).
5. **Course → آزمون tab:** add questions, set duration/maximum score, then open the course as the
   participant's own user (or sign in as that user).
6. Participant dashboard → **«آزمون‌های من»**: the exam appears, the attempts column shows
   «N از M», and previously submitted exams keep their last result.
7. Start the exam; confirm the questions arrive in a shuffled order and none of the options carry a
   highlight or any answer marker. Navigate away and back (or refresh) — the attempt should still be
   open and resumable.
8. Answer a mix of the four question types (single, multiple, true/false, short text) and submit.
   The result must be a score computed from what was actually selected, shown in the success view.
9. Submit the same attempt again (after reloading the page): expect a second submission to be refused
   with a "already submitted" error rather than a new grade.
10. **Attempt limit:** set `attemptLimit` to 1 and try a second start; the button must be disabled /
    the API must refuse it — an exhausted participant should not be able to begin another attempt.
11. **Audit tab:** with an operator account, open the dashboard and open the **Audit** tab; it lists
    recent rows and the page should append more when scrolling rather than a page jump.
12. **Report export:** course report → choose **xlsx**, download, open in Excel; compare with the CSV
    download for the same course (same rows, same numbers, Persian headers intact).
13. **Participant import:** paste a phone column with some already-enrolled numbers; confirm new
    participants are created once, existing ones are not duplicated, and each phone still has exactly
    one valid join link.
14. Optional: with a wrong `sha256` on the PlugNmeet webhook, confirm `401`.

## Upgrade / installation notes

- Pull the release image `ghcr.io/masolutionexpert/pluglms:0.2.0-alpha.6`
  (`docker-compose.yml` → `IMAGE_TAG`) or run `bash deploy/install.sh`, which pins the same tag.
- No manual SQL is required. **No migration is included in this release**; the container runs
  `prisma migrate deploy → seed → next start` unchanged.
- Nothing is dropped or renamed; the only behavioural changes are additive (new endpoint, new
  permission, new export format) plus the three fixes described in item 1, item 3 and
  item 8. Anyone still running alpha.5 can roll this back by resetting `IMAGE_TAG`.
- Because the login guard counts failures per IP as well, a NAT/office network that already carries
  10 failed attempts in the last 15 minutes will also see `429` from a *correct* login until the
  window expires. This is intentional; document it for your operators.

## Known limitations (intentional, not defects)

- Attendance still records the **first** join per participant per course; `participant_left` events are
  acknowledged but not converted to leave-time/duration reporting.
- The report export deliberately keeps both formats; the CSV path is byte-for-byte the one shipped in
  alpha.5, and no automatic scheduled export exists.
- `refresh_tokens`, `otp_codes` and expired `exam_attempts` are pruned only by application logic; an
  opportunistic housekeeping job is still outstanding (candidates for the next phase).
- The UTF-8-BOM CSV remains the compatibility default; the Excel-native path is opt-in via
  `format=xlsx`.
