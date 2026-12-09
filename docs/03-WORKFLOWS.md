# Workflows (mermaid — renders on GitHub / VS Code / mermaid.live)

## 1. Sign-up per account type: details, then ONE verification method, then (delivery / shop) NID and approval
Details and threat model: `10-IDENTITY-THREAT-MODEL.md`. Since Phase 19 an account has exactly one **type**
(`users.account_type`): `user` (student / teacher), `delivery`, `shop`, or `admin` (made by an admin only). Each type has
its own sign-up and sign-in page; the same Gmail and phone may hold one account of each type (unique per
`(account_type, blind index)`), each with its own password, authenticator, backup codes, sessions and lockout.

```mermaid
flowchart LR
  J[/join: three cards/] --> RU[/register: student or teacher/]
  J --> RD[/delivery/register/]
  J --> RS[/shop/register/]
  RU -->|verified| UA[ACTIVE: /app at once, no NID]
  RD -->|verified| DK[PENDING_KYC: /delivery/onboarding]
  RS -->|verified| SK[PENDING_KYC: /shop/onboarding]
  DK -->|NID sent, admin approves NID| DA[ACTIVE, approval pending]
  SK -->|NID sent, admin approves NID| SA[ACTIVE, approval pending]
  DA -->|admin approves the account| DC[/delivery console: accept the rules before the first offer/]
  SA -->|admin approves the account| SC[/shop console/]
```

```mermaid
sequenceDiagram
  actor U as Person
  participant W as Web
  participant A as API
  actor Ad as Admin
  W->>A: GET /auth/methods  -> every method + enabled (VERIFICATION_METHODS, default totp)
  U->>W: email, phone, password + the type's own details (+ CAPTCHA)
  Note over U,W: user: profession, university, department, batch / delivery: vehicle, base district, served districts, address / shop: name, address, district, trade licence (optional)
  W->>A: POST /auth/register {account_type: user | delivery | shop, ...}  ("admin" -> 422)
  A->>A: canonicalise gmail + BD phone, pending_registrations row with account_type (+ delivery / shop details encrypted); reserves nothing, sends nothing
  A-->>W: 202 {registration_token, expires_at, methods}  (same answer for every valid input)
  U->>W: picks one enabled method
  W->>A: POST /auth/register/method {registration_token, method}
  alt totp
    A-->>W: {totp_uri, totp_secret}  (secret kept encrypted on the pending row, same secret on repeat)
    U->>W: scan QR, enter 6-digit code
    W->>A: POST /auth/register/totp/confirm  (5 tries per sign-up)
    A-->>W: access token + 8 backup codes (shown once) + replaced_account_type
  else email_otp (only when switched on)
    A--)U: 6-digit code by email (or "you already have an account" of this type, same response)
    W->>A: POST /auth/register/email-otp/verify   (resend: POST /auth/email-otp/send purpose=signup)
    A-->>W: access token (email_verified_at set, no backup codes)
  end
  Note over A: proven: re-check uniqueness WITHIN the type, INSERT users (UNIQUE per type). user -> ACTIVE; delivery / shop -> PENDING_KYC (deadline now+7d) + delivery_profiles / shops row (approval pending)
  opt delivery / shop only (a user account calling /kyc gets 403 kyc_not_required)
    U->>W: NID number, name, DOB, front/back (+selfie) on the onboarding screen
    W->>A: POST /kyc  (magic-byte image check, private storage; one live NID per (type, NID))
    Ad->>A: GET /admin/kyc/{id}  (decrypt NID, audited; the queue lists delivery and shop accounts only)
    alt approve
      Ad->>A: POST approve --> ACTIVE
      Ad->>A: POST /admin/applications/{account}/approve --> approval_status approved (needs the NID first)
    else reject / deadline missed
      Ad->>A: POST reject --> CLOSED  (admin may reopen)
    end
  end
```

One signed-in account per browser: a sign-in or sign-up of another account in the same browser ends the session the
browser's refresh cookie belonged to (`replaced_by_sign_in`), and the answer's `replaced_account_type` lets the app say
which account was signed out.

## 2. Account state machine
```mermaid
stateDiagram-v2
  [*] --> pending_registration: register (not a users row)
  pending_registration --> [*]: 48 h without a proof (deleted)
  pending_registration --> ACTIVE: user account, one method proven (TOTP or Gmail OTP)
  pending_registration --> PENDING_KYC: delivery / shop account, one method proven
  PENDING_KYC --> ACTIVE: admin approves NID
  PENDING_KYC --> CLOSED: rejected, or deadline passed with no NID submitted (delivery / shop only)
  CLOSED --> PENDING_KYC: admin reopen of a delivery / shop account (new deadline)
  CLOSED --> ACTIVE: admin reopen of a user account (no NID)
  ACTIVE --> DEACTIVATED: owner (user account), password + code; refused while orders, contracts, open posts or money remain
  DEACTIVATED --> ACTIVE: the next successful sign-in
  ACTIVE --> SUSPENDED: admin
  ACTIVE --> BLOCKED: admin
  SUSPENDED --> ACTIVE: admin unblock
  BLOCKED --> ACTIVE: admin unblock
  ACTIVE --> PENDING_VERIFY: admin resets the account's methods
  PENDING_KYC --> PENDING_VERIFY: admin resets the account's methods (NID approved)
  PENDING_VERIFY --> ACTIVE: method set up at next login (user account, or NID already approved)
  PENDING_VERIFY --> PENDING_KYC: same, delivery / shop with no approved NID yet (new deadline)
  PENDING_KYC --> CLOSED: email claim approved (email_claimed)
  ACTIVE --> CLOSED: email claim approved (email_claimed)
```
Delivery and shop accounts carry a second, admin-owned state on `delivery_profiles.approval_status` /
`shops.approval_status`: `pending` -> `approved` (needs the account ACTIVE, i.e. the NID approved) -> `suspended` or
`rejected` (and back to `approved`). Until approved, the console routes answer `403 application_pending` /
`application_rejected` / `application_suspended` and the web app shows the onboarding screen.

