# Voice entry acts as the user inside the database, not through a secret key

A voice entry arrives from an iPhone Shortcut with no login session, only a personal voice token. A security-definer function checks the token (stored only as a hash), sets the request's user to the token's owner for that one transaction, and then calls the same functions and table rules the app uses (`save_split`, `settle_shares`, `delete_split`, the trip trigger, own-row writes). Voice can therefore do exactly what the user could do by hand, with every existing check, and nothing more.

## Considered Options

- **Supabase secret (service_role) key on the server**: rejected. It bypasses every security rule for every user, the project rules forbid using it, and a leak would expose all users' data.
- **Separate voice-only write functions**: rejected. They would copy the split, settle and trip rules, and the copies would drift from what the app does.

## Consequences

- The impersonation must stay inside a security-definer function that checks the token first; never expose a way to set the user from outside.
- A leaked voice token can do what its owner can do with expenses, nothing else; the owner can revoke it from Settings, and use is capped per day.
