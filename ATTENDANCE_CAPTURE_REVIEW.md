# Phase 4 attendance capture — review against real PlugNmeet join events

## Question
Does issuing a PlugNmeet join token prove the participant actually attended? No — it only proves
our server asked for a join URL. The participant may never open it. Token issuance is a *request*
signal, not a *presence* signal.

## What PlugNmeet actually supports (verified from official source + docs)
- PlugNmeet server ingests **authenticated LiveKit webhooks** (`pkg/controllers/webhook.go`) and
  processes, among others, `participant_joined` and `participant_left`
  (`pkg/models/webhook.go` → `HandleWebhookEvents`).
- Those events are **re-broadcast as outbound webhooks** to configured URLs
  (`pkg/helpers/webhook_notifier.go` → `SendWebhookEvent`), enabled via
  `client.webhook_conf.enable` + `url` in the PlugNmeet `config.yaml` (`webhook_conf`).
- The vendor's own blog documents this exact use case ("Automated Classroom: Attendance Tracking"),
  triggered by `participant_joined` / `participant_left`, reading
  `participant.user_id`, `participant.name`, `room.room_id`.
- **Identity mapping:** the join token minted for a participant is a LiveKit access token with
  `SetIdentity(c.UserId)` / `Subject = userId`. PlugLMS passes `user_id = phone-<digits>` in
  `getJoinToken`, so a real `participant_joined` event carries `participant.user_id = phone-<digits>`
  and `room.room_id = <course.roomId>`. This is addressable back to a phone.

## Outbound webhook authentication (authoritative source, not the blog's code sample)
`webhook/notifier.go`:
- Marshals the event with protojson (`UseProtoNames: true`), lowercases the event name, adds `id` + `created_at`.
- Computes `b64 = base64(sha256(encodedBody))`.
- Mints a JWT with LiveKit's `auth.NewAccessToken(apiKey, apiSecret).SetValidFor(5m).SetSha256(b64)`.
- Sends `Authorization: <jwt>` (and the same value in `Hash-Token`), `Content-Type: application/json`.
`webhook/verify.go` (`VerifyRequest`): parses the JWT with HS256 using the **API secret**, requires
`issuer == apiKey`, and compares `claims.Sha256` to `base64(sha256(body))`.

Note: the vendor blog's Node sample hashes with `digest('hex')`, but the real Go implementation uses
**base64** (`base64.StdEncoding`). We follow the Go source (base64), since that is what the server
actually signs.

Signing uses the **same API key/secret** as the S2S API — no new secret is required.

## Corrected capture point
- **Old (incorrect):** `buildJoinUrl` wrote attendance right after `getJoinToken` succeeded — i.e. on
  token issuance, which is not proof of presence.
- **New (correct):** attendance is captured by `POST /api/plugnmeet/webhook`, which verifies the
  signed `participant_joined` event and records attendance only for a phone that resolves to an
  enrolled user of the matching room's course. `buildJoinUrl` no longer writes attendance.
- Authentication for the webhook is the PlugNmeet JWT signature (not the app's RBAC JWT); this is the
  standard machine-to-machine pattern and is documented in the handler.

## Deployment requirement (must be documented, not silent)
For attendance to be captured, the operator must enable outbound webhooks on the PlugNmeet server:
```yaml
client:
  webhook_conf:
    enable: true
    url: "https://<pluglms-host>/api/plugnmeet/webhook"
```
Without this, no events arrive and attendance stays empty. This is now stated in the README so it is
never a silent gap.

## Schema impact
None. The existing `course_attendance` table and `source` column already accommodate webhook rows
(`source = 'webinar'`). No new migration is required; the change is a capture-point correction, not a
schema change. Pre-existing dev rows recorded at token issuance are unreleased data and are left as-is.