**Courier availability (Phase 23-2).** A courier is *on duty* when switched to available and, if working hours are set,
inside them. Off duty: no open requests, no new offers (`400 courier_unavailable`) and no new-request notices; a running
job is not affected. The scheduler job `courier_auto_off` switches off a courier with no deliberate action for
`COURIER_IDLE_OFF_HOURS` (4) and no running job.

**Proof of handoff (Phase 23-2).** `OUT_FOR_DELIVERY -> DELIVERED` needs either the buyer's 4-digit code
(`GET /orders/{id}/handoff-code`, buyer only, while the delivery runs; derived from the order id with the server key,
nothing stored) or a reason for going without. The timeline records which. Five wrong codes lock code entry for the
order; the reason stays possible. The code releases no money: buyer confirmation or the dispute window still does.

`PENDING_VERIFY` (formerly `PENDING_2FA`, renamed by migration 0011) means "no verification method yet": every signed-in route answers `403 verification_required`,
and the password at login only leads to setting a method up. It is entered only by an admin method reset; a blocked, suspended or closed
account keeps its status through a reset. An email claim closes the squatting account with `blocked_reason = email_claimed`;
a later NID approval does not reopen it, and an admin "reopen" leaves it on a placeholder email (phone login only).

### Unfinished accounts (resume instead of refuse)
Leaving a sign-up half-way blocks nothing: a pending registration reserves nothing, so the same details simply start a new
one (new registration token, new authenticator key). The first one proven makes the account; the older token can then
create or change nothing (`identifier_in_use`).

A `users` row that nobody ever verified can still exist (the sign-up before migration 0011 created the row first, status
`pending_2fa`, now `pending_verify`). When a new sign-up is proven and its email or phone is on such a row, the row is
**finished with the new details** (`services/registration.py::_unfinished_account`, audited `auth.register_resumed`)
instead of answering `identifier_in_use`:

| Condition | Rule |
|---|---|
| exactly one account of the sign-up's type holds the email or the phone | required; two different accounts are never merged |
| it never got anywhere | `pending_verify`; no `verified_via`, confirmed authenticator, method row, NID submission, session, sign-in, username, blocked reason or temporary password |
| it is the same account type | always: an unfinished account of another type is never touched (its row stays, the new sign-up makes a separate account) |
| same email **and** phone | resumed at once |
| only one of the two | only when the account is older than 1 hour |
| its mailbox or phone was proven before (pre-0011) | only a Gmail-code sign-up proving that same address; an authenticator proves neither identifier |

The password, profile and verification method are replaced; old authenticator setup tokens stop working. `/auth/register`
answers the same either way. Active, NID-stage, reset, closed, blocked and admin accounts are never touched.

## 3. Login, sessions, forgot password
```mermaid
flowchart TD
  L[POST /auth/login identifier + password + account_type, from that type's own sign-in page] -->|ok| M[mfa_token 5 min + enrolled AND enabled methods, last used first]
  L -->|methods enrolled, none enabled| NM[403 no_method_available: contact support, never a new TOTP setup]
  L -->|no method enrolled yet| SU[setup payload: TOTP setup, or method_setup when TOTP is off]
  M -->|email_otp| EO[POST /auth/email-otp/send purpose=login + mfa_token: code to the STORED address]
  M --> T[POST /auth/login/verify method totp / email_otp / backup_code + code] --> S[user_session + access JWT 15 min with sid + httpOnly refresh cookie]
  EO --> T
  T -->|locked| TL[invalid_code before any check: the code is not consumed]
  T -->|wrong code of ANY method| X
  S -->|unknown ch_device cookie| N[email: new sign-in]
  L -->|5 wrong| X[one shared counter: locked 15 min, answers like a wrong password]
  L -->|3 failures per IP or identifier| C[CAPTCHA required]
  FS[POST /auth/email-otp/send purpose=password_reset + identifier: same answer for every identifier] -.->|only an account with email_otp enrolled gets mail| F
  F[POST /auth/password/reset identifier + method + code + new password] --> R[all sessions revoked + email]
  F -->|unknown / not enrolled / locked / wrong / expired / used up| G[one generic invalid_code]
  D[DELETE /me/sessions/id or revoke-all] --> K[session revoked: its access JWT fails on the next request]
```

`/auth/login/totp` is kept as an alias of `/auth/login/verify` (6 digits = totp, anything else = backup_code).
Every sign-in, reset and recovery names its `account_type` (default `user`); an account of another type with the same
identifier answers exactly like no account. Captcha counters and reset-code subjects carry the type, so one account's
failures never slow down or lock the same person's account of another type.
Reset email codes are keyed on the blind index of the identifier as typed (canonicalised), so cooldowns and limits never
link a phone number to an email address; send and verify must use the same identifier. Sign-up, reset and email-claim
codes (anyone can ask for them without signing in) are capped at `EMAIL_OTP_PER_ADDRESS_PER_DAY` (20) mails per
address a day; over it the answer is unchanged and nothing happens (no mail, no new code, the last code stays valid).
Login codes are exempt, so strangers cannot use up the owner's budget.

