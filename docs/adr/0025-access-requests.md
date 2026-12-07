# Access Requests: a person with no Invite asks for an Account

Status: accepted (2026-12-07). Amends ADR 0016 and ADR 0020. Built in ATO-210.

An instance is invite-only (ADR 0016). A person who finds the Landing page and wants to use Atomes cannot do anything: the page offers "Sign in" only, and on the sign-in screen an address with no Account and no Invite gets no Sign-in Code, by design. The person has to know the operator to get an Invite. Decision (grilling of 2026-12-07, Q1–Q11): **an instance can let a person send an Access Request, an email address and an optional message, from a public page; an Admin approves it in the admin panel, which adds the Account as ADR 0020 does, or declines it.**

## Decisions

**One setting, off by default.** `ACCESS_REQUESTS=on|off`, `off` when not set, apart from `LANDING_PAGE`. An operator who runs Atomes for a family gets no public form that collects addresses unless they choose it. When it is off, `/request-access` and its API answer 404, and the admin part, the Settings count, the links and the Privacy section do not show. Any other value stops the start.

**The request lives in `library.sqlite`.** A table `access_request (id, email, message, language, created_at)`: the address trimmed and lower-cased, one row for each address. `library.sqlite` holds the Accounts, so the approval adds the Account and removes the request in one transaction.

**The form asks for an address and an optional message.** The message has 500 characters at most; it is the only context an Admin has to decide. The language is the language of the page (cookie, then the browser), English or French: the mail of an approved request is in that language. No name: an Account has none.

**The answer is the same for every address, and no mail leaves before an approval.** Sign-in never tells whether an address has an Account (ADR 0016), and the form keeps that rule: a new address, an address with a pending request and an address with an Account get the same screen. An address with an Account stores nothing. A second request for a pending address replaces the message and the language, and the 30 days start again. The form sends no mail: anyone can type any address, so a mail from the form would let anyone send mail to anyone. The address is checked later, when the person signs in with a Sign-in Code.

**Abuse limits with what the instance has.** 5 requests an hour for each IP (the limit store of sign-in, in `auth.sqlite`). At most 200 pending requests: past that, the form says requests are closed for now, for every address. A hidden field that a person leaves empty: a request that fills it gets the normal answer and is not stored. The `Origin` check of every write (ADR 0013). No captcha and no third party: either would be a new processor in the Privacy notice, for an instance with tens of Accounts.

**The admin panel shows the request in plain text.** A part "Access Requests" lists each pending request with its address, message, language and day, oldest first. The Accounts part stays pseudonymous (ADR 0020): a request is not an Account, and the person sent the address to the operator to be known. Once approved, the request is gone and the new Account shows by its Account Reference only.

**Approve adds the Account.** It runs the add of ADR 0020: the Account exists at once with the address as its identity and no Invite, and the person gets the added-Account mail, in the language of the request, with the plain sign-in link. The Account keeps that it came from an Access Request: the Accounts part shows that start. When the address has an Account by then, the panel says so, sends no mail and deletes the request. Approve needs `LEGAL_CONTACT`, as the add does. It counts in the limit of 20 adds an hour for each Admin.

**Decline deletes.** No mail and no trace of the address. A declined person can ask again; the limits and the Admin judge.

**The Admin Log keeps no address.** Approve writes `request.approve` with the new Account as target, `request.approve-exists` with the Account that has the address, and Decline writes `request.decline` with no target.

**The Admin learns from the Settings count.** The Admin link in Settings shows the number of pending requests, next to the number of Unconfirmed Release Reports (ADR 0023). No mail and no push: ADR 0020 has no alert mail.

**An unanswered request goes after 30 days.** Each request to the form and each read of the list first deletes the requests older than 30 days. No background job. The backups keep them up to 30 days more, as the rest of `library.sqlite`.

**The way in.** A page `/request-access` with no gate (as `/privacy`), in `AppShell` and in both languages. The hero and the end of `/welcome` show "Ask for access" first and "Sign in" next to it. The sign-in screen links to it where a person with no Account stops: after "a Sign-in Code is on its way", and with "You need an Invite".

## Rejected

**A mail to the operator, with nothing stored.** No list, no Admin Log, and the address goes to a mailbox outside the instance.

**Approve sends an Invite link.** A new mail with a token; ADR 0020 rejected a link with a token in the mail of an added Account.

**A "request received" mail, or a Sign-in Code to confirm the address first.** Both let anyone send mail to any address from a public form, and harm the reputation of the sender.

**A masked address with a logged "Show address".** The person asked to be known; a reason to type for each request is busywork.

**A captcha (Turnstile, hCaptcha) or a proof of work (ALTCHA).** A new processor or a new dependency for a risk the cap already bounds. ALTCHA can come later if spam comes.

**A mail or a push to the Admins.** Amends ADR 0020 for little gain at this scale. The nightly watch can send a daily summary later if requests wait too long.

**Keep until an Admin acts.** No limit on how long an unchecked address stays, and the cap would fill for good.

**Open the form with `LANDING_PAGE`.** Two separate choices: an instance can have a Landing page and no public form.

## Consequences

- ADR 0016 gets an amendment: a third way to an Account, after an Invite and an Admin's add. `SIGN_UP` stays `invite`.
- ADR 0020 gets an amendment: one part of the panel shows email addresses, those of people who asked, before they have an Account.
- `GLOSSARY.md` gets Access Request (Demande d'accès).
- The Privacy notice gets a section, shown only when the setting is on, and a new date; the owner approves the text.
- The instance stores email addresses that nobody checked, for 30 days at most. A request with the address of someone else costs that person one mail, and only if an Admin approves it.