## 3b. Security settings (signed in)
```mermaid
flowchart TD
  O[GET /me/verification: methods on / enrolled, email_verified, backup codes left] --> A{add}
  A -->|Gmail OTP| AS[POST /me/verification/email-otp/send purpose=enrol] --> AE[POST .../email-otp/enrol code: enrolled + email_verified_at + mail]
  A -->|authenticator, none yet| TS[POST /me/verification/totp/start proof_method + code: step-up] --> TC[POST .../totp/confirm setup_token + code from new app: enrolled, backup codes if none left]
  O --> R["POST /me/verification/{method}/remove proof_method + code"]
  R -->|proof = same method or backup code| RX[proof_must_be_other_method, nothing checked]
  R -->|no other usable method| RL[last_method]
  R -->|other method proves it| RD[disabled_at set, TOTP secret + backup codes wiped, other sessions revoked, mail]
  O --> BR[POST /me/backup-codes/regenerate proof_method + code: authenticator users only]
  SU[step-up: wallet payout account verify_method totp or email_otp, email code via send purpose=sensitive_action] -->|wrong| SX[audited, one strike on the shared lockout]
  MS[login of an account with no method while TOTP is off: next=method_setup] --> MSS[POST /auth/method-setup/email-otp/send setup_token] --> MSC[POST /auth/method-setup/email-otp/confirm: first method, email verified, session]
```
Every code check here runs `lock_user -> is_locked (refuse without checking) -> verify -> register_failure`. Codes are
bound to their purpose: an `enrol` code is not a step-up code and the other way round. Admin step-up stays
authenticator-only.

## 3a. Lost authenticator (no SMS)
A user who still has a backup code or another enrolled method does not need this: log in and use `/me/totp/reenrol`, or
add / remove methods in the security settings. Recovery is for someone with **no usable proof left**.
```mermaid
flowchart TD
  B{backup code or other method left?} -->|yes| BC[log in with it -> /me/totp/reenrol password + code -> confirm new app]
  B -->|no| RS[POST /auth/recovery/start identifier + account_type + CAPTCHA: always 202, same shape]
  RS -->|account of that type exists, not blocked, approved NID if delivery / shop, under 3 failures in 7 days, none open| MODE{Gmail OTP enabled?}
  RS -->|anything else| DEC[same 202, with email off a decoy token that is never stored]
  MODE -->|yes: email mode| EM[link mailed to the STORED address]
  MODE -->|no: key mode| KEY[recovery_token in the response, shown once]
  EM --> V
  KEY --> V
  V[POST /auth/recovery/verify token + NID for delivery / shop + password, ONE try]
  V -->|any factor wrong| FL[failed, one generic recovery_failed]
  V -->|all pass| PA[pending_admin: owner mailed a token-free warning in key mode]
  PA -->|admin reject| RJ[rejected + mail]
  PA -->|admin approve, not own| AP[approved: usable after 24 h, in-app notice, email mode mails complete + cancel links, key mode mails a warning with no token]
  AP -->|owner cancels: mail link, or in-app button| CX[cancelled, sessions revoked]
  AP -->|after 24 h: token + password| RE[new secret pending -> code from new app: POST /auth/totp/reenrol/confirm]
  RE --> DONE[completed: new app registered as the totp method, account active again, new backup codes, all old sessions revoked, mail]
```
Factors: NID matches the account's approved NID (delivery and shop accounts only: a student / teacher account has no
NID, so its password and the admin's review carry the decision), password, account open, plus the mailed link only in
email mode. There is no SMS factor. Admin accounts cannot start a recovery: another admin resets their methods. In key mode the response token proves no inbox, which is why the owner's inbox gets the warning mails at
submit and at approval, and why the cool-off and the cancel button matter. A request started in one mode completes in that
mode (flipping `VERIFICATION_METHODS` mid-request does not add the email factor). The in-app cancel keeps the session
that cancelled and revokes the others; the mailed cancel link revokes every device.

## 3c. Email claim (only while Gmail OTP is on)
A TOTP sign-up proves neither the Gmail address nor the phone. The real owner of an address can reclaim it.
```mermaid
sequenceDiagram
  actor O as Real owner
  participant A as API
  actor Ad as Admin
  actor Q as Squatter account
  O->>A: POST /auth/email-claim/start {email} + CAPTCHA
  A-->>O: 202 (same body for every address)
  A--)O: 6-digit code, only if an account holds the address and has NOT verified it
  O->>A: POST /auth/email-claim/verify {email, code}
  A-->>O: {status: pending_admin}  (every failure is invalid_code, one open claim per address)
  A->>Ad: notification email_claim_pending
  A->>Q: in-app notification email_claim_filed (never mailed): verify the address in Security settings to keep it
  Ad->>A: GET /admin/email-claims
  alt approve
    Ad->>A: POST /admin/email-claims/{id}/approve {totp_code}
    Note over A,Q: needs the admin's fresh authenticator code, and refused once the holder verified the address
    Note over A,Q: refused while the account has open orders, contracts, postings or ledger balances<br/>otherwise: email released (placeholder left), account CLOSED (email_claimed) unless BLOCKED or SUSPENDED (those keep their status), sessions revoked, phone NOT released
    A--)O: mail: you can now sign up with this address
    O->>A: sign-up with that address: must prove it by Gmail code (the authenticator path answers email_verification_required)
  else reject
    Ad->>A: POST /admin/email-claims/{id}/reject {reason}
    A--)O: mail without the reason
  end
```
Claimant mails are in Bangla (no stored language). Nothing exists for phones: a number registered by someone else stays
with that account until an admin acts (`09-ROADMAP-AND-OPEN-DECISIONS.md`, open decisions).

## 3d. Admin resets a user's methods
`POST /admin/users/{id}/verification/reset {reason, totp_code}`: needs the admin's own fresh authenticator code, an
approved NID on a delivery / shop target (a student / teacher account has none: the admin checks it another way), and
never targets oneself or another admin. All methods and backup codes are cleared, sessions
are revoked, open recovery requests are cancelled, the account becomes `PENDING_VERIFY` (unless blocked, suspended or
closed) and the user sets a method up at the next login (always a NEW authenticator secret: a confirmed one is never shown
on the password alone). `GET /admin/users/{id}/verification` shows `verified_via`, the methods and their dates, never a secret.

## 4. Order lifecycle — delivery path
```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> AWAITING_COURIER_SELECTION: seller accepts
  AWAITING_COURIER_SELECTION --> AWAITING_FEE_PAYMENT: buyer picks a courier offer (commission % fixed now)
  AWAITING_FEE_PAYMENT --> CANCELLED: buyer / admin / system after 24h unpaid (stock returned, offer expired)
  AWAITING_FEE_PAYMENT --> FEE_VERIFYING: manual - buyer submits TrxID / api - buyer opens bKash checkout (fee, + item price if escrow)
  FEE_VERIFYING --> AWAITING_FEE_PAYMENT: admin rejects TrxID / system - checkout cancelled, failed or expired (nothing posted, not charged)
  FEE_VERIFYING --> COURIER_ASSIGNED: admin verifies TrxID / system - bKash API confirms -> ledger PAYMENT
  COURIER_ASSIGNED --> PICKED_UP
  COURIER_ASSIGNED --> CANCELLED: admin -> refund request opened (full, courier unpaid)
  PICKED_UP --> OUT_FOR_DELIVERY
  OUT_FOR_DELIVERY --> DELIVERED: courier confirms (money still held)
  DELIVERED --> COMPLETED: buyer confirms or 72h auto -> ledger RELEASE
  DELIVERED --> DISPUTED: buyer
  DISPUTED --> COMPLETED: admin rejects dispute, with a reason -> ledger RELEASE
  DISPUTED --> REFUNDED: admin approves refund -> ledger REFUND_APPROVED
  PLACED --> CANCELLED
  PLACED --> REJECTED
```
Every money arrow posts its ledger transaction in the **same DB transaction** as the status change (`order_service.apply_transition`, `services/payments.py`, `services/refunds.py`). REFUNDED does not restock: the buyer has the item.
## 5. Order lifecycle — pickup path
```mermaid
stateDiagram-v2
  [*] --> PLACED --> SELLER_ACCEPTED --> READY_FOR_PICKUP: seller messages "ready"
  READY_FOR_PICKUP --> COMPLETED: handover confirmed
```

**A shop's pickup (Phase 23-3).** When a shop hands over (`POST /orders/{id}/handover`) it sends the buyer's
4-digit code (`GET /orders/{id}/handoff-code`, buyer only, while the order is ready) or `no_code_reason`; which of the
two is written on the timeline. Five wrong codes lock code entry. The buyer's own confirmation and a student seller
need neither. Pickup holds no money, so the code is evidence, not a gate.

**A shop the admin rejected or suspended** (`services/visibility.py`): its items are not shown, searched or ordered, and
it can accept nothing new; orders it had already accepted can still be finished (`GET /shop/queue` stays readable).

## 6. Courier bidding + money flow (decisions in `09-ROADMAP-AND-OPEN-DECISIONS.md` items 1–5b)
```mermaid
sequenceDiagram
  actor B as Buyer
  actor C as Courier(s)
  actor S as Seller
  actor Ad as Admin
  participant A as API + ledger
  Note over C,A: a delivery account: NID approved + account approved by an admin (otherwise 403 kyc_required / application_pending)
  C->>A: acknowledge latest delivery rules (required)
  C->>A: POST offer {fee, eta} (only orders in my service areas)
  A-->>B: offers list (first name, rating, deliveries)
  B->>A: select offer (row lock: one winner)
  B->>Ad: sends fee (+ item price if ESCROW) by bKash/Nagad to the platform number
  B->>A: submit method + TrxID [Idempotency-Key] (TrxID unique platform-wide)
  Ad->>A: verify [Idempotency-Key] --> COURIER_ASSIGNED + Dr escrow / Cr buyer_funds
  C->>A: picked-up / out-for-delivery / delivered (money still held)
  B->>A: confirm received (or 72 h, no dispute) --> COMPLETED
  A->>A: RELEASE: Dr buyer_funds / Cr courier_payable (fee - commission), Cr platform_revenue, Cr seller_payable (escrow items)
  Note over C,S: weekly: balance >= payout_minimum and a saved wallet (changed only with TOTP)
  Ad->>C: sends balance to the courier's saved wallet
  Ad->>A: POST /admin/payouts {payee, amount, TrxID} [Idempotency-Key] --> Dr courier_payable / Cr escrow
  Ad->>S: same for sellers (escrow orders)
  opt the money never arrived (wrong number, refused by the provider)
    Ad->>A: POST /admin/payouts/{id}/fail {reason, authenticator code} [Idempotency-Key] --> FAILED + Dr escrow / Cr courier_payable
    A->>C: "payout of X did not reach you" (amount only, never the admin's reason); the balance is paid again with a new TrxID
  end
```
The manual steps above apply while `PAYMENT_MODE_<METHOD>=manual`. Bulk sending: `GET /admin/payouts/due.csv` (local 11-digit numbers, formula-safe cells); the admin still records each TrxID. Neither provider gives us a payout-to-personal-wallet API (bKash's "B2B Payout" is merchant-to-merchant).

Until the buyer selects them, couriers see items, value and the two areas only. An admin who is the buyer, seller or courier of an order acts in that role alone and cannot verify, reject, refund or resolve it.

## 6b. Paying through the bKash API (`PAYMENT_MODE_BKASH=api`, `services/gateway_payments.py`)
```mermaid
sequenceDiagram
  actor B as Buyer (browser)
  participant F as Frontend
  participant A as API + ledger
  participant K as bKash
  B->>A: POST /orders/{id}/gateway-payment {method} [Idempotency-Key]
  A->>K: Create Payment (amount, BDT, invoice = our payment id)
  A-->>B: redirect_url (Payment INITIATED, order FEE_VERIFYING: amount locked)
  B->>K: wallet number, OTP, PIN
  K-->>F: /app/orders/{id}/pay/bkash?paymentID&status (NOT trusted)
  F->>A: POST /payments/bkash/return (payer only)
  A->>K: Execute (status=success) or Query (failure/cancel)
  A->>A: _confirm: ref + invoice + BDT + amount + fresh TrxID + amount due all match --> VERIFIED, COURIER_ASSIGNED (SYSTEM), ledger PAYMENT
  K-)A: IPN via AWS SNS (signed) --> verify signature/topic/age, dedupe MessageId --> Query --> _confirm
  Note over A,K: safety net: poll (cron / admin button) - Query every open checkout older than 60 s<br/>authorized but not executed --> Execute; past GATEWAY_PAYMENT_MINUTES --> FAILED (Query first)
```
- A payment becomes FAILED only after a **successful Query** says it is not Completed, and a FAILED payment is never executed: a buyer is never charged for a checkout we gave up.
- Any disagreement between bKash's answer and our record leaves the payment INITIATED with `gateway_status = "mismatch"`, audited, for an admin; the poll skips it.
- Refund of an API payment: `POST /admin/refunds/{id}/pay-gateway` → bKash Refund V2 (after checking Refund Status, so a refund whose response was lost is recorded, not sent twice).

### Ledger (double entry, append-only)
| Account | Normal side | Meaning |
|---|---|---|
| `platform_escrow` | debit (asset) | money physically in the platform's bKash/Nagad wallets |
| `buyer_funds:<buyer>` | credit | paid in, held for an order, not released yet |
| `courier_payable:<courier>` / `seller_payable:<seller>` | credit | earned, waiting for the weekly payout (seller may go negative = owes the platform) |
| `refunds:<buyer>` | credit | refund approved, not sent back yet |
| `platform_revenue` | credit | commission on delivery fees |
| `platform_expense` | debit | refund cost the platform chose to bear |

`ledger_entries` rows are never updated or deleted (ORM guard + PostgreSQL trigger). Each business event has a unique `event_key` (`payment:<id>`, `settle:<order>`, `payout:<id>`, `payout-reversed:<id>`, `refund_paid:<id>`), so it can be posted only once whatever the race; an order's held money is settled exactly once (release **or** refund).

**Reconciliation** (`/admin/reconciliation`, CSV export): `platform_escrow == verified payments − payouts − refunds sent`; every transaction balances; every verified payment / paid payout / approved refund has its transaction, and every failed (reversed) payout its reversal; no negative balance except `seller_payable`; no finished order still holds money; a cancelled order holding money has a pending refund. Each issue carries `target {type, id}` (order, payout, refund; a missing payment points to its order) and the screen links to it. The test suite checks this after **every** test.

**Money endpoints need `Idempotency-Key`**: `POST /orders/{id}/fee-payment`, `/admin/payments/{id}/verify|reject`, `/admin/payouts`, `/admin/orders/{id}/refunds`, `/admin/refunds/{id}/approve|reject|pay`, `/admin/orders/{id}/resolve-dispute` (needs a `reason`, shown on the order's timeline), `/admin/payouts/{id}/fail`. Same key + same body replays the first response; same key + other body is `409 idempotency_key_reused`.

Escrow is offered for delivery orders only; pickup orders are cash (COD / cash at pickup).

## 7. Jobs (hire flow vs take flow)
```mermaid
flowchart LR
  P[Poster: job / task / private / project] --> V{visibility}
  V -->|PUBLIC| all[any member; guests see a teaser]
  V -->|UNIVERSITY| uni[same university]
  V -->|PRIVATE| inv[invited by username or email]
  all & uni & inv --> Q[Taker sends proposal: cover letter, bid, days - may edit, withdraw, send again]
  Q --> D{Poster answers}
  D -->|shortlist, or take it off again| Q
  D -->|decline| X[proposal rejected, applicant told, cannot apply again]
  D -->|hire| H[Poster hires] --> C[Contract + chat, one per hired person]
  H --> F{team_size filled, or poster stops hiring?}
  F -->|yes| IP[post IN_PROGRESS, other proposals rejected]
  IP -->|last contract ends| E[post COMPLETED if any contract completed, else CANCELLED]
```
Only the poster answers, only while the post is hiring, and only a proposal that is still submitted or shortlisted. Shortlisting notifies nobody. The applicant follows every proposal under "Proposals I sent".

Invitations: by **username** (an unknown name is reported) or by **email** (the answer never says whether the address has an account; whoever owns it, now or later, matches). An invitation grants visibility on PRIVATE posts only; on others it just notifies. The poster can invite more people ("invite to apply") while the post is open.

## 7a. Contract milestones (`services/contract_state.py`)
```mermaid
stateDiagram-v2
  [*] --> PROPOSED: either side
  PROPOSED --> PENDING: the OTHER side agrees
  PROPOSED --> CANCELLED: either side
  PENDING --> SUBMITTED: freelancer (note and/or files)
  PENDING --> CANCELLED: freelancer gives up
  SUBMITTED --> REVISION_REQUESTED: client (with a note)
  REVISION_REQUESTED --> SUBMITTED: freelancer
  REVISION_REQUESTED --> CANCELLED: freelancer gives up
  SUBMITTED --> APPROVED: client
  APPROVED --> PAID: client records a payment made outside the platform
  PAID --> APPROVED: freelancer - not received (before confirming)
  PAID --> [*]: freelancer confirms
```
Milestones move only while the contract is ACTIVE, except `APPROVED ⇄ PAID` and the confirmation, which also work after the contract ended.

## 7b. Contract
```mermaid
stateDiagram-v2
  [*] --> ACTIVE: hire
  ACTIVE --> COMPLETED: client closes (every milestone paid and confirmed, at least one)
  ACTIVE --> CANCELLED: either side, only if no work was ever submitted
  ACTIVE --> DISPUTED: either side, with a reason
  DISPUTED --> ACTIVE: whoever opened it withdraws, or admin resumes
  DISPUTED --> COMPLETED: admin
  DISPUTED --> CANCELLED: admin
  COMPLETED --> [*]: both may review each other once
```
Every change writes a `contract_events` row, a final system message in the contract chat and an in-app notification, in one transaction. Ending a contract cancels unfinished milestones; approved ones stay payable. An admin sees a contract only if it was disputed, every view is audited, and cannot decide a dispute they are part of. Milestone money never passes through the platform, so nothing is posted to the ledger (roadmap, decision 19).

## 7c. Timed jobs (`python -m app.scripts.scheduler`, service `scheduler`)
| Job | Every | What it does |
|---|---|---|
| `sweep_expired_kyc` | 10 min | close accounts whose NID deadline passed with nothing submitted |
| `auto_complete_delivered` | 10 min | DELIVERED for 72 h with no dispute → COMPLETED, money released |
| `expire_unpaid_orders` | 10 min | AWAITING_FEE_PAYMENT for 24 h → CANCELLED, stock returned |
| `expire_unverified_registrations` | 1 h | delete unfinished sign-ups, expire stale recovery requests |
| `poll_gateway_payments` | 2 min | settle open provider checkouts |
| `notification_digest` | 1 min | queue digests of unread messages (the `notifier` service sends them) |
| `purge_old_records` | daily | old deliveries, idempotency keys (30 d), webhook events (90 d) |
| `database_backup` | daily 21:00 UTC | `pg_dump` to the `backups` volume, kept 14 days |

Each job also runs once at start-up, logs `job=<name> status=ok|failed|skipped` with counts, and is safe to repeat.

## 8. Dispute / report
```mermaid
flowchart LR
  B[Buyer: dispute within 72h] --> D[DISPUTED] --> Ad[Admin reads chat + events] --> R{outcome} -->|reject dispute, with a reason the buyer and seller see on the timeline| COMPLETED[COMPLETED: money released]
  R -->|propose refund: item part + who bears the fee| P[refund pending_approval] -->|admin approves| REFUNDED[REFUNDED: held money settled] -->|admin sends + TrxID| PAID[refund paid]
  P -->|admin rejects| D
  X0[CANCELLED after payment] -->|automatic: full refund, courier unpaid| P
```
Refund split (`money_rules.settle`), for held fee F, escrowed item price I, item refund R ≤ I, commission c on F:

| Fee borne by | Buyer gets | Courier gets | Seller gets | Platform |
|---|---|---|---|---|
| buyer | R | F − c | I − R | + c |
| courier (always before pickup) | R + F | 0 | I − R | 0 |
| seller | R + F | F − c | I − R − F (may be negative) | + c |
| platform | R + F | F − c | I − R | + c − F (expense) |

COD orders: I = 0, so only the fee can be refunded; item cash is settled between the people involved.

Reports:
```mermaid
flowchart LR
  Rep[Anyone: report listing/user/message] --> Q[admin queue] --> X[resolve / dismiss + audit]
```

## 9. Chat (`services/chat.py`, `routers/chat.py`, `routers/realtime.py`)
```mermaid
sequenceDiagram
  actor A as Alice (worker 1)
  participant W1 as API worker 1
  participant DB as PostgreSQL
  participant R as Redis
  participant W2 as API worker 2
  actor B as Bob (worker 2)
  B->>W2: POST /ws/ticket
  W2-->>B: {ticket} (single use, 30 s, kept hashed in Redis)
  B->>W2: WebSocket /ws, first frame {auth, ticket}
  W2-->>B: ready {online}
  A->>W1: POST /conversations/{id}/messages {body, client_msg_id, reply_to_id?}
  W1->>DB: next seq (UPDATE ... RETURNING), encrypt body (AES-256-GCM), store (+ one unread notification)
  W1->>R: publish (only after the commit)
  W1-->>A: 201 (a retry with the same client_msg_id returns the same message)
  R-->>W2: event
  W2-->>B: message
  B->>W2: delivered {conversation_id, seq} (membership checked)
  W2->>R: message.delivered {conversation_id, seq, at}
  R-->>W1: message.delivered
  W1-->>A: message.delivered (refetch ticks)
```
| Chat | Created by | Members | Request? |
|---|---|---|---|
| direct | any account (not to an admin; a courier only with someone it shares a running order with) | the two people | **yes between strangers**; no once they share any accepted chat, nor when an admin starts it |
| listing, posting | a user | the two people; must include the seller / poster | no (the seller / poster invited contact) |
| order | the server when the order is placed | buyer and seller; the courier from `courier_assigned` on, **seeing nothing older** | no |
| contract | the server when a proposal is accepted | client and freelancer | no |
| support | the account, `POST /support/conversation` (one per account) | the account only; **admins answer as "CampusHaat Admin"** and are never members | no |

**Message requests** (`conversations.request_state`):
```mermaid
stateDiagram-v2
  [*] --> none: known people / listing / order / contract / support / admin
  [*] --> pending: direct chat between strangers
  pending --> accepted: recipient accepts, or answers
  pending --> declined: recipient declines, or blocks
  declined --> pending: requester writes again after 30 days
  note right of pending: requester may send 3 messages, no links, no photos\nno typing, presence or read receipts\nrecipient sees it under "Requests"
  note right of declined: the requester still sees "pending"
```

- **Ordering:** every message takes the next `seq` of its conversation; history pages with `before_seq` (or `before=<message id>`), a reconnecting app catches up with `after_seq`. Unread counts compare `seq` with the member's `last_read_seq`.
- **Sending order:** the client sends one message at a time per browser, oldest first (`lib/chatSend.ts`); a message that failed for a reason that may pass (network, 5xx, 429) holds back the later ones of the same chat until it goes, so the server's `seq` follows the order they were written. Waiting messages live in memory only (never on disk) and are retried with the same `client_msg_id`.
- **Ticks:** `last_delivered_seq` / `last_read_seq` per member. Sending (clock, the outbox) → sent ✓ (the 201) → delivered ✓✓ (every other member's `last_delivered_seq` ≥ seq) → seen ✓✓ in the accent colour (every other member's `last_read_seq` ≥ seq, shown only if nobody involved hid read receipts) → failed ⚠ (Retry / Delete). Points only move forward; `POST /conversations/{id}/read {seq}` is the mark-range-read (everything up to seq, default all) and also counts as delivered. Each forward move writes a `chat_receipt_marks` row and sends `message.delivered` / `message.read` `{conversation_id, seq, at}` (never text) to the other members; `message.read` only to members who share read receipts, and only from a reader who does. Tapping the ticks of my message calls `GET /conversations/{id}/messages/{mid}/receipt` (sender only): "Delivered 14:31 · Seen 14:32".
- **Privacy switches** (`/me/chat-settings`, each reciprocal: off = you neither send nor see): read receipts, online, typing (`typing_audience` is empty if the typist has it off and skips members who have it off), last seen (`users.last_seen_at`, stamped when the last live connection closes; shown in the chat header only when both sides allow it and the person is offline).
- **Replies** quote a message of the same chat that the writer can see (the courier cannot quote what was written before it joined).
- **Edit / delete:** own messages; edit within 15 minutes (the old text is kept for reports); delete shows "message removed" at once and is purged after 30 days unless reported.
- **Mute:** no notifications for that chat until the time chosen; unread still counts.
- Order events post a **system message** (a code the UI translates). System messages cannot be edited or deleted (ORM guard + PostgreSQL trigger).
- **Block:** the pair cannot start or continue a chat and sees no presence or typing; blocking someone who sent a request declines it. In an order or contract chat they can still write **while it is running**, so a block cannot strand a delivery. A chat with a blocked, suspended or closed account is read-only.
- **Report:** a member reports a person, or ticks up to 20 messages of one chat; an admin types a reason and sees only those messages (with the text before any edit), each decrypt audited. `support` chats are the admin team's inbox (`/admin/support`).

### Report to admin (Phase 19-3, `services/support_reports.py`)
The footer's **Report to admin** writes into the sender's one `support` chat (so it is sealed like every message) and adds a ticket row for the admins' queue.
```mermaid
sequenceDiagram
  participant U as member (user / delivery / shop)
  participant A as API
  participant C as support chat (encrypted)
  participant Q as support_reports (no text)
  participant D as admin Inbox -> Reports
  U->>A: POST /support/reports {category, text, screenshot_url?, client_msg_id}
  A->>A: clean text, https-only link, 10..1500 chars, 5 per hour per account, same text once a day
  A->>C: message "Report · Payment ..." (chat rules apply too)
  A->>Q: ticket: category, status open, no assignee
  A-->>D: live "support" event (no text)
  D->>A: PATCH /admin/support/reports/{id}  (assign / resolve / reopen)
  D->>C: admin reply, text or photo (audited) -> sender gets the "new message" notification, the answer is from "CampusHaat Admin"
  D->>A: POST /admin/support/{conv}/notes {body}  (internal note, sealed with the chat's key, never shown to the sender)
  D->>A: POST /admin/support/reports/resolve {ids: 1..100}  -> {resolved, already, missing}, one notice per resolved report
```
```mermaid
stateDiagram-v2
  [*] --> open: report sent
  open --> in_progress: an admin assigns it, or sends the first reply (replier takes it if nobody has)
  open --> resolved: admin
  in_progress --> resolved: admin
  resolved --> open: admin reopens
  note right of resolved: a later reply does not reopen it;
the Chats tab's "waiting" flag still shows it
```
Guests get a log-in prompt (nothing anonymous). Admins have no Report button (they have no support chat). The queue list shows category, account, status, assignee and age, never text; it filters by status, assignee, category and the account's name (`q`, never message text), and any active admin can be picked as assignee (`GET /admin/admins`: ids and names only). Phase 23-4 adds internal notes (only admins read them; reading and adding are audited without the text), photo replies (same re-encoding, sealing and per-hour limit as a member's photo) and resolving up to 100 reports at once (already resolved and unknown ids are listed, not errors); reading a report means opening its chat, which is audited (`admin.support_view`). A new report always opens a new ticket in the same chat.

## 10. Notifications (`services/notifications.py`)
```mermaid
flowchart LR
  E[event in a service] -->|same transaction| N[(notifications)]
  E --> O[(notification_deliveries<br/>email + push rows)]
  M[unread chat messages] -->|digest after a delay| O
  O --> W{worker: preference on?<br/>account usable? under daily cap?}
  W -->|email| S[SMTP]
  W -->|push, live sessions only| P[browser push service]
  W -->|error| O2[retry 1, 5, 30, 120 min then failed]
```
| Preference | In-app type | Sent to |
|---|---|---|
| New delivery offer | `delivery_offer` (one unread per order) | buyer |
| Offer chosen | `offer_selected` | courier |
| Payment verified | `fee_verified` | order participants except whoever did it |
| Delivered | `order_delivered` | order participants except whoever did it |
| Unread messages | digest only: push after 2 min (≤ 1 per 15 min), email after 30 min (≤ 1 per 6 h) | recipient |
| NID result | `kyc_approved`, `kyc_rejected` (also to the closed account) | applicant |
| New delivery requests (push only, no email) | `courier_request` (one unread per order) | approved couriers on duty whose service areas cover the drop |
| Payment verified (courier's wording) | `pickup_ready` | assigned courier |

Courier notices without a preference (in-app only): `rules_updated` (every approved courier), `order_disputed` (assigned
courier), `courier_auto_off`. A courier's notices lead to the delivery console: `order` → `/delivery/jobs/{id}`,
`wallet` → `/delivery/earnings`; plus the kinds `delivery_requests`, `delivery_rules`, `delivery_availability`.

**Where a notification leads (Phase 23-0).** Each row stores `target_kind` + `target_id` (migration 0015 backfilled old
rows from type + payload), never a URL. `services/notification_targets.py` is the registry: kind → route template and
access check (`order` → `/app/orders/{id}` for its buyer, seller, courier or an admin; `contract`, `posting`,
`conversation`, `wallet`, `kyc`, `console`, `security`, `add_email_method`, `admin_recovery`, `admin_email_claims`, `home`).
```mermaid
sequenceDiagram
  actor U as Reader
  participant W as Web
  participant A as API
  U->>W: click a notification
  W->>W: mark read in the cache (optimistic)
  W->>A: POST /notifications/{id}/open
  A->>A: mark read; registry check (exists? still allowed?)
  alt allowed
    A-->>W: 200 {route}
    W->>U: go to route, item highlighted
  else gone / access lost
    A-->>W: 200 {route: null} (read mark kept)
    W->>U: "no longer available" page
  end
```
List: `GET /notifications?unread&limit&before=<created_at|id>` (newest first, keyset pages); `GET /notifications/unread-count`;
`PATCH /notifications/{id}/read`; `POST /notifications/read-all`; `DELETE /notifications/{id}`; `DELETE /notifications` (clear).
Each change sends `{type: notification}` to the reader's other tabs and devices. Deleting a notification never cancels an
email or push already queued for it.

## 11. Search (`services/search.py`)
Listing and posting text is stored a second time, normalised (`services/search_text.py`: case and accents; Bangla spelling variants, joiners, digits). A query is normalised the same way; every word must match as a substring or, on PostgreSQL, by trigram word similarity (typos), or the query matches the description by full text. Filters: university, district (with everything below it), category (with children), condition, price / budget; postings are also filtered by visibility in SQL. Sort: best match (default with a query), newest, price / budget, rating / deadline.

## 12. Listing photos
```mermaid
sequenceDiagram
  actor S as Seller
  participant W as Web
  participant A as API
  participant St as Storage (local / S3)
  S->>W: sell form: drop up to 6 photos, reorder
  W->>A: POST /listings
  loop each photo, in order
    W->>A: POST /listings/{id}/images
    A->>A: owner, 5 MB, magic bytes, 40 MP, re-encode to WebP (drops EXIF), 480px thumb
    A->>St: put full + thumb under random names
  end
  Note over W,A: a failed photo can be retried, the listing is not created twice
  W->>A: GET /media/listings/... (public, cached 1 year)
  S->>A: DELETE /listings/{id}  (archive)
  A->>St: delete the listing's files after the commit
```

## 13. Guests: browse, gate, sign in, return
```mermaid
flowchart TD
  G[Guest: no account] --> B[Browse and filter products, open one]
  G --> J[Job board: PUBLIC open posts as teasers]
  B -->|Buy / cart / save / message| M[Prompt: Sign up or Log in. The action is noted in this tab]
  J -->|open a teaser| T[Teaser + gate card]
  M --> A["/login?next=… or /register?next=…"]
  T --> A
  A -->|log in| R[Back on the same page]
  A -->|sign up| V[Verification method] --> N["/app/kyc?next=…: send NID"] --> R
  R --> S{account active?}
  S -->|yes| D[Noted action done: checkout opens, item added or saved, chat opens]
  S -->|"no (NID not approved)"| L[Limited: browse, chat, read PUBLIC posts; banner links to verification; the action stays noted]
```
| Who | Products | Job board | Full job | Buy, apply, post, sell, review |
|---|---|---|---|---|
| Guest | public fields only | PUBLIC + open, teaser | no | no |
| Signed in, NID not approved | full | PUBLIC (+ own) | PUBLIC (+ own) | no |
| Active | full | PUBLIC, own university, invitations | yes, by visibility | yes |

`next` is accepted only as a path of this site (`lib/safeNext.ts`). The noted action lives in `sessionStorage` for at most an hour and is written only by a click on our own button, so a link cannot make someone add, save or message anything (`lib/intent.ts`).
